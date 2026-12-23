import path from "node:path";
import { UserError } from "../errors.js";
import { slugify } from "../text.js";
import { foldersOverlap, resolveProjectFolder } from "../runtime/project-folder.js";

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
    return this.#db.all("SELECT * FROM accounts WHERE ?1 IS NULL OR workspace_id=?1 ORDER BY created_at, rowid", {
      1: workspaceId,
    });
  }

  account(id) {
    const account = this.#db.get("SELECT * FROM accounts WHERE id=?", id);
    if (!account) throw new UserError("Account not found: " + id, 404);
    return account;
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
    const id = this.#freeAccountId(slugify(`${workspaceId}-${name || engine.id}`));
    this.#db.run(
      "INSERT INTO accounts(id,workspace_id,name,engine,model,local_url,good_at,created_at) VALUES(?,?,?,?,?,?,?,?)",
      ...[id, workspaceId, name || engine.name, engine.id, model, localUrl, good_at, Date.now()],
    );
    if (!workspace.default_account_id)
      this.#db.run("UPDATE workspaces SET default_account_id=? WHERE id=?", id, workspaceId);
    this.#changed("accounts");
    return { id };
  }

  updateAccount(id, changes) {
    const next = { ...this.account(id), ...changes };
    const localUrl = checkLocalUrl(this.#engines.get(next.engine), next.local_url);
    this.#db.run(
      "UPDATE accounts SET name=?, model=?, good_at=?, local_url=?, auto_resume=? WHERE id=?",
      ...[next.name, next.model, next.good_at, localUrl, next.auto_resume ? 1 : 0, id],
    );
    this.#bus.emit("account-updated", id);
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
    return this.#db.all("SELECT * FROM projects WHERE ?1 IS NULL OR workspace_id=?1 ORDER BY name", { 1: workspaceId });
  }

  project(id) {
    return this.#db.get("SELECT * FROM projects WHERE id=?", id);
  }

  addProject({ workspace_id: workspaceId, path: folder, name, setup_command = "", check_command = "" }) {
    this.requireWorkspace(workspaceId);
    const real = resolveProjectFolder(folder);
    const clash = this.projects().find((project) => foldersOverlap(real, project.path));
    if (clash)
      throw new UserError(
        `This folder overlaps "${clash.name}" in the workspace "${this.workspace(clash.workspace_id).name}"`,
      );
    const { lastInsertRowid } = this.#db.run(
      "INSERT INTO projects(workspace_id,name,path,setup_command,check_command) VALUES(?,?,?,?,?)",
      ...[workspaceId, name || path.basename(real), real, setup_command.trim(), check_command.trim()],
    );
    this.#changed("projects");
    return { id: Number(lastInsertRowid) };
  }

  updateProject(id, changes) {
    const project = this.project(id);
    if (!project) throw new UserError("Project not found", 404);
    const { setup_command, check_command } = { ...project, ...changes };
    this.#db.run(
      "UPDATE projects SET setup_command=?, check_command=? WHERE id=?",
      ...[setup_command.trim(), check_command.trim(), id],
    );
    this.#changed("projects");
  }

  removeProject(id) {
    if (this.#db.get("SELECT 1 FROM tasks WHERE project_id=?", id))
      throw new UserError("This project has task history and cannot be removed");
    this.#db.run("DELETE FROM projects WHERE id=?", id);
    this.#changed("projects");
  }

  #checkCoordinator(engine) {
    if (!engine.coordinator) throw new UserError(`${engine.name} cannot be the built-in coordinator`);
    if (this.coordinatorAccount()) throw new UserError("There is already a coordinator account");
  }

  #freeAccountId(base) {
    const taken = new Set(this.accounts().map((account) => account.id));
    for (let n = 1; ; n++) {
      const id = n === 1 ? base : `${base}-${n}`;
      if (!taken.has(id)) return id;
    }
  }

  #changed(what) {
    this.#bus.emit("change", { what });
  }
}

function checkLocalUrl(engine, url) {
  if (!url) return "";
  if (!engine.supportsLocalModel) throw new UserError(`${engine.name} does not use a local model address`);
  if (!/^https?:\/\//.test(url) || !URL.canParse(url))
    throw new UserError("A local model address must start with http://");
  return url;
}
