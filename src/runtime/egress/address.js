/** How containers reach the proxy, and through it services on the user's computer. */
export const PROXY_NAME = "kahya-proxy";
export const PROXY_PORT = 3128;

const PROXY_URL = `http://${PROXY_NAME}:${PROXY_PORT}`;
const THIS_COMPUTER = new Set(["localhost", "127.0.0.1", "[::1]", "host.docker.internal"]);
const DEFAULT_PORTS = { "http:": 80, "https:": 443 };

export const PROXY_ENVIRONMENT = [
  ...["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"].map((name) => `${name}=${PROXY_URL}`),
  ...["NO_PROXY", "no_proxy"].map((name) => `${name}=localhost,127.0.0.1,::1,${PROXY_NAME}`),
  "NODE_USE_ENV_PROXY=1",
];

/**
 * Translates an address the user typed, such as a local model server, for use inside a container,
 * together with what the network rules need for it.
 *
 * @returns {{ url: string, allow: string[], hostRoutes: { port: number, path: string }[] }}
 */
export function reachFromContainer(address) {
  const url = new URL(address);
  const port = Number(url.port || DEFAULT_PORTS[url.protocol]);
  if (!THIS_COMPUTER.has(url.hostname)) return { url: address, allow: [`${url.hostname}:${port}`], hostRoutes: [] };
  if (url.protocol === "https:") {
    url.hostname = "host.docker.internal";
    return { url: url.href, allow: [`host.docker.internal:${port}`], hostRoutes: [] };
  }
  const path = url.pathname.replace(/\/$/, "");
  return { url: `${PROXY_URL}/host/${port}${path}`, allow: [], hostRoutes: [{ port, path: path || "/" }] };
}
