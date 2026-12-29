import { UserError } from "../errors.js";
import { clip } from "../text.js";
import { userCaller } from "./callers.js";
import { nameFromPrompt } from "./chat-namer.js";
import { conversationOf } from "./thread-service.js";

const MESSAGES = 400;
const NAME_LENGTH = 80;
const COORDINATOR = "coordinator";

/** Nothing the owner writes may close the block it is handed over in. */
const asData = (text) => String(text).replaceAll(/owner_decision|owner_done/g, "");
const asAttribute = (text) =>
  clip(
    String(text)
      .replace(/["<>\s]+/g, " ")
      .trim(),
    NAME_LENGTH,
  );

/**
 * What the user does in a chat: starting one, writing in it, reading it. A chat is either held with
 * the coordinator, who splits the work, or with one account directly. It also carries the owner's
 * answers (a decision on a card, a job done by hand) back to the chat that asked for them.
 */
export class ChatService {
  #threads;
  #coordinator;
  #taskService;
  #chat;
  #bus;

  constructor({ threads, coordinator, taskService, chat, bus }) {
    this.#threads = threads;
    this.#coordinator = coordinator;
    this.#taskService = taskService;
    this.#chat = chat;
    this.#bus = bus;
    bus.on("card-decided", ({ card, text, dropped }) => this.#answer(card, "owner_decision", "card", text, !dropped));
    bus.on("job-settled", ({ job, done, note }) =>
      this.#answer(job, "owner_done", "job", `${done ? "Done." : "The owner cannot do this."} ${note}`.trim(), done),
    );
  }

  /**
   * A message from the user. Without `thread` it opens a chat: with the coordinator when `who` says
   * so, otherwise with the account named there, or the workspace's default one. `task`: the task of
   * the chat the message is about.
   */
  send({ thread, task, text, workspace, project, who = COORDINATOR, profile, model }) {
    const words = String(text ?? "").trim();
    if (!words) throw new UserError("The message is empty");
    if (thread) return this.#continue(this.#threads.get(thread), words, task);
    if (who === COORDINATOR) {
      const chat = this.#threads.create({ kind: COORDINATOR, title: nameFromPrompt(words), workspace, project });
      try {
        if (model) this.#threads.choose(chat.id, { model });
        this.#coordinator.ask(words, conversationOf(chat));
      } catch (error) {
        this.#threads.remove(chat.id); // nothing was said, so there is nothing to show
        throw error;
      }
      return { thread: chat.id };
    }
    if (!workspace) throw new UserError("Choose a workspace, or let the coordinator choose");
    return this.#direct({ words, workspace, project, account: who === "default" ? undefined : who, profile, model });
  }

  /** The chat as the page shows it: what was said, the tasks it led to, and whether a reply is being written. */
  view(id) {
    const thread = this.#threads.get(id);
    const conversation = conversationOf(thread);
    return {
      ...thread,
      messages: thread.kind === COORDINATOR ? this.#chat.recent(MESSAGES, conversation) : [],
      runs: this.#threads.runs(thread.id),
      card: thread.card_id ? this.#cardOf(thread) : null,
      replying: this.#coordinator.currentConversation === conversation,
    };
  }

  /** The card this chat is about and the followed chat it came from, by name; what was written there stays there. */
  #cardOf({ card_id: id, parent_id: parent }) {
    return { id, from: parent ? this.#threads.get(parent).title : "" };
  }

  /**
   * Puts the chat under another workspace, project or folder. The coordinator's memory of it can
   * hold what it saw in the workspace it leaves, so that memory does not come along.
   */
  move(id, target) {
    const thread = this.#threads.get(id);
    const conversation = conversationOf(thread);
    if (thread.workspace_id !== target.workspace) this.#requireQuiet(conversation);
    const { from, to } = this.#threads.move(id, target);
    if (from && from !== to.id)
      this.#coordinator.forget(conversation, `Moved to ${to.name}. The coordinator starts fresh here.`);
  }

  /** Deletes the chat, what was said in it and the coordinator's memory of it. */
  remove(id) {
    const conversation = conversationOf(this.#threads.get(id));
    this.#requireQuiet(conversation);
    this.#threads.remove(id);
    this.#coordinator.forget(conversation);
  }

  #requireQuiet(conversation) {
    if (this.#coordinator.currentConversation === conversation)
      throw new UserError("The coordinator is replying in this chat. Wait or stop it first.", 409);
  }

  async stop(id) {
    await this.#coordinator.stop(conversationOf(this.#threads.get(id)));
  }

  #continue(thread, words, about) {
    if (thread.archived_at) throw new UserError("This chat was archived");
    if (thread.kind !== "direct") {
      const taskId = about ? Number(about) : null;
      if (taskId && !this.#threads.runs(thread.id).some((run) => run.id === taskId))
        throw new UserError("That task does not belong to this chat", 403);
      // In a followed chat this is between the user and the coordinator; nothing of it is posted there.
      this.#coordinator.ask(words, conversationOf(thread), taskId);
      this.#threads.touch(thread.id);
      return { thread: thread.id };
    }
    const task = this.#taskService.continue(thread.origin_task_id, words);
    return { thread: thread.id, task: task.id };
  }

  /** The chat exists before its task, so the task is listed under it from the start. */
  #direct({ words, workspace, project, account, profile, model }) {
    const chat = this.#threads.create({ kind: "direct", title: nameFromPrompt(words), workspace, project });
    try {
      const task = this.#taskService.dispatch(
        { workspace, project: project || undefined, account, profile, model, prompt: words },
        { ...userCaller, threadId: chat.id },
      );
      this.#threads.setOrigin(chat.id, task.id);
      return { thread: chat.id, task: task.id };
    } catch (error) {
      this.#threads.remove(chat.id); // nothing was started, so there is nothing to show
      throw error;
    }
  }

  /**
   * Hands the owner's answer to the coordinator in the chat the question came from. A card from a
   * Telegram chat is answered there by the bridge, with that chat's limits.
   */
  #answer(item, block, name, text, canStart) {
    if (!item.thread_id || item.channel_id) return;
    const thread = this.#threads.get(item.thread_id);
    if (thread.kind !== COORDINATOR || thread.archived_at) return;
    const body = `<${block} ${name}="${item.id}" title="${asAttribute(item.title)}">\n${asData(text)}\n</${block}>`;
    this.#coordinator.tell(conversationOf(thread), { text: body, canStart });
    this.#bus.emit("change", { what: "threads" });
  }
}
