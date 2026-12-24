import { UserError } from "../errors.js";
import { CoordinatorTurn, MAX_STARTS_PER_REQUEST } from "./callers.js";
import { COORDINATOR_PROMPT, asArgument } from "./prompts.js";

const PID_KEY = "coord";
const MAX_MINUTES = 5;
const sessionKey = (account) => `coord-session:${account.id}`;
const STATUS_TEXT = { done: "done", limit: "usage limit reached", failed: "failed" };

const checkText = ({ check_status: result }) =>
  result ? ` Kahya ran the project's check command itself: ${result}.` : "";

/** The optional built-in coordinator chat. Handles messages and reports one at a time. */
export class Coordinator {
  #registry;
  #engines;
  #accounts;
  #cli;
  #tasks;
  #chat;
  #settings;
  #bus;
  #inbox = [];

  /** Permissions of the current reply; MCP calls are limited by it. @type {CoordinatorTurn|null} */
  currentTurn = null;

  constructor({ registry, engines, accounts, cli, tasks, chat, settings, bus }) {
    this.#registry = registry;
    this.#engines = engines;
    this.#accounts = accounts;
    this.#cli = cli;
    this.#tasks = tasks;
    this.#chat = chat;
    this.#settings = settings;
    this.#bus = bus;
    bus.on("task-finished", ({ task, turn }) => {
      if (task.source === "coordinator" && task.status !== "cancelled") this.#receiveReport(task, turn);
    });
  }

  ask(text) {
    if (!text?.trim()) throw new UserError("The message is empty");
    if (!this.#registry.coordinatorAccount()) throw new UserError("Add a coordinator account first");
    const requestId = this.#say("user", text.trim());
    this.#enqueue({ text: text.trim(), workspace: null, taskId: null, requestId });
  }

  /** The next message starts without the memory of the earlier ones. What was said stays on screen. */
  startNewConversation() {
    const account = this.#registry.coordinatorAccount();
    if (!account) throw new UserError("Add a coordinator account first");
    if (this.currentTurn) throw new UserError("The coordinator is still replying. Wait or stop it first.");
    this.#settings.delete(sessionKey(account));
    this.#say("divider", "New conversation");
  }

  async stop() {
    this.#inbox = this.#inbox.filter((message) => message.workspace);
    if (this.currentTurn) await this.#cli.stop(this.#registry.coordinatorAccount(), PID_KEY);
  }

  /** Ends the current reply; waiting messages are not started. */
  async shutdown() {
    this.#inbox = [];
    if (this.currentTurn) await this.#cli.stop(this.#registry.coordinatorAccount(), PID_KEY);
  }

  #receiveReport(task, turn) {
    const workspace = this.#registry.workspace(task.workspace_id);
    const account = this.#registry.account(task.account_id);
    const content = (turn.report || turn.error).replaceAll("report_data", "");
    const body = workspace.share_reports
      ? `<report_data>\n${content}\n</report_data>`
      : "Report sharing is off for this workspace; the user can read it on the Tasks page.";
    const text = `[SYSTEM] Task #${task.id} (${workspace.name} / ${account.name}) status: ${STATUS_TEXT[task.status]}.${checkText(turn)}
${body}
Summarise it briefly for the user.`;
    this.#enqueue({ text, workspace: workspace.id, taskId: task.id, requestId: turn.request_id });
  }

  #enqueue(message) {
    this.#inbox.push(message);
    this.#drain();
  }

  async #drain() {
    const account = this.#registry.coordinatorAccount();
    if (this.currentTurn || !this.#inbox.length || !account) return;
    const message = this.#inbox.shift();
    this.currentTurn = this.#permissionsFor(message);
    this.#bus.emit("change", { what: "coordinator" });
    try {
      const outcome = await this.#answer(account, message.text);
      if (outcome.status !== "done") throw new Error(outcome.error);
      this.#say("coordinator", outcome.final, message.taskId);
    } catch (error) {
      this.#say("error", `The coordinator could not reply: ${error.message}`, message.taskId);
    }
    this.currentTurn = null;
    this.#bus.emit("change", { what: "coordinator" });
    this.#drain();
  }

  /** Work from before requests were counted has no request; its reports cannot start more on their own. */
  #permissionsFor({ workspace, requestId }) {
    const startedBefore = requestId ? this.#tasks.turnsForRequest(requestId) : MAX_STARTS_PER_REQUEST;
    return new CoordinatorTurn({ onlyWorkspace: workspace, requestId, startedBefore });
  }

  async #answer(account, prompt) {
    const engine = this.#engines.get(account.engine);
    await this.#accounts.prepare(account);
    const input = {
      prompt: asArgument(prompt),
      model: account.model,
      session: this.#settings.get(sessionKey(account)),
    };
    return this.#cli.run(account, engine, engine.coordinator.run(input, COORDINATOR_PROMPT), {
      cwd: "/work",
      pidKey: PID_KEY,
      minutes: MAX_MINUTES,
      onSession: (session) => this.#settings.set(sessionKey(account), session),
    });
  }

  #say(role, text, taskId = null) {
    const id = this.#chat.add(role, text, taskId);
    this.#bus.emit("chat-message", { role, text });
    this.#bus.emit("change", { what: "chat" });
    return id;
  }
}
