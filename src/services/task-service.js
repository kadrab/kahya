import path from "node:path";
import { UserError } from "../errors.js";
import { ProjectCopy } from "../runtime/project-copy.js";
import { isLive } from "../store/task-store.js";
import { userCaller } from "./callers.js";

const TITLE_LENGTH = 120;

/** Rules for opening, continuing and closing tasks. Workspace boundaries are enforced here. */
export class TaskService {
  #tasks;
  #registry;
  #engines;
  #skills;
  #bus;
  #config;

  constructor({ tasks, registry, engines, skills, bus, config }) {
    this.#tasks = tasks;
    this.#registry = registry;
    this.#engines = engines;
    this.#skills = skills;
    this.#bus = bus;
    this.#config = config;
  }

  get(id, caller = userCaller) {
    const task = this.#tasks.find(id);
    if (!task || !caller.canSee(task.workspace_id)) throw new UserError("Task not found", 404);
    return task;
  }

  dispatch({ workspace: workspaceId, project, account, prompt, skills, reason = "" }, caller = userCaller) {
    const workspace = this.#registry.requireWorkspace(workspaceId);
    caller.authorizeStart(workspace.id);
    const text = requireText(prompt, "The task text is empty");
    const chosenProject = this.#chooseProject(workspace, project);
    const chosenAccount = this.#chooseAccount(workspace, account);
    const id = this.#tasks.create({
      workspaceId: workspace.id,
      account: chosenAccount,
      projectId: chosenProject?.id ?? null,
      title: text.split("\n")[0].slice(0, TITLE_LENGTH),
      reason: reason || (account ? "" : "Default account of the workspace"),
      source: caller.source,
      clientId: caller.clientId,
      skills: this.#chooseSkills(workspace, text, skills),
      prompt: text,
    });
    return this.#queued(id, caller);
  }

  continue(id, prompt, caller = userCaller) {
    const task = this.get(id, caller);
    caller.authorizeStart(task.workspace_id);
    requireSettled(task);
    const account = this.#registry.account(task.account_id);
    const { source, clientId } = caller;
    this.#tasks.requeue(id, { account, prompt: requireText(prompt, "The message is empty"), source, clientId });
    this.copyOf(task).startNextRound();
    return this.#queued(id, caller);
  }

  copyOf(task) {
    const folder = `task-${task.id}`;
    const account = this.#registry.account(task.account_id);
    return new ProjectCopy({
      work: path.join(this.#config.accountWorkDir(account), folder),
      gitDir: path.join(this.#config.dirs.git, folder),
      project: task.project_id && this.#registry.project(task.project_id).path,
    });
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
    if (!task.project_id) throw new UserError("This task is not linked to a project");
    const files = await this.copyOf(task).apply(tree);
    this.#tasks.markApplied(id);
    this.#changed(id);
    return { files: files.length };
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

  #chooseProject(workspace, wanted) {
    const projects = this.#registry.projects(workspace.id);
    if (wanted != null && wanted !== "") {
      const project = projects.find((p) => String(p.id) === String(wanted) || p.name === wanted);
      if (!project)
        throw new UserError(`There is no project "${wanted}" in ${workspace.name}. The task was not sent.`, 403);
      return project;
    }
    if (projects.length > 1)
      throw new UserError(
        `${workspace.name} has several projects: ${projects.map((p) => p.name).join(", ")}. Pick one.`,
        422,
      );
    return projects[0];
  }

  #chooseAccount(workspace, wanted) {
    const accounts = this.#registry.accounts(workspace.id);
    if (!accounts.length) throw new UserError(`${workspace.name} has no accounts`);
    const account = wanted
      ? accounts.find((a) => a.id === wanted || a.name === wanted)
      : accounts.find((a) => a.id === workspace.default_account_id) || accounts[0];
    if (!account)
      throw new UserError(`The account "${wanted}" does not belong to ${workspace.name}. The task was not sent.`, 403);
    if (this.#engines.get(account.engine).requiresModel && !account.model)
      throw new UserError(`Choose a model for ${account.name} first`, 422);
    return account;
  }

  #chooseSkills(workspace, prompt, wanted) {
    if (!wanted) return this.#skills.suggest(prompt, workspace.id);
    const available = new Set(this.#skills.forWorkspace(workspace.id).map((skill) => skill.name));
    return wanted.filter((name) => available.has(name));
  }

  #queued(id, caller) {
    caller.recordStart();
    this.#changed(id);
    this.#bus.emit("task-queued", id);
    return this.#tasks.find(id);
  }

  #changed(id) {
    this.#bus.emit("change", { what: "tasks", id });
  }
}

function requireText(text, message) {
  if (!text?.trim()) throw new UserError(message);
  return text.trim();
}

function requireSettled(task) {
  if (isLive(task)) throw new UserError("The task is still running");
}
