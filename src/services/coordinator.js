import { UserError } from "../errors.js";
import { CoordinatorTurn, MAX_STARTS_PER_REQUEST } from "./callers.js";
import { COORDINATOR_PROMPT, WORKSPACES_MARK, asArgument } from "./prompts.js";

const PID_KEY = "coord";
const MAX_MINUTES = 5;
const MAIN = ""; // the conversation with the user in the UI
export const USER_MARK = "[USER]";
const sessionsOf = (account) => `coord-session:${account.id}`;
const sessionKey = (account, conversation) => `${sessionsOf(account)}${conversation && `:${conversation}`}`;
const STATUS_TEXT = { done: "done", limit: "usage limit reached", failed: "failed" };

const checkText = ({ check_status: result }) =>
  result ? ` Kahya ran the project's check command itself: ${result}.` : "";

/**
 * The limits of a conversation that reaches the coordinator from outside the UI, such as a chat.
 *
 * @typedef {object} Outside
 * @property {string|null} workspace  The only workspace its replies can start work in; null while
 *   the conversation has none yet.
 * @property {boolean} [binds]        Without a workspace: the first task a reply starts decides it.
 * @property {number|null} [threadId] The chat its tasks are listed under.
 * @property {string|null} [channelId] The chat outside Kahya its replies can write in.
 * @property {string} [model]           The model the user chose for the replies; the account's own when empty.
 * @property {{ account: string, model: string }|null} [work]  Who the user chose for the work of this chat.
 * @property {{ id: number, only: boolean }|null} [project]     The project its tasks run in.
 * @property {string} brief           Rules of this conversation, put in front of every turn.
 * @property {string} [onReport]      What to do with the report of work it started.
 * @property {(turn: { asked: boolean }) => { left: number, reason: string }} [budget]  How many tasks
 *   a reply may start; `asked` says whether someone who may ask for work wrote.
 */

/**
 * The optional built-in coordinator chat. Handles messages and reports one at a time. Each
 * conversation has a memory of its own, so what is said in one cannot be repeated in another.
 */
export class Coordinator {
  #registry;
  #engines;
  #accounts;
  #cli;
  #tasks;
  #chat;
  #settings;
  #outside;
  #overview;
  #bus;
  #inbox = [];

  /** Permissions of the current reply; MCP calls are limited by it. @type {CoordinatorTurn|null} */
  currentTurn = null;
  /** The conversation that reply belongs to. @type {string|null} */
  currentConversation = null;

  /** @param {object} options  `outside.conversation(id)` returns the {@link Outside} of a conversation, or null when it is gone. */
  constructor({ registry, engines, accounts, cli, tasks, chat, settings, outside, overview, bus }) {
    this.#registry = registry;
    this.#engines = engines;
    this.#accounts = accounts;
    this.#cli = cli;
    this.#tasks = tasks;
    this.#chat = chat;
    this.#settings = settings;
    this.#outside = outside;
    this.#overview = overview;
    this.#bus = bus;
    bus.on("task-finished", ({ task, turn }) => {
      if (task.source === "coordinator" && task.status !== "cancelled") this.#receiveReport(task, turn);
    });
    // Its sessions were in its container; a later account with the same name must not look for them.
    bus.on("account-removed", (account) => settings.deleteAll(sessionsOf(account)));
  }

  /** What the user writes, in one of their chats. */
  ask(text, conversation = MAIN) {
    if (!text?.trim()) throw new UserError("The message is empty");
    if (!this.#registry.coordinatorAccount()) throw new UserError("Add a coordinator account first");
    const requestId = this.#say("user", text.trim(), null, conversation);
    this.#enqueue({ conversation, text: text.trim(), workspace: null, taskId: null, requestId, fromUser: true });
  }

  /**
   * Something written in a conversation outside the UI. What arrives while the coordinator is busy
   * is answered in one reply, and that reply may start work only if one of them was allowed to ask.
   */
  tell(conversation, { text, canStart }) {
    const waiting = this.#inbox.find((message) => message.parts && message.conversation === conversation);
    if (waiting) waiting.parts.push({ text, canStart });
    else this.#inbox.push({ conversation, parts: [{ text, canStart }], taskId: null });
    this.#drain();
  }

  /** The next message starts without the memory of the earlier ones. What was said stays on screen. */
  startNewConversation(conversation = MAIN) {
    const account = this.#registry.coordinatorAccount();
    if (!account) throw new UserError("Add a coordinator account first");
    if (this.currentTurn) throw new UserError("The coordinator is still replying. Wait or stop it first.");
    this.#settings.delete(sessionKey(account, conversation));
    this.#say("divider", "New conversation", null, conversation);
  }

  /** Drops the memory of a conversation that is moved or deleted. With `note`, the page shows why. */
  forget(conversation, note = "") {
    const account = this.#registry.coordinatorAccount();
    this.#inbox = this.#inbox.filter((message) => message.conversation !== conversation);
    if (account) this.#settings.delete(sessionKey(account, conversation));
    if (note) this.#say("divider", note, null, conversation);
  }

  /**
   * Ends the current reply and drops the user's waiting messages; with `conversation`, only if the
   * reply belongs to it and only its messages. Reports and chats from outside keep their turn.
   */
  async stop(conversation = null) {
    const dropped = (message) =>
      !message.workspace && !message.parts && (conversation === null || message.conversation === conversation);
    this.#inbox = this.#inbox.filter((message) => !dropped(message));
    const replying = conversation === null || this.currentConversation === conversation;
    if (this.currentTurn && replying) await this.#cli.stop(this.#registry.coordinatorAccount(), PID_KEY);
  }

  /** Ends the current reply; waiting messages are not started. */
  async shutdown() {
    this.#inbox = [];
    if (this.currentTurn) await this.#cli.stop(this.#registry.coordinatorAccount(), PID_KEY);
  }

  /** A report goes back to the conversation whose message started the work. */
  #receiveReport(task, turn) {
    const conversation = turn.request_id ? this.#chat.conversationOf(turn.request_id) : MAIN;
    const outside = conversation ? this.#outside.conversation(conversation) : null;
    if (conversation && !outside) return; // the chat was disconnected; the user finds the task on the Tasks page
    const workspace = this.#registry.workspace(task.workspace_id);
    const account = this.#registry.account(task.account_id);
    const content = (turn.report || turn.error).replaceAll("report_data", "");
    const body = workspace.share_reports
      ? `<report_data>\n${content}\n</report_data>`
      : "Report sharing is off for this workspace; the user can read it on the Tasks page.";
    const text = `[SYSTEM] Task #${task.id} (${workspace.name} / ${account.name}) status: ${STATUS_TEXT[task.status]}.${checkText(turn)}
${body}
${outside?.onReport || "Summarise it briefly for the user."}`;
    this.#enqueue({ conversation, text, workspace: workspace.id, taskId: task.id, requestId: turn.request_id });
  }

  #enqueue(message) {
    this.#inbox.push(message);
    this.#drain();
  }

  async #drain() {
    const account = this.#registry.coordinatorAccount();
    if (this.currentTurn || !this.#inbox.length || !account) return;
    const message = this.#opened(this.#inbox.shift());
    if (!message) return this.#drain();
    const { conversation, taskId, outside } = message;
    this.currentTurn = this.#permissionsFor(message);
    this.currentConversation = conversation;
    this.#bus.emit("change", { what: "coordinator" });
    try {
      const outcome = await this.#answer(account, this.#promptOf(message), conversation, outside?.model);
      if (outcome.status !== "done") throw new Error(outcome.error);
      this.#say("coordinator", outcome.final, taskId, conversation);
    } catch (error) {
      this.#say("error", `The coordinator could not reply: ${error.message}`, taskId, conversation);
    }
    this.currentTurn = null;
    this.currentConversation = null;
    this.#bus.emit("change", { what: "coordinator" });
    this.#drain();
  }

  /**
   * Makes a waiting message ready to be answered: looks up the limits of its conversation and, for
   * messages from outside, stores them as the request that later work is counted against. Null when
   * the conversation is gone.
   */
  #opened(message) {
    const outside = message.conversation ? this.#outside.conversation(message.conversation) : null;
    if (message.conversation && !outside) return null;
    if (!message.parts) return { ...message, outside };
    const text = message.parts.map((part) => part.text).join("\n");
    const requestId = this.#chat.add("outside", text, null, message.conversation);
    return { ...message, outside, text, requestId };
  }

  /**
   * The rules of a conversation come first; a line of its own keeps them apart from what the user
   * wrote. The workspaces this reply may use come along, which saves the coordinator the round of
   * its model that asking for them would take.
   */
  #promptOf({ outside, fromUser, text }) {
    if (!outside) return text;
    const workspaces = JSON.stringify(this.#overview.brief(this.currentTurn));
    return [outside.brief, `${WORKSPACES_MARK}\n${workspaces}`, fromUser ? `${USER_MARK}\n${text}` : text].join("\n\n");
  }

  /** Work from before requests were counted has no request; its reports cannot start more on their own. */
  #permissionsFor({ workspace, requestId, outside, parts }) {
    const startedBefore = requestId ? this.#tasks.turnsForRequest(requestId) : MAX_STARTS_PER_REQUEST;
    if (!outside) return new CoordinatorTurn({ onlyWorkspace: workspace, requestId, startedBefore });
    // A report is the outcome of work that someone was allowed to ask for.
    const asked = !parts || parts.some((part) => part.canStart);
    return new CoordinatorTurn({
      // In a chat without a workspace a report still only leads to work in the workspace it came from.
      ...{ onlyWorkspace: outside.workspace ?? workspace ?? null, requestId, startedBefore },
      ...{ channelId: outside.channelId ?? null, budget: outside.budget ? outside.budget({ asked }) : null },
      ...{ threadId: outside.threadId ?? null, binds: !!outside.binds },
      ...{ work: outside.work ?? null, project: outside.project ?? null },
    });
  }

  async #answer(account, prompt, conversation, model) {
    const engine = this.#engines.get(account.engine);
    await this.#accounts.prepare(account);
    const key = sessionKey(account, conversation);
    const input = { prompt: asArgument(prompt), model: model || account.model, session: this.#settings.get(key) };
    return this.#cli.run(account, engine, engine.coordinator.run(input, COORDINATOR_PROMPT), {
      cwd: "/work",
      pidKey: PID_KEY,
      minutes: MAX_MINUTES,
      onSession: (session) => this.#settings.set(key, session),
    });
  }

  #say(role, text, taskId = null, conversation = MAIN) {
    const id = this.#chat.add(role, text, taskId, conversation);
    this.#bus.emit("chat-message", { role, text, conversation });
    this.#bus.emit("change", { what: "chat" });
    return id;
  }
}
