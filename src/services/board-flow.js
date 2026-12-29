import { UserError } from "../errors.js";
import { clip } from "../text.js";
import { userCaller } from "./callers.js";
import { CARD_BRIEF, CARD_ON_REPORT, cardChatBrief } from "./prompts.js";
import { workOf, workerOf } from "./thread-service.js";

const PREFIX = "card:";
const REASON_LENGTH = 600;
const NOTE_LENGTH = 2000;
const UNTOUCHED = ["inbox", "ready"];
const GUEST = "guest";
const APPROVAL = {
  question: "The agent of someone else added this card. Should work on it start?",
  suggestion: "Yes, start the work.",
};

/** Kahya itself, for what follows from the owner's settings rather than from an answer of theirs. */
const kahyaCaller = Object.freeze({ ...userCaller, author: "kahya" });
const coordinatorNote = Object.freeze({ ...userCaller, author: "coordinator" });

/** Nothing written on a card may close the block it is handed over in, or open one of the owner's. */
const asData = (text) =>
  String(text ?? "").replaceAll(/board_card|owner_decision|owner_done|\[(?:USER|TASK|SYSTEM)\]/gi, "…");

/**
 * Gets work going from the board. A card the owner adds is handed to the coordinator, who splits it
 * among the agents of the card's workspace; the owner's decisions on it go the same way. What does
 * not lead to work comes back to the owner as a decision, so no card is forgotten in a lane.
 *
 * Each card is a conversation of its own, bound to the card's workspace and project; once work on it
 * started, the user can join it in a chat (`CardChats`). Cards from a chat are answered in that chat, and cards of the user's own CLI are left to that CLI.
 */
export class BoardFlow {
  #board;
  #registry;
  #coordinator;
  #cardChats;
  #cardOrigin;
  #chat;

  constructor({ board, registry, coordinator, cardChats, cardOrigin, chat, bus }) {
    this.#board = board;
    this.#registry = registry;
    this.#coordinator = coordinator;
    this.#cardChats = cardChats;
    this.#cardOrigin = cardOrigin;
    this.#chat = chat;
    bus.on("card-added", ({ card, hold }) => this.#guard(() => !hold && this.#added(card)));
    bus.on("card-decided", (decision) => this.#guard(() => this.#decided(decision)));
    bus.on("chat-message", (message) => this.#guard(() => this.#replied(message)));
  }

  /**
   * The limits of the conversation about a card, or null when the card is gone.
   * @returns {import("./coordinator.js").Outside|null}
   */
  conversation(conversationId) {
    const card = this.#find(conversationId);
    const chat = card && this.#chatOf(card);
    if (!card || (card.archived_at && !chat)) return null;
    const project = card.project_id ? this.#registry.project(card.project_id) : null;
    return {
      workspace: card.workspace_id,
      cardId: card.archived_at ? null : card.id, // an archived card takes no new tasks
      project: project && !project.removed_at ? { id: project.id, only: true } : null,
      brief: CARD_BRIEF,
      onReport: CARD_ON_REPORT,
      ...(chat && this.#inChat(card, chat, project)),
    };
  }

  #chatOf(card) {
    const chat = this.#cardChats.of(card.id);
    return chat?.archived_at ? null : chat;
  }

  /** What the chat about a card adds: the user's choices for it, and the rules for talking about the work. */
  #inChat(card, chat, project) {
    const names = { workspace: this.#registry.workspace(card.workspace_id).name, project: project?.name };
    return {
      ...{ threadId: chat.id, model: chat.model, work: workOf(chat) },
      userBrief: cardChatBrief({ ...names, worker: workerOf(chat), card: card.id, content: this.#known(card) }),
    };
  }

  /** The work so far, as the coordinator needs it when it was started from another conversation. */
  #known(card) {
    const last = this.#chat.recent(1, PREFIX + card.id, "coordinator").at(0);
    const { title, body, requested_by: requestedBy, tasks } = card;
    const known = {
      ...{ title, body, requested_by: requestedBy, request: this.#cardOrigin.of(card)?.said },
      tasks: tasks.map(({ id, title: name, status }) => ({ id, title: name, status })),
      last_reply: last && clip(last.text, NOTE_LENGTH),
    };
    return asData(JSON.stringify(known));
  }

  #added(card) {
    if (!this.#runs(card)) return;
    // A guest cannot start work. Their card is a request that the owner has to agree to.
    if (card.source === GUEST) this.#board.ask(card.id, APPROVAL, kahyaCaller);
    else if (card.source === userCaller.source) this.#handOut(card);
  }

  #decided({ card, text, dropped, assigned }) {
    if (dropped || assigned || card.channel_id || card.thread_id || !this.#runs(card)) return;
    // An answer to a guest's question is not yet a yes to the work itself.
    if (this.#askedByGuest(card)) this.#board.ask(card.id, APPROVAL, kahyaCaller);
    else this.#handOut(card, `\n<owner_decision card="${card.id}">\n${asData(text)}\n</owner_decision>`);
  }

  #handOut(card, decision = "") {
    const { title, body, type, priority, tasks } = this.#board.get(card.id);
    const content = JSON.stringify({
      title,
      type,
      priority,
      body,
      tasks: tasks.map(({ id, status }) => ({ id, status })),
    });
    const text = `<board_card id="${card.id}" added_by="${card.source}">\n${asData(content)}\n</board_card>${decision}`;
    this.#coordinator.tell(PREFIX + card.id, { text, canStart: true });
  }

  /**
   * What the coordinator said about a card. A reply to a report is left out: others may read the
   * card, and what an agent wrote stays with its task. So is an answer to the user in the card's chat.
   */
  #replied({ role, text, conversation, taskId, toUser }) {
    const card = this.#cardOf(conversation);
    if (!card || taskId || toUser) return;
    const failed = role === "error";
    if (!failed && role !== "coordinator") return;
    const waits = UNTOUCHED.includes(card.stage);
    // After an answer of the owner "leave it for now" is a fine outcome, so it is not asked again.
    const answered = card.notes.some((note) => note.kind === "decision");
    if (!waits || (answered && !failed)) return void this.#board.comment(card.id, text, coordinatorNote);
    this.#board.ask(
      card.id,
      {
        question: `No work was started for this card. ${clip(text, REASON_LENGTH)}`,
        suggestion: failed ? "Try again." : "",
      },
      kahyaCaller,
    );
  }

  #runs(card) {
    return !!this.#registry.coordinatorAccount() && this.#board.standard(card.workspace_id).auto;
  }

  #askedByGuest(card) {
    const question = this.#board.get(card.id).notes.findLast((note) => note.kind === "question");
    return !!question?.author.startsWith(`${GUEST}:`);
  }

  #cardOf(conversationId) {
    const card = this.#find(conversationId);
    return card?.archived_at ? null : card;
  }

  /** Also an archived one. */
  #find(conversationId) {
    if (!conversationId.startsWith(PREFIX)) return null;
    try {
      return this.#board.get(conversationId.slice(PREFIX.length));
    } catch (error) {
      if (error instanceof UserError) return null;
      throw error;
    }
  }

  /** Adding or answering a card must not fail because nobody could be told. */
  #guard(act) {
    try {
      act();
    } catch (error) {
      console.error("Board flow", error);
    }
  }
}
