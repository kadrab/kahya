import { UserError } from "../errors.js";
import { reachFromContainer } from "../runtime/egress/address.js";
import { stripAnsi } from "../text.js";
import { COORDINATOR_WORKSPACE } from "./registry.js";
import { COORDINATOR_PROMPT } from "./prompts.js";

const INSTALL_TIMEOUT_MS = 300_000;
const NO_QUOTA = "This CLI has no command for its quota; tokens spent through Kahya are shown below.";

/** Manages an account's container, login, models and quota. CLI differences live in the adapter. */
export class AccountService {
  #registry;
  #engines;
  #runtime;
  #network;
  #coordinatorEndpoint;
  #prepared = new Set();

  constructor({ registry, engines, runtime, network, bus, coordinatorEndpoint }) {
    this.#registry = registry;
    this.#engines = engines;
    this.#runtime = runtime;
    this.#network = network;
    this.#coordinatorEndpoint = coordinatorEndpoint;
    bus.on("account-updated", (id) => this.#prepared.delete(id));
    bus.on("account-removed", ({ id }) => this.#prepared.delete(id));
  }

  /** Starts the container, installs the CLI if needed and writes its config files. */
  async prepare(account) {
    this.#network.sync(account.workspace_id);
    await this.#runtime.ensure(account);
    if (this.#prepared.has(account.id)) return;
    const engine = this.#engines.get(account.engine);
    if (engine.install) {
      const result = await this.#runtime.run(account, engine.install, { timeoutMs: INSTALL_TIMEOUT_MS });
      if (result.code !== 0) throw new Error("Could not install the CLI: " + result.err.slice(-400));
    }
    for (const { path, content } of await this.#configFiles(account, engine))
      await this.#runtime.writeHomeFile(account, path, content);
    this.#prepared.add(account.id);
  }

  async checkAuth(id) {
    const account = this.#registry.account(id);
    const { auth } = this.#engines.get(account.engine);
    await this.prepare(account);
    const result = auth
      ? auth.parse(cleanOutput(await this.#runtime.run(account, auth.command)), account)
      : { ok: false, detail: "No status command is defined" };
    this.#registry.saveAccountCheck(id, "auth", result);
    return result;
  }

  async refreshQuota(id) {
    const account = this.#registry.account(id);
    const quota = await this.#readQuota(account).catch((error) => ({ rows: [], note: error.message }));
    this.#registry.saveAccountCheck(id, "quota", quota);
    return quota;
  }

  async models(id) {
    const account = this.#registry.account(id);
    const engine = this.#engines.get(account.engine);
    if (!engine.modelList) return engine.models || [];
    await this.prepare(account);
    const { out } = await this.#runtime.run(account, engine.modelList.command, { timeoutMs: 40_000 });
    return engine.modelList.parse(out);
  }

  async openTerminal(id, mode) {
    const account = this.#registry.account(id);
    const engine = this.#engines.get(account.engine);
    const command = { login: engine.login, cli: engine.tui }[mode];
    if (!command?.length) throw new UserError("No command is defined for this CLI");
    await this.prepare(account);
    return this.#runtime.openTerminal(account, command);
  }

  async #readQuota(account) {
    const { quota } = this.#engines.get(account.engine);
    if (!quota) return { rows: [], note: NO_QUOTA };
    await this.prepare(account);
    const { rows, note } = quota.parse(await this.#runtime.run(account, quota.command, { timeoutMs: quota.timeoutMs }));
    return { rows, note: note || (rows.length ? "" : "Could not read the quota. Make sure the account is signed in.") };
  }

  async #configFiles(account, engine) {
    if (!engine.configure) return [];
    return engine.configure({
      account,
      localUrl: account.local_url && reachFromContainer(account.local_url).url,
      localModels: account.local_url ? await listLocalModels(account.local_url) : [],
      coordinator:
        account.workspace_id === COORDINATOR_WORKSPACE
          ? { ...this.#coordinatorEndpoint, prompt: COORDINATOR_PROMPT }
          : null,
    });
  }
}

const cleanOutput = ({ code, out, err }) => ({ code, out: stripAnsi(out), err: stripAnsi(err) });

async function listLocalModels(url) {
  try {
    const response = await fetch(url.replace(/\/$/, "") + "/models", { signal: AbortSignal.timeout(4000) });
    return ((await response.json()).data || []).map((model) => model.id);
  } catch {
    throw new UserError("Could not reach the local model server: " + url);
  }
}
