import { cleanName } from "./chat-namer.js";
import { extractReport, formatReport, reportTitle, reportVerdict } from "./prompts.js";

const WAKE_INTERVAL_MS = 60_000;

/** Starts queued tasks and records how they end. Each account does one task at a time. */
export class TaskRunner {
  #tasks;
  #taskService;
  #registry;
  #engines;
  #accounts;
  #limits;
  #executor;
  #bus;
  #running = new Map(); // by account
  #cancelled = new Set();
  #stopping = false;
  #timer;

  constructor({ tasks, taskService, registry, engines, accounts, limits, executor, bus }) {
    this.#tasks = tasks;
    this.#taskService = taskService;
    this.#registry = registry;
    this.#engines = engines;
    this.#accounts = accounts;
    this.#limits = limits;
    this.#executor = executor;
    this.#bus = bus;
  }

  start() {
    for (const event of ["task-queued", "account-resumed"]) this.#bus.on(event, () => this.#pump());
    // A regular look instead of a timer per pause: timers stand still while the computer sleeps.
    this.#timer = setInterval(() => this.#pump(), WAKE_INTERVAL_MS).unref();
    this.#pump();
  }

  isBusy(accountId) {
    return this.#running.has(accountId);
  }

  async cancel(taskId) {
    const task = this.#taskService.get(taskId);
    const turn = this.#tasks.lastTurn(taskId);
    if (turn.status === "queued") {
      this.#tasks.finishTurn(turn, { status: "cancelled", changed: task.changed });
      this.#announce(taskId);
    } else if (turn.status === "running") {
      this.#cancelled.add(turn.id);
      await this.#executor.stop(this.#registry.account(task.account_id), turn);
    }
  }

  /** Stops running tasks so that no agent keeps working unseen. Queued tasks start again next time. */
  async shutdown() {
    this.#stopping = true;
    clearInterval(this.#timer);
    const running = [...this.#running.values()];
    await Promise.all(running.map(({ account, turn }) => this.#executor.stop(account, turn)));
    await Promise.all(running.map(({ finished }) => finished));
  }

  #pump() {
    if (this.#stopping) return;
    for (const turn of this.#tasks.queuedTurns()) {
      const accountId = turn.account_id;
      if (this.isBusy(accountId) || this.#limits.isPaused(accountId)) continue;
      const entry = { turn, account: this.#registry.account(accountId) };
      this.#running.set(accountId, entry);
      entry.finished = this.#runTurn(turn, entry.account)
        .catch((error) => console.error("Could not run the task", error))
        .finally(() => {
          this.#running.delete(accountId);
          this.#pump();
        });
    }
  }

  async #runTurn(turn, account) {
    const task = this.#taskService.get(turn.task_id);
    this.#tasks.startTurn(turn);
    this.#bus.emit("change", { what: "tasks", id: task.id });

    const isStopped = () => this.#stopping || this.#cancelled.has(turn.id);
    const outcome = await this.#executor.run(turn, task, account, isStopped).catch((error) => ({
      status: "failed",
      output: "",
      error: error.message,
    }));
    if (this.#cancelled.delete(turn.id)) outcome.status = "cancelled";
    else if (this.#stopping && outcome.status !== "done")
      Object.assign(outcome, { status: "failed", error: "Kahya was stopped" });
    const changed = await this.#countChanges(task, outcome);
    const structured = outcome.structuredReport && formatReport(outcome.structuredReport);
    const report = structured || extractReport(outcome.output, outcome.status === "done");
    const verdict = verdictOf(outcome, report);
    this.#tasks.finishTurn(turn, { ...outcome, report, verdict, changed });
    this.#nameAfterFirstTurn(task, report);

    if (outcome.status === "limit") await this.#handleLimit(task, account.id);
    else {
      this.#announce(task.id);
      if (this.#engines.get(account.engine).quota) this.#accounts.refreshQuota(account.id).catch(() => {});
    }
  }

  /** The agent knows what the task turned out to be; later turns keep the name the user has seen. */
  #nameAfterFirstTurn(task, report) {
    const name = cleanName(reportTitle(report));
    if (name && this.#tasks.turnCount(task.id) === 1) this.#tasks.rename(task.id, name);
  }

  /** The account is paused and stays the same; work never moves to another one. */
  async #handleLimit(task, accountId) {
    const pausing = this.#limits.pause(accountId);
    const resumes = this.#registry.account(accountId).auto_resume && this.#taskService.resumeAfterLimit(task);
    if (!resumes) this.#announce(task.id);
    await pausing;
  }

  /** If the changes cannot be read, the task must not look finished without any. */
  async #countChanges(task, outcome) {
    if (task.reviews_task_id) return 0;
    try {
      return (await this.#taskService.diff(task.id)).files.length;
    } catch (error) {
      const message = `Could not read the changes: ${error.message}`;
      Object.assign(outcome, { status: "failed", error: [outcome.error, message].filter(Boolean).join("\n") });
      return task.changed;
    }
  }

  #announce(taskId) {
    this.#bus.emit("task-finished", { task: this.#tasks.find(taskId), turn: this.#tasks.lastTurn(taskId) });
    this.#bus.emit("change", { what: "tasks", id: taskId });
  }
}

/** What Kahya found itself outranks what the agent says; what a guardian left open comes last. */
function verdictOf({ check, guardians = [] }, report) {
  if (check?.status === "failed") return "check_failed";
  const unsettled = guardians.some(({ status }) => status === "open" || status === "failed");
  return reportVerdict(report) || (unsettled ? "guardian_open" : "");
}
