import { currentRows } from "./usage-limits.js";

/** The overview a coordinator sees. Contains no folder paths. */
export class WorkspaceOverview {
  #registry;
  #tasks;
  #skills;
  #runner;
  #accounts;

  constructor({ registry, tasks, skills, runner, accounts }) {
    this.#registry = registry;
    this.#tasks = tasks;
    this.#skills = skills;
    this.#runner = runner;
    this.#accounts = accounts;
  }

  /** @param {import("./callers.js").Caller} caller */
  describe(caller) {
    return this.#registry
      .workspaces()
      .filter((workspace) => caller.canSee(workspace.id))
      .map((workspace) => ({
        id: workspace.id,
        name: workspace.name,
        hints: workspace.hints,
        default_account: workspace.default_account_id,
        projects: this.#registry.projects(workspace.id).map((project) => project.name),
        accounts: this.#registry.accounts(workspace.id).map((account) => this.#account(account)),
        skills: this.#skills.forWorkspace(workspace.id).map(({ name, description }) => ({ name, description })),
      }));
  }

  /** The same without the skills, which a coordinator only needs when the user asks for one. */
  brief(caller) {
    return this.describe(caller).map((workspace) => ({ ...workspace, skills: undefined }));
  }

  #account(account) {
    const { id, name, engine, model, good_at } = account;
    const quota = account.quota ? currentRows(JSON.parse(account.quota).rows) : [];
    return {
      ...{ id, name, engine, model, good_at },
      models: this.#accounts.knownModels(account),
      busy: this.#runner.isBusy(id),
      quota_used: quota.map((row) => `${row.label}: ${Math.round(row.percent)}%`).join(", ") || undefined,
      history: this.#tasks.accountHistory(id),
    };
  }
}
