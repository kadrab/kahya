import { asArgument, extractReport, withEarlierRequests, withReportRequest } from "./prompts.js";

const MAX_MINUTES = 60;

/** Runs queued tasks. Each account does one task at a time. */
export class TaskRunner {
  #tasks;
  #taskService;
  #registry;
  #engines;
  #accounts;
  #skillInstaller;
  #cli;
  #bus;
  #busy = new Set();
  #running = new Map();
  #stopping = false;
  #cancelled = new Set();

  constructor({ tasks, taskService, registry, engines, accounts, skillInstaller, cli, bus }) {
    this.#tasks = tasks;
    this.#taskService = taskService;
    this.#registry = registry;
    this.#engines = engines;
    this.#accounts = accounts;
    this.#skillInstaller = skillInstaller;
    this.#cli = cli;
    this.#bus = bus;
  }

  start() {
    this.#bus.on("task-queued", () => this.#pump());
    this.#pump();
  }

  isBusy(accountId) {
    return this.#busy.has(accountId);
  }

  async cancel(taskId) {
    const task = this.#taskService.get(taskId);
    const turn = this.#tasks.lastTurn(taskId);
    if (turn.status === "queued") {
      this.#tasks.finishTurn(turn, { status: "cancelled", changed: task.changed });
      this.#announce(taskId);
    } else if (turn.status === "running") {
      this.#cancelled.add(turn.id);
      await this.#cli.stop(this.#registry.account(task.account_id), pidKey(turn));
    }
  }

  /** Stops running tasks so that no agent keeps working unseen. Queued tasks start again next time. */
  async shutdown() {
    this.#stopping = true;
    const running = [...this.#running.values()];
    await Promise.all(running.map(({ account, turn }) => this.#cli.stop(account, pidKey(turn))));
    await Promise.all(running.map(({ finished }) => finished));
  }

  #pump() {
    if (this.#stopping) return;
    for (const turn of this.#tasks.queuedTurns()) {
      if (this.#busy.has(turn.account_id)) continue;
      this.#busy.add(turn.account_id);
      const finished = this.#runTurn(turn)
        .catch((error) => console.error("Could not run the task", error))
        .finally(() => {
          this.#busy.delete(turn.account_id);
          this.#running.delete(turn.id);
          this.#pump();
        });
      this.#running.set(turn.id, { turn, account: this.#registry.account(turn.account_id), finished });
    }
  }

  async #runTurn(turn) {
    const task = this.#taskService.get(turn.task_id);
    const account = this.#registry.account(turn.account_id);
    this.#tasks.startTurn(turn);
    this.#bus.emit("change", { what: "tasks", id: task.id });

    const outcome = await this.#execute(turn, task, account).catch((error) => ({
      status: "failed",
      output: "",
      error: error.message,
    }));
    if (this.#cancelled.delete(turn.id)) outcome.status = "cancelled";
    else if (this.#stopping && outcome.status !== "done")
      Object.assign(outcome, { status: "failed", error: "Kahya was stopped" });
    const changed = await this.#countChanges(task, outcome);
    const report = extractReport(outcome.output, outcome.status === "done");
    this.#tasks.finishTurn(turn, { ...outcome, report, changed });
    this.#announce(task.id);
    if (this.#engines.get(account.engine).quota) this.#accounts.refreshQuota(account.id).catch(() => {});
  }

  /** If the changes cannot be read, the task must not look finished without any. */
  async #countChanges(task, outcome) {
    try {
      return (await this.#taskService.diff(task.id)).files.length;
    } catch (error) {
      const message = `Could not read the changes: ${error.message}`;
      Object.assign(outcome, { status: "failed", error: [outcome.error, message].filter(Boolean).join("\n") });
      return task.changed;
    }
  }

  async #execute(turn, task, account) {
    const engine = this.#engines.get(account.engine);
    await this.#taskService.copyOf(task).prepare();
    await this.#accounts.prepare(account);
    await this.#skillInstaller.install(account, engine, task.skills);
    if (this.#cancelled.has(turn.id) || this.#stopping) return { status: "cancelled", output: "", error: "" };
    const input = { prompt: this.#promptFor(turn, task), model: turn.model, session: task.session };
    return this.#cli.run(account, engine, engine.run(input), {
      cwd: `/work/task-${task.id}`,
      pidKey: pidKey(turn),
      minutes: MAX_MINUTES,
      onSession: (session) => this.#tasks.setSession(task.id, session),
      onEvent: (event) => {
        this.#tasks.addEvent(turn.id, event);
        this.#bus.emit("event", { turn: turn.id, ...event });
      },
    });
  }

  #promptFor(turn, task) {
    const earlier = task.session ? [] : this.#tasks.turns(task.id).filter((other) => other.id < turn.id);
    return asArgument(withReportRequest(withEarlierRequests(turn.prompt, earlier)));
  }

  #announce(taskId) {
    this.#bus.emit("task-finished", { task: this.#tasks.find(taskId), turn: this.#tasks.lastTurn(taskId) });
    this.#bus.emit("change", { what: "tasks", id: taskId });
  }
}

const pidKey = (turn) => `t${turn.id}`;
