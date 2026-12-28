import path from "node:path";
import { UserError } from "../errors.js";
import { IS_OPEN } from "../store/task-store.js";
import { slugify } from "../text.js";
import { suggestProjectCommands } from "../runtime/project-checks.js";
import { foldersOverlap, listFolders, resolveProjectFolder } from "../runtime/project-folder.js";

export const COORDINATOR_WORKSPACE = "coordinator"; // special workspace without projects
const COLORS = ["#3f86d0", "#2f9e6e", "#c4559d", "#c98a1f", "#7d6bdb", "#1f9aa3"];
const RESERVED = new Set(["shared"]); // name of the shared skill folder

/** Workspaces, accounts and projects. The single source of truth for which account belongs where. */
export class Registry {
  #db;
  #engines;
  #bus;

  constructor({ db, engines, bus }) {
    this.#db = db;
    this.#engines = engines;
    this.#bus = bus;
  }

  // --- workspaces
  workspaces() {
    return this.#db.all("SELECT * FROM workspaces WHERE id<>? ORDER BY rowid", COORDINATOR_WORKSPACE);
  }

  allWorkspaces() {
    return [...this.workspaces(), this.workspace(COORDINATOR_WORKSPACE)];
  }

  workspace(id) {
    return this.#db.get("SELECT * FROM workspaces WHERE id=?", id);
  }

  /** Returns a workspace that can receive work; the coordinator's is not one of them. */
  requireWorkspace(id) {
    const workspace = id !== COORDINATOR_WORKSPACE && this.workspace(id);
    if (!workspace) throw new UserError("Workspace not found: " + id, 404);
    return workspace;
  }

  addWorkspace({ name, hints = "" }) {
    const id = slugify(name);
    if (!id || RESERVED.has(id)) throw new UserError("Enter a valid workspace name");
    if (this.workspace(id)) throw new UserError("This workspace already exists");
    const color = COLORS[this.workspaces().length % COLORS.length];
    this.#db.run("INSERT INTO workspaces(id,name,color,hints) VALUES(?,?,?,?)", id, name.trim(), color, hints);
    this.#changed("workspaces");
    return { id };
  }

  updateWorkspace(id, changes) {
    const workspace = this.requireWorkspace(id);
    const next = { ...workspace, ...changes };
    if (next.default_account_id && this.account(next.default_account_id).workspace_id !== id)
      throw new UserError("The default account does not belong to this workspace");
    this.#db.run(
      "UPDATE workspaces SET hints=?, default_account_id=?, share_reports=? WHERE id=?",
      ...[next.hints || "", next.default_account_id || null, next.share_reports ? 1 : 0, id],
    );
    this.#changed("workspaces");
  }

  /** Which hosts containers may reach. Also applies to the coordinator's workspace. */
  setNetwork(id, { mode, hosts }) {
    this.#db.run("UPDATE workspaces SET network=?, allowed_hosts=? WHERE id=?", mode, hosts, id);
    this.#changed("workspaces");
  }

  // --- accounts
  accounts(workspaceId = null) {
    return this.#db.all(
      "SELECT * FROM accounts WHERE removed_at IS NULL AND (?1 IS NULL OR workspace_id=?1) ORDER BY created_at, rowid",
      { 1: workspaceId },
    );
  }

  /** An account that can work. A deleted one is not found here. */
  account(id) {
    const account = this.accountRecord(id);
    if (!account || account.removed_at) throw new UserError("Account not found: " + id, 404);
    return account;
  }

  /** Also finds a deleted account; past tasks still refer to it. */
  accountRecord(id) {
    return this.#db.get("SELECT * FROM accounts WHERE id=?", id);
  }

  /** Accounts that were deleted but have past tasks. */
  removedAccounts() {
    return this.#db.all("SELECT id, workspace_id, name, engine FROM accounts WHERE removed_at IS NOT NULL");
  }

  coordinatorAccount() {
    return this.accounts(COORDINATOR_WORKSPACE)[0];
  }

  addAccount({ workspace_id: workspaceId, engine: engineId, name, model = "", local_url = "", good_at = "" }) {
    const workspace = this.workspace(workspaceId);
    if (!workspace) throw new UserError("Workspace not found");
    const engine = this.#engines.get(engineId);
    if (workspaceId === COORDINATOR_WORKSPACE) this.#checkCoordinator(engine);
    const localUrl = checkLocalUrl(engine, local_url);
    const accountName = name?.trim() || this.#freeAccountName(workspaceId, engine.name);
    this.#checkAccountName(workspaceId, accountName);
    const id = this.#freeAccountId(slugify(`${workspaceId}-${name?.trim() || engine.id}`));
    this.#db.run(
      "INSERT INTO accounts(id,workspace_id,name,engine,model,local_url,good_at,created_at) VALUES(?,?,?,?,?,?,?,?)",
      ...[id, workspaceId, accountName, engine.id, model, localUrl, good_at, Date.now()],
    );
    if (!workspace.default_account_id)
      this.#db.run("UPDATE workspaces SET default_account_id=? WHERE id=?", id, workspaceId);
    this.#changed("accounts");
    return { id };
  }

  updateAccount(id, changes) {
    const account = this.account(id);
    const next = { ...account, ...changes };
    if (next.name !== account.name) this.#checkAccountName(account.workspace_id, next.name);
    const localUrl = checkLocalUrl(this.#engines.get(next.engine), next.local_url);
    this.#db.run(
      "UPDATE accounts SET name=?, model=?, good_at=?, local_url=?, auto_resume=? WHERE id=?",
      ...[next.name, next.model, next.good_at, localUrl, next.auto_resume ? 1 : 0, id],
    );
    this.#bus.emit("account-updated", id);
    this.#changed("accounts");
  }

  /**
   * Takes the account out of its workspace. With past tasks the record stays, without its login
   * state, so their history is complete. Its container and files are not this class's business.
   */
  removeAccount(id) {
    const account = this.account(id);
    this.#db.transaction(() => {
      if (this.#db.get("SELECT 1 FROM tasks WHERE account_id=?", id))
        this.#db.run(
          "UPDATE accounts SET removed_at=?, auth=NULL, quota=NULL, paused_until=NULL WHERE id=?",
          ...[Date.now(), id],
        );
      else this.#db.run("DELETE FROM accounts WHERE id=?", id);
      const [next] = this.accounts(account.workspace_id);
      this.#db.run("UPDATE workspaces SET default_account_id=?1 WHERE id=?2 AND default_account_id=?3", {
        1: next?.id ?? null,
        2: account.workspace_id,
        3: id,
      });
    });
    this.#changed("accounts");
  }

  /** Until then the account starts no tasks; null ends the pause. */
  setPause(id, until) {
    this.#db.run("UPDATE accounts SET paused_until=? WHERE id=?", until, id);
    this.#changed("accounts");
  }

  /** Stores a login or quota result. */
  saveAccountCheck(id, field, value) {
    const column = { auth: "auth", quota: "quota" }[field];
    this.#db.run(`UPDATE accounts SET ${column}=? WHERE id=?`, JSON.stringify({ ...value, at: Date.now() }), id);
    this.#changed("accounts");
  }

  // --- projects
  projects(workspaceId = null) {
    return this.#db.all(
      "SELECT * FROM projects WHERE removed_at IS NULL AND (?1 IS NULL OR workspace_id=?1) ORDER BY name",
      { 1: workspaceId },
    );
  }

  /** Projects removed from their workspace; past tasks still refer to them. */
  removedProjects() {
    return this.#db.all("SELECT * FROM projects WHERE removed_at IS NOT NULL ORDER BY name");
  }

  /** Also finds removed ones. */
  project(id) {
    return this.#db.get("SELECT * FROM projects WHERE id=?", id);
  }

  /** What can be chosen as a project, one level at a time. */
  browseFolders(folder) {
    return listFolders(folder);
  }

  addProject({ workspace_id: workspaceId, path: folder, name, setup_command = "", check_command = "" }) {
    this.requireWorkspace(workspaceId);
    const real = resolveProjectFolder(folder);
    const clash = this.projects().find((project) => foldersOverlap(real, project.path));
    if (clash)
      throw new UserError(
        `This folder overlaps "${clash.name}" in the workspace "${this.workspace(clash.workspace_id).name}"`,
      );
    const projectName = name?.trim() || path.basename(real);
    this.#checkProjectName(workspaceId, projectName);
    const { lastInsertRowid } = this.#db.run(
      "INSERT INTO projects(workspace_id,name,path,setup_command,check_command) VALUES(?,?,?,?,?)",
      ...[workspaceId, projectName, real, setup_command.trim(), check_command.trim()],
    );
    this.#changed("projects");
    return { id: Number(lastInsertRowid) };
  }

  updateProject(id, changes) {
    const project = this.#activeProject(id);
    const { name, setup_command, check_command, copy_history } = { ...project, ...changes };
    if (!name.trim()) throw new UserError("Enter a project name");
    if (name.trim() !== project.name) this.#checkProjectName(project.workspace_id, name.trim());
    this.#db.run(
      "UPDATE projects SET name=?, setup_command=?, check_command=?, copy_history=? WHERE id=?",
      ...[name.trim(), setup_command.trim(), check_command.trim(), copy_history ? 1 : 0, id],
    );
    this.#changed("projects");
  }

  /** What the project's own files say about how to prepare and check it; the user decides whether to use it. */
  suggestedCommands(id) {
    return suggestProjectCommands(this.#activeProject(id).path);
  }

  /** Frees the folder for another workspace. With past tasks or cards the record stays, so their history is complete. */
  removeProject(id) {
    this.#activeProject(id);
    if (this.#db.get(`SELECT 1 FROM tasks WHERE project_id=? AND ${IS_OPEN}`, id))
      throw new UserError(
        "This project has tasks that are running or wait for approval. Finish or dismiss them first.",
      );
    // Tasks and cards keep pointing at the project, so its row stays for their history.
    if (
      this.#db.get("SELECT 1 FROM tasks WHERE project_id=?1 UNION SELECT 1 FROM board_cards WHERE project_id=?1", {
        1: id,
      })
    )
      this.#db.run("UPDATE projects SET removed_at=? WHERE id=?", Date.now(), id);
    else this.#db.run("DELETE FROM projects WHERE id=?", id);
    this.#changed("projects");
  }

  #activeProject(id) {
    const project = this.project(id);
    if (!project || project.removed_at) throw new UserError("Project not found", 404);
    return project;
  }

  /** Coordinators choose a project by name, so it has to be unambiguous. */
  #checkProjectName(workspaceId, name) {
    if (this.projects(workspaceId).some((project) => project.name === name))
      throw new UserError(`This workspace already has a project named "${name}". Choose another name.`);
  }

  #checkCoordinator(engine) {
    if (!engine.coordinator) throw new UserError(`${engine.name} cannot be the built-in coordinator`);
    if (this.coordinatorAccount()) throw new UserError("There is already a coordinator account");
  }

  #checkAccountName(workspaceId, name) {
    if (!name.trim()) throw new UserError("Enter an account name");
    if (this.accounts(workspaceId).some((account) => account.name === name))
      throw new UserError(`This workspace already has an account named "${name}". Choose another name.`);
  }

  /** The id of a deleted account stays taken while its tasks refer to it. */
  #freeAccountId(base) {
    return firstFree(
      base,
      "-",
      this.#db.all("SELECT id FROM accounts").map((account) => account.id),
    );
  }

  #freeAccountName(workspaceId, base) {
    return firstFree(
      base,
      " ",
      this.accounts(workspaceId).map((account) => account.name),
    );
  }

  #changed(what) {
    this.#bus.emit("change", { what });
  }
}

/** The base itself, or the base with the first number that is not taken. */
function firstFree(base, separator, taken) {
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${base}${separator}${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
}

function checkLocalUrl(engine, url) {
  if (!url) return "";
  if (!engine.supportsLocalModel) throw new UserError(`${engine.name} does not use a local model address`);
  if (!/^https?:\/\//.test(url) || !URL.canParse(url))
    throw new UserError("A local model address must start with http://");
  return url;
}
