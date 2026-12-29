import { UserError } from "../errors.js";
import { isLive } from "../store/task-store.js";
import { findProfile } from "./agent-profiles.js";
import {
  REPORT_SCHEMA,
  asArgument,
  withEarlierRequests,
  withGuardians,
  withProfile,
  withReportRequest,
  withSkills,
} from "./prompts.js";

const MAX_MINUTES = 60;
const STOPPED = { status: "cancelled", output: "", error: "" };
const pidKey = (turn) => `t${turn.id}`;

/** Runs one turn of a task: prepares the copy, runs the CLI, then the guardians and the project's check command. */
export class TurnExecutor {
  #tasks;
  #taskService;
  #registry;
  #engines;
  #accounts;
  #skillInstaller;
  #projectCommands;
  #guardians;
  #cli;
  #bus;

  constructor({
    tasks,
    taskService,
    registry,
    engines,
    accounts,
    skillInstaller,
    projectCommands,
    guardians,
    cli,
    bus,
  }) {
    this.#tasks = tasks;
    this.#taskService = taskService;
    this.#registry = registry;
    this.#engines = engines;
    this.#accounts = accounts;
    this.#skillInstaller = skillInstaller;
    this.#projectCommands = projectCommands;
    this.#guardians = guardians;
    this.#cli = cli;
    this.#bus = bus;
  }

  /** `isStopped` is asked between the steps, because stopping only ends the process of the current one. */
  async run(turn, task, account, isStopped) {
    const engine = this.#engines.get(account.engine);
    const project = task.project_id ? this.#registry.project(task.project_id) : null;
    const place = { account, cwd: `/work/task-${task.id}`, pidKey: pidKey(turn) };
    const onEvent = (event) => this.#record(turn, event);

    await this.#accounts.prepare(account);
    const copy = await this.#prepareCopy(task, async () => {
      if (project?.setup_command && !isStopped())
        await this.#projectCommands.setup(project.setup_command, place, onEvent);
      if (isStopped()) throw new Error("Stopped during the setup");
    });
    await this.#skillInstaller.install(account, engine, task.skills);
    if (isStopped()) return STOPPED;

    const input = {
      ...{ prompt: this.#promptFor(turn, task), model: turn.model, session: task.session },
      reportSchema: REPORT_SCHEMA,
    };
    const outcome = await this.#cli.run(account, engine, engine.run(input), {
      ...{ cwd: place.cwd, pidKey: place.pidKey, minutes: MAX_MINUTES, onEvent },
      onSession: (session) => this.#tasks.setSession(task.id, session),
    });
    if (outcome.status !== "done" || task.reviews_task_id || isStopped()) return outcome;
    // Before the check command, which has to judge what the guardians changed as well.
    const guarded = await this.#guard(turn, { copy, engine, place, onEvent, isStopped });
    const result = {
      ...{ ...outcome, guardians: guarded.guardians },
      ...{ tokensIn: outcome.tokensIn + guarded.tokensIn, tokensOut: outcome.tokensOut + guarded.tokensOut },
    };
    if (isStopped()) return result;
    const check = await this.#checkChanges(copy, project, place);
    return isStopped() ? result : { ...result, check };
  }

  stop(account, turn) {
    return this.#cli.stop(account, pidKey(turn));
  }

  async #prepareCopy(task, setUp) {
    const copy = this.#taskService.copyOf(task);
    const reviewed = task.reviews_task_id && this.#taskService.get(task.reviews_task_id);
    if (reviewed && isLive(reviewed))
      throw new UserError("The reviewed task is running again. Start a new review later.");
    await copy.prepare({ reviewed: reviewed ? this.#taskService.copyOf(reviewed) : null, setUp });
    return copy;
  }

  /** The work itself is done, so a guardian that cannot run is shown with it and does not undo it. */
  async #guard(turn, context) {
    try {
      return await this.#guardians.run({ ...context, model: turn.model, request: turn.prompt });
    } catch (error) {
      const failed = { name: "guardians", status: "failed", report: error.message };
      return { guardians: [failed], tokensIn: 0, tokensOut: 0 };
    }
  }

  /** Without changes there is nothing to check. */
  async #checkChanges(copy, project, place) {
    if (!project?.check_command || !(await copy.diff()).files.length) return undefined;
    return this.#projectCommands.check(project.check_command, place);
  }

  #promptFor(turn, task) {
    const earlier = task.session ? [] : this.#tasks.turns(task.id).filter((other) => other.id < turn.id);
    const request = withProfile(withEarlierRequests(turn.prompt, earlier), findProfile(task.profile));
    // A review changes nothing, and without a project there are no changes to look at.
    const guardians = task.project_id && !task.reviews_task_id ? this.#guardians.of(task.workspace_id) : [];
    const prepared = withGuardians(withSkills(request, task.skills), guardians);
    return asArgument(withReportRequest(prepared, { inCopy: !!task.project_id }));
  }

  #record(turn, event) {
    this.#tasks.addEvent(turn.id, event);
    this.#bus.emit("event", { turn: turn.id, ...event });
  }
}
