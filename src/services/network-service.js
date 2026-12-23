import { UserError } from "../errors.js";
import { reachFromContainer } from "../runtime/egress/address.js";
import { decide, parseRule } from "../runtime/egress/policy.mjs";
import { COORDINATOR_WORKSPACE } from "./registry.js";

const MODES = ["limited", "open"];
const PACKAGE_HOSTS = [
  ...["registry.npmjs.org", "registry.yarnpkg.com"],
  ...["pypi.org", "files.pythonhosted.org"],
  ...["index.crates.io", "static.crates.io"],
  ...["proxy.golang.org", "sum.golang.org"],
];

/** Decides what the containers of a workspace may reach. The runtime enforces it. */
export class NetworkService {
  #registry;
  #engines;
  #runtime;
  #coordinatorUrl;

  constructor({ registry, engines, runtime, coordinatorUrl }) {
    this.#registry = registry;
    this.#engines = engines;
    this.#runtime = runtime;
    this.#coordinatorUrl = coordinatorUrl;
  }

  /** Hands the current rules to the runtime. Has to happen before a container starts. */
  sync(workspaceId) {
    this.#runtime.setNetworkPolicy(workspaceId, this.#policy(workspaceId));
  }

  async describe(workspaceId) {
    const workspace = this.#requireWorkspace(workspaceId);
    const policy = this.#policy(workspaceId);
    const blocked = await this.#runtime.blockedHosts(workspaceId);
    return {
      mode: workspace.network,
      hosts: words(workspace.allowed_hosts),
      builtIn: this.#builtInHosts(workspaceId),
      blocked: uniqueByHost(blocked.map(asRule)).filter((entry) => isStillBlocked(policy, entry)),
    };
  }

  update(workspaceId, { mode, hosts }) {
    this.#requireWorkspace(workspaceId);
    if (!MODES.includes(mode)) throw new UserError("Choose which hosts can be reached");
    const rules = words(hosts);
    const invalid = rules.find((rule) => !parseRule(rule));
    if (invalid)
      throw new UserError(`"${invalid}" is not a host name. Examples: github.com, *.example.com, example.com:8443`);
    this.#registry.setNetwork(workspaceId, { mode, hosts: [...new Set(rules)].join("\n") });
    this.sync(workspaceId);
  }

  /** @returns {import("../runtime/egress/policy.mjs").Policy} */
  #policy(workspaceId) {
    const workspace = this.#requireWorkspace(workspaceId);
    const addresses = this.#registry
      .accounts(workspaceId)
      .map((account) => account.local_url)
      .filter(Boolean);
    if (workspaceId === COORDINATOR_WORKSPACE) addresses.push(this.#coordinatorUrl);
    const targets = addresses.map(reachFromContainer);
    return {
      mode: workspace.network,
      allow: [
        ...this.#builtInHosts(workspaceId),
        ...targets.flatMap((target) => target.allow),
        ...words(workspace.allowed_hosts),
      ],
      hostRoutes: targets.flatMap((target) => target.hostRoutes),
    };
  }

  #builtInHosts(workspaceId) {
    const engines = this.#registry.accounts(workspaceId).map((account) => this.#engines.get(account.engine));
    const packages = workspaceId === COORDINATOR_WORKSPACE ? [] : PACKAGE_HOSTS;
    return [...new Set([...engines.flatMap((engine) => engine.hosts ?? []), ...packages])];
  }

  #requireWorkspace(id) {
    const workspace = this.#registry.workspace(id);
    if (!workspace) throw new UserError("Workspace not found: " + id, 404);
    return workspace;
  }
}

const words = (text) =>
  String(text ?? "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());

/** Removes the ports a rule covers by itself, so the text can be added to the list as it is. */
const asRule = ({ host, ...details }) => ({ ...details, host: host.replace(/:(80|443)$/, "") });

const uniqueByHost = (entries) => [...new Map(entries.map((entry) => [entry.host, entry])).values()];

function isStillBlocked(policy, { host, private: isPrivate }) {
  const rule = parseRule(host);
  if (!rule) return false; // for example an IPv6 address, which cannot be listed
  const { allowed, privateAllowed } = decide(policy, rule.host, rule.port ?? 443);
  return !allowed || (isPrivate && !privateAllowed);
}
