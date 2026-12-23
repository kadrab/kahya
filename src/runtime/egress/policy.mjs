import net from "node:net";

/**
 * Network rules of one workspace. Shared by the server, which writes them, and the proxy container,
 * which enforces them; it may only use Node's own modules.
 *
 * @typedef {object} Policy
 * @property {"limited"|"open"} mode  `limited`: only listed hosts. `open`: any public host.
 * @property {string[]} allow         `host`, `*.host` or `host:port`. Without a port: 80 and 443.
 * @property {{ port: number, path: string }[]} hostRoutes  Services on the user's computer.
 */

const WEB_PORTS = [80, 443];
const NAME = /^(\*\.)?[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/;

/** Returns null when the text is not a valid rule. */
export function parseRule(text) {
  const match = /^(.+?)(?::(\d{1,5}))?$/.exec(String(text).trim().toLowerCase());
  const [, host, port] = match ?? [];
  if (!host || !NAME.test(host) || Number(port) > 65535 || port === "0") return null;
  return { host, port: port ? Number(port) : null };
}

/**
 * `privateAllowed` is only set for a host that is listed by its exact name. Any other name that
 * points to a private address could be a detour into the user's own network.
 *
 * @param {Policy} policy
 * @returns {{ allowed: boolean, privateAllowed: boolean }}
 */
export function decide(policy, hostname, port) {
  const host = normalizeHost(hostname);
  const matches = policy.allow
    .map(parseRule)
    .filter((rule) => rule && (rule.port ? rule.port === port : WEB_PORTS.includes(port)) && covers(rule.host, host));
  const privateAllowed = matches.some((rule) => rule.host === host);
  return { allowed: matches.length > 0 || policy.mode === "open", privateAllowed };
}

/** @param {Policy} policy */
export const routeAllowed = (policy, port, path) =>
  policy.hostRoutes.some((route) => route.port === port && isWithin(route.path, path));

const isWithin = (root, path) => {
  const { pathname } = new URL(path, "http://host");
  const base = root.replace(/\/$/, "");
  return pathname === base || pathname.startsWith(base + "/");
};

export const normalizeHost = (host) =>
  host
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");

const covers = (rule, host) => (rule.startsWith("*.") ? host.endsWith(rule.slice(1)) : host === rule);

const privateRanges = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["224.0.0.0", 3],
])
  privateRanges.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
])
  privateRanges.addSubnet(address, prefix, "ipv6");

export function isPrivateAddress(address) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  const plain = mapped ?? address;
  return privateRanges.check(plain, net.isIPv6(plain) ? "ipv6" : "ipv4");
}
