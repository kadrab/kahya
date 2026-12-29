import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROXY_NAME, PROXY_PORT } from "./egress/address.js";

const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "egress");
const POLICY_FILE = "policy.json";
const LIMITS = { Memory: 256 * 1024 ** 2, NanoCpus: 1e9, PidsLimit: 128 };
const LOG_LINES = 1000;
const ISOLATED = { "com.docker.network.bridge.gateway_mode_ipv4": "isolated" };

/**
 * One closed network per workspace and a proxy container as its only exit. Account containers cannot
 * go around the proxy, whatever they do with their proxy settings.
 */
export class EgressGateway {
  #docker;
  #config;
  #starting = new Map();

  constructor(docker, config) {
    this.#docker = docker;
    this.#config = config;
  }

  /** @returns {Promise<string>} the network that account containers of this workspace join */
  ensure(workspaceId) {
    if (!this.#starting.has(workspaceId))
      this.#starting.set(
        workspaceId,
        this.#startOrCreate(workspaceId).finally(() => this.#starting.delete(workspaceId)),
      );
    return this.#starting.get(workspaceId);
  }

  /** Takes down the proxy and both networks of a workspace that has no containers left. `ensure` builds them again. */
  async remove(workspaceId) {
    await this.#starting.get(workspaceId)?.catch(() => {});
    await this.#proxy(workspaceId).remove({ force: true }).catch(ignoreMissing);
    for (const kind of ["net", "exit"])
      await this.#docker.getNetwork(this.#name(kind, workspaceId)).remove().catch(ignoreMissing);
  }

  /**
   * Replaces the rules. The running proxy reads them for its next request. Rules that did not change
   * are not written again: with Docker Desktop a replaced file is missing in the container for a
   * moment, and this is called right before every run, whose first request would then fail.
   */
  setPolicy(workspaceId, policy) {
    const file = path.join(this.#policyDir(workspaceId), POLICY_FILE);
    const text = JSON.stringify(policy, null, 2);
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return;
    const temporary = `${file}.${crypto.randomUUID()}`;
    fs.writeFileSync(temporary, text);
    fs.renameSync(temporary, file);
  }

  /** Hosts the proxy refused lately, newest first. @returns {Promise<{ host: string, private: boolean, at: number }[]>} */
  async blocked(workspaceId) {
    const log = await this.#proxy(workspaceId)
      .logs({ stdout: true, stderr: false, tail: LOG_LINES })
      .catch(ignoreMissing);
    const latest = new Map();
    for (const [, entry] of String(log ?? "").matchAll(/(\{"blocked".*\})/g)) {
      const { blocked: host, ...details } = JSON.parse(entry);
      latest.set(host, { host, ...details });
    }
    return [...latest.values()].sort((a, b) => b.at - a.at);
  }

  async #startOrCreate(workspaceId) {
    const network = this.#name("net", workspaceId);
    const proxy = this.#proxy(workspaceId);
    const existing = await proxy.inspect().catch(ignoreMissing);
    if (existing?.State.Running) return network;
    if (existing) await proxy.remove({ force: true });
    await this.#createNetwork(network, { Internal: true, Options: ISOLATED });
    const exit = this.#name("exit", workspaceId);
    await this.#createNetwork(exit);
    await this.#createProxy(workspaceId, network, exit);
    return network;
  }

  async #createProxy(workspaceId, network, exit) {
    const { prefix, image } = this.#config;
    const container = await this.#docker.createContainer({
      name: this.#name("proxy", workspaceId),
      Image: image,
      Cmd: ["node", "/proxy/main.mjs"],
      Labels: { kahya: prefix, "kahya.workspace": workspaceId },
      Env: [`KAHYA_POLICY=/policy/${POLICY_FILE}`, `KAHYA_PROXY_PORT=${PROXY_PORT}`],
      HostConfig: {
        ...LIMITS,
        Binds: [`${SCRIPTS}:/proxy:ro`, `${this.#policyDir(workspaceId)}:/policy:ro`],
        NetworkMode: exit,
        ReadonlyRootfs: true,
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges"],
        ExtraHosts: ["host.docker.internal:host-gateway"],
        LogConfig: { Type: "json-file", Config: { "max-size": "1m", "max-file": "2" } },
      },
    });
    await this.#docker
      .getNetwork(network)
      .connect({ Container: container.id, EndpointConfig: { Aliases: [PROXY_NAME] } });
    await container.start();
  }

  async #createNetwork(name, { Internal = false, Options = {} } = {}) {
    if (await this.#docker.getNetwork(name).inspect().catch(ignoreMissing)) return;
    const create = (options) =>
      this.#docker.createNetwork({
        Name: name,
        Driver: "bridge",
        Internal,
        Options: options,
        Labels: { kahya: this.#config.prefix },
      });
    // Before Docker 28 there is no isolated mode; an internal network still has no way out.
    await create(Options).catch((error) => (Object.keys(Options).length ? create({}) : Promise.reject(error)));
  }

  #proxy(workspaceId) {
    return this.#docker.getContainer(this.#name("proxy", workspaceId));
  }

  // Underscores keep these apart from account containers, whose ids never contain one.
  #name(kind, workspaceId) {
    return `${this.#config.prefix}_${kind}_${workspaceId}`;
  }

  #policyDir(workspaceId) {
    const dir = path.join(this.#config.dirs.network, workspaceId);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
}

const ignoreMissing = (error) => {
  if (error.statusCode !== 404) throw error;
  return null;
};
