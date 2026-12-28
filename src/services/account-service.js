import { UserError } from "../errors.js";
import { reachFromContainer } from "../runtime/egress/address.js";
import { stripAnsi } from "../text.js";
import { COORDINATOR_WORKSPACE } from "./registry.js";
import { COORDINATOR_PROMPT } from "./prompts.js";

const INSTALL_TIMEOUT_MS = 300_000;
/** The listing itself and what only keeps a container alive. */
const IDLE_COMMANDS = /^(ps -eo|sleep infinity|tail -f \/dev\/null)/;
const NO_QUOTA = "This CLI has no command for its quota; tokens spent through Kahya are shown below.";

/** Manages an account's container, login, models and quota. CLI differences live in the adapter. */
export class AccountService {
  #registry;
  #engines;
  #runtime;
  #network;
  #coordinatorEndpoint;
  #prepared = new Set();
  #modelLists = new Map(); // what a CLI listed last; asking again starts its container

  constructor({ registry, engines, runtime, network, bus, coordinatorEndpoint }) {
    this.#registry = registry;
    this.#engines = engines;
    this.#runtime = runtime;
    this.#network = network;
    this.#coordinatorEndpoint = coordinatorEndpoint;
    const forget = (id) => {
      this.#prepared.delete(id);
      this.#modelLists.delete(id);
    };
    bus.on("account-updated", forget);
    bus.on("account-removed", ({ id }) => forget(id));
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
    const models = engine.modelList.parse(out);
    if (models.length) this.#modelLists.set(id, models);
    return models;
  }

  /** The models that are known without asking the CLI; may be empty. */
  knownModels(account) {
    return this.#modelLists.get(account.id) || this.#engines.get(account.engine).models || [];
  }

  /** `mode` "shell" is a plain shell; `cwd` is a folder inside the container. */
  async openTerminal(id, mode, cwd = "/work") {
    const account = this.#registry.account(id);
    const engine = this.#engines.get(account.engine);
    const command = { login: engine.login, cli: engine.tui, shell: ["bash"] }[mode];
    if (!command?.length) throw new UserError("No command is defined for this CLI");
    await this.prepare(account);
    return this.#runtime.openTerminal(account, command, cwd);
  }

  /**
   * What runs in the account's container right now, apart from what keeps the container itself up.
   * A container that is not running is not started for the answer.
   */
  async processes(id) {
    const account = this.#registry.account(id);
    if ((await this.#runtime.state(account)) !== "running") return [];
    const { out } = await this.#runtime.run(account, ["ps", "-eo", "pid=,etimes=,args="], { timeoutMs: 8000 });
    return out
      .split("\n")
      .map((line) => /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line))
      .filter((found) => found && Number(found[1]) > 1 && !IDLE_COMMANDS.test(found[3]))
      .map(([, pid, seconds, command]) => ({
        account_id: account.id,
        pid: Number(pid),
        seconds: Number(seconds),
        command,
      }));
  }

  /** Ends one process in the container. The project is never touched by this. */
  async stopProcess(id, pid) {
    const account = this.#registry.account(id);
    if (!Number.isInteger(pid) || pid <= 1) throw new UserError("That is not a process that can be stopped");
    await this.#runtime.run(account, ["kill", "-TERM", String(pid)], { timeoutMs: 8000 });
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
