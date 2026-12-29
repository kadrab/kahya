import { UserError } from "../errors.js";
import { clip } from "../text.js";
import { PRIORITIES, STAGES, checkStandard, withDefaults } from "./board-standard.js";
import { userCaller } from "./callers.js";
import { cleanName, nameFromPrompt } from "./chat-namer.js";

const TITLE_LENGTH = 160;
const BODY_LENGTH = 8000;
const NOTE_LENGTH = 4000;
const NAME_LENGTH = 80;
const DECISION = "decision";
/** Where anyone may put a card. The other stages follow from its tasks or are the owner's to set. */
const OPEN_STAGES = ["inbox", "ready"];
const NEXT = ["ready", "drop"];

/**
 * The board of a workspace: cards the owner follows the work on. Anyone who can see the workspace
 * may add to it and comment; what waits for the owner's decision is settled by the owner alone, and
 * work for a card starts in the card's own workspace or not at all.
 */
export class BoardService {
  #store;
  #registry;
  #taskService;
  #cardChats;
  #bus;

  constructor({ store, registry, taskService, cardChats, bus }) {
    this.#store = store;
    this.#registry = registry;
    this.#taskService = taskService;
    this.#cardChats = cardChats;
    this.#bus = bus;
  }

  // --- the standard
  standard(workspaceId, caller = userCaller) {
    return withDefaults(this.#store.standard(this.#workspace(workspaceId, caller).id));
  }

  saveStandard(workspaceId, spec, caller = userCaller) {
    const workspace = this.#workspace(workspaceId, caller);
    requireOwner(caller, "change the standard of a board");
    this.#store.saveStandard(workspace.id, checkStandard(spec));
    this.#changed();
  }

  // --- reading
  board(workspaceId, caller = userCaller) {
    const workspace = this.#workspace(workspaceId, caller);
    const tasks = Map.groupBy(this.#store.tasksOfBoard(workspace.id), (task) => task.card_id);
    return {
      standard: this.standard(workspace.id, caller),
      cards: this.#store.cards(workspace.id).map((card) => ({ ...card, tasks: tasks.get(card.id) || [] })),
    };
  }

  get(id, caller = userCaller) {
    const card = this.#card(id, caller);
    return { ...card, tasks: this.#store.tasksOf(card.id), notes: this.#store.notes(card.id) };
  }

  /** How many cards wait for the owner's decision. */
  waiting() {
    return this.#store.waiting();
  }

  /** The cards that wait for the owner, of every workspace, and what the owner decided lately. */
  decisions(limit) {
    return { waiting: this.#store.waitingCards(), given: this.#store.decided(limit) };
  }

  // --- writing
  /**
   * A card that comes out of a chat remembers the chat, so the owner's decision can go back there.
   * `card-added` lets the work on it begin; with `hold` the card is only kept.
   */
  add(
    { workspace: workspaceId, stage = "inbox", requested_by: requestedBy = "", hold = false, ...input },
    caller = userCaller,
  ) {
    const workspace = this.#workspace(workspaceId, caller);
    caller.authorizeCard(workspace.id);
    requireStage(stage, caller);
    const fields = this.#checked(workspace, { title: "", body: "", type: "", priority: "normal", ...input });
    const id = this.#store.addCard({
      ...{ project_id: null, ...fields, workspace_id: workspace.id, stage },
      ...{ source: caller.source, channel_id: caller.channelId, thread_id: caller.threadId ?? null },
      request_id: caller.requestId ?? null,
      requested_by: clip(String(requestedBy), NAME_LENGTH),
    });
    this.#bus.emit("card-added", { card: this.#store.card(id), hold: !!hold });
    return this.#written(id, caller);
  }

  update(id, { stage, ...input }, caller = userCaller) {
    const card = this.#open(id, caller);
    this.#authorizeChange(card, caller);
    const fields = this.#checked(this.#registry.workspace(card.workspace_id), input);
    const moved = stage !== undefined && stage !== card.stage;
    if (moved) requireStage(stage, caller);
    // The question belongs to the wait; once the card moves on, the notes keep it.
    this.#store.updateCard(card.id, { ...fields, ...(moved && { stage, question: "", suggestion: "" }) });
    if (moved) this.#note(card.id, caller, "moved", `Moved to ${this.#stageName(card, stage)}`);
    return this.#written(card.id, caller);
  }

  comment(id, text, caller = userCaller) {
    const card = this.#open(id, caller);
    caller.authorizeCard(card.workspace_id);
    this.#note(card.id, caller, "comment", requireText(text, "The comment is empty"));
    return this.#written(card.id, caller);
  }

  /**
   * Puts a card in front of the owner with one question, and the answer the asker would suggest.
   * Nobody else can move it on from there.
   */
  ask(id, { question, suggestion = "" }, caller = userCaller) {
    const card = this.#open(id, caller);
    caller.authorizeCard(card.workspace_id);
    const text = requireText(question, "The question is empty");
    const advice = String(suggestion ?? "")
      .trim()
      .slice(0, NOTE_LENGTH);
    this.#store.updateCard(card.id, { stage: DECISION, question: text, suggestion: advice });
    this.#note(card.id, caller, "question", advice ? `${text}\nSuggested: ${advice}` : text);
    return this.#written(card.id, caller);
  }

  /**
   * The owner's answer. The card goes on to "ready", or leaves the board with `next: "drop"`.
   * `card-decided` tells whoever asked; `assign` says that the owner hands out the work themselves.
   */
  decide(id, { text = "", next = "ready", assign = false } = {}, caller = userCaller) {
    requireOwner(caller, "decide on a card");
    const card = this.#open(id, caller);
    if (card.stage !== DECISION) throw new UserError("This card does not wait for a decision");
    if (!NEXT.includes(next)) throw new UserError("Unknown next step: " + next);
    const dropped = next === "drop";
    const answer = dropped ? String(text).trim() || "Dropped." : requireText(text, "Write your decision first");
    this.#note(card.id, caller, DECISION, answer);
    if (dropped) this.#store.archiveCard(card.id);
    else this.#store.updateCard(card.id, { stage: "ready", question: "", suggestion: "" });
    this.#bus.emit("card-decided", { card, text: answer, dropped, assigned: !!assign });
    return this.#written(card.id, caller);
  }

  /**
   * Starts a task that somebody asked for. In a reply about a card it belongs to that card, and work
   * that a chat outside Kahya asked for always gets one, so the board shows everything that came
   * from there. `card` names one that exists.
   */
  dispatch({ card, ...input }, caller = userCaller) {
    const known = card ?? caller.cardId;
    if (known) return this.start(known, input, caller);
    if (!caller.channelId) return this.#taskService.dispatch(input, caller);
    const { workspace, project = caller.project?.id, title, prompt } = input;
    caller.authorizeStart(workspace);
    const name = cleanName(title) || nameFromPrompt(prompt);
    const added = this.add({ workspace, project, title: name, body: prompt, stage: "ready" }, caller);
    try {
      return this.start(added.id, input, caller);
    } catch (error) {
      this.#store.archiveCard(added.id); // nothing was started, so there is nothing to follow
      this.#changed();
      throw error;
    }
  }

  /**
   * Starts a task for a card and lets the card follow it. The task runs in the card's workspace;
   * `input` is what `TaskService.dispatch` takes, and a workspace named there has to be the same one.
   */
  start(id, { workspace, project, title, prompt, reason, ...input } = {}, caller = userCaller) {
    const card = this.#open(id, caller);
    if (workspace && workspace !== card.workspace_id)
      throw new UserError(`Card #${card.id} belongs to another workspace. The task was not sent.`, 403);
    this.#authorizeChange(card, caller);
    caller.authorizeStart(card.workspace_id); // before a chat is opened for it
    const task = this.#taskService.dispatch(
      {
        ...input,
        workspace: card.workspace_id,
        project: project || this.#projectName(card),
        title: title || card.title,
        prompt: prompt?.trim() || this.#request(card),
        reason: reason || `Card #${card.id}`,
        thread: this.#cardChats.forWork(card, title || card.title, caller),
      },
      caller,
    );
    this.#store.link(card, task.id);
    this.#store.updateCard(card.id, { stage: "doing", question: "", suggestion: "" });
    const account = this.#registry.account(task.account_id).name;
    this.#note(card.id, caller, "assigned", `Task #${task.id} went to ${account}.`);
    this.#written(card.id, caller);
    return task;
  }

  archive(id, caller = userCaller) {
    requireOwner(caller, "archive a card");
    const card = this.#open(id, caller);
    this.#store.archiveCard(card.id);
    this.#changed();
  }

  #workspace(id, caller) {
    const workspace = this.#registry.requireWorkspace(id);
    if (!caller.canSee(workspace.id)) throw new UserError("Workspace not found: " + id, 404);
    return workspace;
  }

  #card(id, caller) {
    const card = this.#store.card(Number(id));
    if (!card || !caller.canSee(card.workspace_id)) throw new UserError("Card not found", 404);
    return card;
  }

  #open(id, caller) {
    const card = this.#card(id, caller);
    if (card.archived_at) throw new UserError(`Card #${card.id} was archived`);
    return card;
  }

  #authorizeChange(card, caller) {
    caller.authorizeCard(card.workspace_id);
    if (card.stage === DECISION && !caller.decides)
      throw new UserError(
        `Card #${card.id} waits for the owner's decision. Only the owner can move it on, in Kahya.`,
        403,
      );
  }

  /** The fields that were given, in the form they are stored. What was not given is left alone. */
  #checked(workspace, { title, body, type, priority, project }) {
    const fields = {};
    if (title !== undefined) fields.title = clip(requireText(title, "A card needs a title"), TITLE_LENGTH);
    if (body !== undefined) fields.body = String(body ?? "").slice(0, BODY_LENGTH);
    if (type !== undefined) fields.type = this.#type(workspace, type);
    if (priority !== undefined) {
      if (!PRIORITIES.includes(priority)) throw new UserError(`Priority is one of: ${PRIORITIES.join(", ")}`);
      fields.priority = priority;
    }
    if (project !== undefined) fields.project_id = this.#project(workspace, project);
    return fields;
  }

  /** By id or by name, as the board's standard has it. */
  #type(workspace, wanted) {
    if (!wanted) return "";
    const types = withDefaults(this.#store.standard(workspace.id)).types;
    const word = String(wanted).trim().toLowerCase();
    const type = types.find((item) => item.id === word || item.name.toLowerCase() === word);
    if (!type)
      throw new UserError(`This board has no card type "${wanted}". It has: ${types.map((t) => t.id).join(", ")}.`);
    return type.id;
  }

  /** By id (a number) or by name; a project of another workspace is not found. */
  #project(workspace, wanted) {
    if (wanted == null || wanted === "") return null;
    const project = this.#registry
      .projects(workspace.id)
      .find((item) => item.id === Number(wanted) || item.name === wanted);
    if (!project) throw new UserError(`There is no project "${wanted}" in ${workspace.name}`, 403);
    return project.id;
  }

  #projectName(card) {
    return card.project_id ? this.#registry.project(card.project_id).name : undefined;
  }

  /** What an agent is asked when nobody wrote a request of their own: the card and what the owner decided on it. */
  #request(card) {
    const decisions = this.#store.notes(card.id).filter((note) => note.kind === DECISION);
    return [card.title, card.body.trim(), ...decisions.map((note) => `Decided by the owner: ${note.text}`)]
      .filter(Boolean)
      .join("\n\n");
  }

  #stageName(card, stage) {
    return withDefaults(this.#store.standard(card.workspace_id)).stages[stage];
  }

  #note(cardId, caller, kind, text) {
    this.#store.addNote(cardId, { author: caller.author ?? caller.source, kind, text: text.slice(0, NOTE_LENGTH) });
  }

  #written(id, caller) {
    caller.recordCard();
    this.#changed();
    return { ...this.#store.card(id), tasks: this.#store.tasksOf(id) };
  }

  #changed() {
    this.#bus.emit("change", { what: "board" });
  }
}

function requireOwner(caller, what) {
  if (!caller.decides) throw new UserError(`Only the owner can ${what}, in Kahya`, 403);
}

function requireStage(stage, caller) {
  if (!STAGES.includes(stage)) throw new UserError(`A stage is one of: ${STAGES.join(", ")}`);
  if (!caller.decides && !OPEN_STAGES.includes(stage))
    throw new UserError(
      `You can put a card in ${OPEN_STAGES.join(" or ")}. It moves on by itself when a task works on it; to have something decided, ask the owner on the card.`,
      403,
    );
}

function requireText(text, message) {
  const words = String(text ?? "").trim();
  if (!words) throw new UserError(message);
  return words;
}
