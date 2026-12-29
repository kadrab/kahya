import path from "node:path";
import { UserError } from "../errors.js";
import { ProjectCopy } from "../runtime/project-copy.js";
import { isLive } from "../store/task-store.js";
import { findProfile } from "./agent-profiles.js";
import { userCaller } from "./callers.js";
import { cleanName, nameFromPrompt } from "./chat-namer.js";
import { resumePrompt, reviewPrompt } from "./prompts.js";

const TITLE_LENGTH = 120;
const CODE = "code"; // a task that works in a copy of a project
const MAX_AUTOMATIC_RESUMES = 5;
const REVIEW_SKILL = "code-review";
/** A model name becomes an argument of a CLI, so it must not look like an option or hold spaces. */
const MODEL_SHAPE = /^[\w@][\w./:@[\]-]{0,119}$/;

/** The name as it is stored; empty for the account's own model. */
export function checkModel(model) {
  const name = String(model ?? "").trim();
  if (name && !MODEL_SHAPE.test(name)) throw new UserError(`"${name.slice(0, 60)}" is not a model name`);
  return name;
}

/** Rules for opening, continuing and closing tasks. Workspace boundaries are enforced here. */
export class TaskService {
  #tasks;
  #registry;
  #engines;
  #skillSelector;
  #bus;
  #config;

  constructor({ tasks, registry, engines, skillSelector, bus, config }) {
    this.#tasks = tasks;
    this.#registry = registry;
    this.#engines = engines;
    this.#skillSelector = skillSelector;
    this.#bus = bus;
    this.#config = config;
  }

  get(id, caller = userCaller) {
    const task = this.#tasks.find(id);
    if (!task || !caller.canSee(task.workspace_id)) throw new UserError("Task not found", 404);
    return task;
  }

  /**
   * `profile` runs the task as a predefined agent; `skills` adds to the ones chosen automatically.
   * Whom the user chose to do the work of a chat (`caller.work`) outranks what the coordinator asks for.
   * `thread` is the chat the task belongs to when that is not the one the caller speaks in.
   */
  dispatch(
    {
      workspace: workspaceId,
      project,
      account: named,
      model: wanted,
      title,
      prompt,
      skills,
      profile,
      reason = "",
      thread,
    },
    caller = userCaller,
  ) {
    const { account, model } = caller.work ?? { account: named, model: wanted };
    const workspace = this.#registry.requireWorkspace(workspaceId);
    caller.authorizeStart(workspace.id);
    const text = requireText(prompt, "The task text is empty");
    const role = findProfile(profile);
    const chosenProject = this.#projectFor(workspace, project, role, caller);
    const chosenModel = checkModel(model);
    const chosenAccount = this.#chooseAccount(workspace, account, chosenModel);
    const kind = role ? role.kind : chosenProject ? CODE : "";
    const id = this.#tasks.create({
      workspaceId: workspace.id,
      account: chosenAccount,
      model: chosenModel,
      projectId: chosenProject ? chosenProject.id : null,
      title: cleanName(title) || nameFromPrompt(text),
      reason: reason || (account ? "" : "Default account of the workspace"),
      ...originOf(caller, thread),
      skills: this.#skillSelector.select({
        ...{ workspaceId: workspace.id, prompt: text, kind, wanted: skills },
        byWords: role ? role.matchesSkills : true,
      }),
      profile: role ? role.id : "",
      prompt: text,
    });
    return this.#queued(id, caller);
  }

  continue(id, prompt, caller = userCaller) {
    const task = this.get(id, caller);
    caller.authorizeStart(task.workspace_id);
    requireOwnProject(task, caller);
    requireSettled(task);
    this.#requireIntact(task);
    const account = this.#registry.account(task.account_id);
    this.#tasks.requeue(id, {
      ...{ account, model: task.model, prompt: requireText(prompt, "The message is empty") },
      ...originOf(caller),
    });
    this.copyOf(task).startNextRound();
    return this.#queued(id, caller);
  }

  /** The model of the task's next run; empty for the one its account is set to. */
  setModel(id, model) {
    const task = this.get(id);
    this.#tasks.setModel(task.id, checkModel(model));
    this.#changed(task.id);
  }

  /** A second account of the same workspace looks at changes that are waiting for approval. */
  review(id, { account: wanted } = {}, caller = userCaller) {
    const task = this.get(id, caller);
    caller.authorizeStart(task.workspace_id);
    requireOwnProject(task, caller);
    requireSettled(task);
    if (!task.changed || task.applied_at) throw new UserError("There are no changes waiting for approval");
    this.#requireIntact(task);
    const workspace = this.#registry.requireWorkspace(task.workspace_id);
    const other = this.#registry.accounts(workspace.id).find((account) => account.id !== task.account_id);
    if (!wanted && !other) throw new UserError(`${workspace.name} has no second account for a review`);
    const account = this.#chooseAccount(workspace, wanted || other.id);
    if (account.id === task.account_id)
      throw new UserError("Choose an account other than the one that made the changes");
    const reviewId = this.#tasks.create({
      ...{ workspaceId: workspace.id, account, projectId: task.project_id, reviews: id },
      ...{ title: `Review: ${task.title}`.slice(0, TITLE_LENGTH), reason: `Review of task ${id}` },
      ...originOf(caller),
      skills: this.#skillSelector.select({
        workspaceId: workspace.id,
        prompt: "",
        kind: "review",
        wanted: [REVIEW_SKILL],
      }),
      prompt: reviewPrompt(this.#tasks.turns(id)),
    });
    return this.#queued(reviewId, caller);
  }

  /** Queues the rest of a task that hit a limit, on the same account. False when it was tried too often. */
  resumeAfterLimit(task) {
    const turns = this.#tasks.turns(task.id);
    const finished = turns.findLastIndex((turn) => turn.status !== "limit");
    const interrupted = turns.slice(finished + 1);
    if (interrupted.length > MAX_AUTOMATIC_RESUMES) return false;
    const account = this.#registry.account(task.account_id);
    const { source, client_id: clientId } = task;
    const [{ prompt, request_id: requestId }] = interrupted;
    this.#tasks.requeue(task.id, {
      ...{ account, model: task.model, prompt: resumePrompt(prompt) },
      ...{ source, clientId, requestId },
    });
    this.#changed(task.id);
    return true;
  }

  copyOf(task) {
    const folder = `task-${task.id}`;
    const account = this.#registry.accountRecord(task.account_id); // a deleted one still says where the copy was
    const project = task.project_id ? this.#registry.project(task.project_id) : null;
    return new ProjectCopy({
      work: path.join(this.#config.accountWorkDir(account), folder),
      gitDir: path.join(this.#config.dirs.git, folder),
      project: project?.path,
      withHistory: !!project?.copy_history,
    });
  }

  /** The folder of a task's copy, for reading along. Nothing here changes it. */
  files(id, folder = "") {
    return this.copyOf(this.get(id)).list(folder);
  }

  file(id, file) {
    return this.copyOf(this.get(id)).read(file);
  }

  /** Where a shell for this task opens: in the container of its account, in the folder of its copy. */
  shellOf(id) {
    const task = this.get(id);
    this.#requireIntact(task);
    return { accountId: task.account_id, cwd: `/work/task-${task.id}` };
  }

  async diff(id) {
    const task = this.get(id);
    return this.copyOf(task).diff();
  }

  /** `tree` comes from the diff the user looked at, so only reviewed changes reach the project. */
  async apply(id, tree) {
    const task = this.get(id);
    requireSettled(task);
    if (task.applied_at) throw new UserError("These changes have already been applied");
    if (task.reviews_task_id) throw new UserError("A review has no changes to apply");
    if (!task.project_id) throw new UserError("This task is not linked to a project");
    this.#requireIntact(task);
    const files = await this.copyOf(task).apply(tree);
    this.#tasks.markApplied(id);
    this.#changed(id);
    return { files: files.length };
  }

  /** Takes applied changes out of the project; they wait for approval again. */
  async undo(id) {
    const task = this.get(id);
    requireSettled(task);
    if (!task.applied_at) throw new UserError("These changes are not applied");
    this.#requireIntact(task);
    await this.copyOf(task).undo();
    this.#tasks.markUndone(id);
    this.#changed(id);
  }

  /** Leaves the approval list without applying the changes; the copy and diff stay. */
  dismiss(id) {
    requireSettled(this.get(id));
    this.#tasks.markClosed(id);
    this.#changed(id);
  }

  /** Returns the current task once it settles or the time is up. */
  async waitUntilSettled(id, timeoutMs, caller = userCaller) {
    if (isLive(this.get(id, caller)) && timeoutMs > 0)
      await new Promise((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          this.#bus.off("task-finished", onFinished);
          resolve();
        };
        const onFinished = ({ task }) => task.id === id && finish();
        const timer = setTimeout(finish, timeoutMs);
        this.#bus.on("task-finished", onFinished);
      });
    return this.get(id, caller);
  }

  /**
   * The folder may belong to another workspace by now, so earlier tasks no longer touch it; and
   * without its account a task has neither its copy nor anyone to continue it.
   */
  #requireIntact(task) {
    if (task.project_id && this.#registry.project(task.project_id).removed_at)
      throw new UserError("The project of this task was removed from the workspace. The task can only be read.");
    if (this.#registry.accountRecord(task.account_id).removed_at)
      throw new UserError("The account of this task was deleted. The task can only be read.");
  }

  /**
   * A profile that needs no project works in an empty folder unless one is named. A chat that belongs
   * to a project works there when none is named, and with `only` nowhere else.
   */
  #projectFor(workspace, wanted, role, caller) {
    const named = wanted != null && wanted !== "";
    if (role && !role.needsProject && !named) return null;
    const project = this.#chooseProject(workspace, named ? wanted : caller.project?.id);
    if (project) requireOwnProject({ project_id: project.id }, caller);
    return project;
  }

  /** By id (a number) or by name. */
  #chooseProject(workspace, wanted) {
    const projects = this.#registry.projects(workspace.id);
    if (wanted != null && wanted !== "") {
      const matches = projects.filter((project) => project.id === wanted || project.name === wanted);
      if (!matches.length)
        throw new UserError(`There is no project "${wanted}" in ${workspace.name}. The task was not sent.`, 403);
      if (matches.length > 1)
        throw new UserError(
          `${workspace.name} has several projects named "${wanted}". The user has to rename one in Kahya first.`,
          422,
        );
      return matches[0];
    }
    if (projects.length > 1)
      throw new UserError(
        `${workspace.name} has several projects: ${projects.map((p) => p.name).join(", ")}. Pick one.`,
        422,
      );
    return projects[0];
  }

  #chooseAccount(workspace, wanted, model = "") {
    const accounts = this.#registry.accounts(workspace.id);
    if (!accounts.length) throw new UserError(`${workspace.name} has no accounts`);
    const account = wanted
      ? accounts.find((a) => a.id === wanted || a.name === wanted)
      : accounts.find((a) => a.id === workspace.default_account_id) || accounts[0];
    if (!account)
      throw new UserError(`The account "${wanted}" does not belong to ${workspace.name}. The task was not sent.`, 403);
    if (this.#engines.get(account.engine).requiresModel && !account.model && !model)
      throw new UserError(`Choose a model for ${account.name} first`, 422);
    return account;
  }

  #queued(id, caller) {
    const task = this.#tasks.find(id);
    caller.recordStart(task.workspace_id);
    this.#changed(id);
    this.#bus.emit("task-queued", id);
    return this.#tasks.find(id);
  }

  #changed(id) {
    this.#bus.emit("change", { what: "tasks", id });
  }
}

/** Who a task goes back to; stored with it. */
const originOf = ({ source, clientId, requestId, threadId = null }, thread) => ({
  ...{ source, clientId, requestId },
  threadId: thread ?? threadId,
});

function requireText(text, message) {
  if (!text?.trim()) throw new UserError(message);
  return text.trim();
}

/** People in a chat that was connected for one project reach that project and no other. */
function requireOwnProject(task, { project }) {
  if (project?.only && task.project_id && task.project_id !== project.id)
    throw new UserError("This chat works for one project and cannot start work in another. Ask the owner.", 403);
}

function requireSettled(task) {
  if (isLive(task)) throw new UserError("The task is still running");
}
