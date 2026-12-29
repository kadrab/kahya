import dns from "node:dns/promises";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { decide, isPrivateAddress, normalizeHost, routeAllowed } from "./policy.mjs";

/**
 * The only way out of a workspace's network. Runs in its own container and uses only Node's modules.
 * Three kinds of request: CONNECT for HTTPS, plain proxy requests, and `/host/<port>/<path>` for
 * services on the user's computer. The rules are read for each request, so a change applies at once.
 */

const HOST = "host.docker.internal";
const HOST_ROUTE = /^\/host\/(\d{1,5})(\/.*)?$/;
const HOP_HEADERS = ["proxy-connection", "proxy-authorization", "connection", "keep-alive", "te", "upgrade"];
const LOG_INTERVAL_MS = 10_000;
const CONNECT_TIMEOUT_MS = 15_000;
const POLICY_ATTEMPTS = 40;
const POLICY_RETRY_MS = 50;

class Refused extends Error {}

/** @param {{ policyFile: string, log?: (line: string) => void, host?: string }} options */
export function createProxy({ policyFile, log = console.log, host = HOST }) {
  /**
   * With Docker Desktop the file is missing for a moment while Kahya replaces it, so this waits for
   * it. Without rules nothing is let through; older ones are not used, because a host may just have
   * been taken off the list.
   */
  const readPolicy = async (attempt = 1) => {
    try {
      return JSON.parse(fs.readFileSync(policyFile, "utf8"));
    } catch (error) {
      if (attempt === POLICY_ATTEMPTS) {
        log(`The network rules could not be read: ${error.message}`);
        throw error;
      }
      await sleep(POLICY_RETRY_MS);
      return readPolicy(attempt + 1);
    }
  };
  const lastLogged = new Map();

  const refuse = (hostname, port, isPrivate = false) => {
    const target = `${normalizeHost(hostname)}:${port}`;
    const now = Date.now();
    if (now - (lastLogged.get(target) ?? 0) > LOG_INTERVAL_MS) {
      if (lastLogged.size > 1000) lastLogged.clear();
      lastLogged.set(target, now);
      log(JSON.stringify({ blocked: target, private: isPrivate, at: now }));
    }
    return new Refused(`Kahya: ${target} is not on the network allow list of this workspace.\n`);
  };

  /** Resolves the name here and connects to that address, so the check and the connection cannot differ. */
  const resolveTarget = async (hostname, port) => {
    const { allowed, privateAllowed } = decide(await readPolicy(), hostname, port);
    if (!allowed) throw refuse(hostname, port, isPrivateLiteral(hostname));
    const addresses = await dns.lookup(normalizeHost(hostname), { all: true, order: "ipv4first" });
    const usable = addresses.find(({ address }) => privateAllowed || !isPrivateAddress(address));
    if (!usable) throw refuse(hostname, port, true);
    return usable.address;
  };

  const forward = (request, response, options) => {
    const headers = { ...request.headers, host: options.headerHost };
    for (const name of HOP_HEADERS) delete headers[name];
    const upstream = http.request({ ...options, method: request.method, headers }, (reply) => {
      response.writeHead(reply.statusCode, reply.headers);
      reply.pipe(response);
      reply.on("error", () => response.destroy());
    });
    upstream.on("error", (error) => fail(response, error));
    response.on("close", () => upstream.destroy());
    request.pipe(upstream);
  };

  const server = http.createServer(async (request, response) => {
    try {
      const route = HOST_ROUTE.exec(request.url);
      if (route) {
        const [, port, path = "/"] = route;
        if (!routeAllowed(await readPolicy(), Number(port), path)) throw refuse(HOST, Number(port), true);
        return forward(request, response, { host, port, path, headerHost: `${HOST}:${port}` });
      }
      const url = URL.canParse(request.url) ? new URL(request.url) : null;
      if (url?.protocol !== "http:") return response.writeHead(400).end("Not a proxy request\n");
      const port = Number(url.port || 80);
      const address = await resolveTarget(url.hostname, port);
      forward(request, response, { host: address, port, path: url.pathname + url.search, headerHost: url.host });
    } catch (error) {
      fail(response, error);
    }
  });

  server.on("connect", async (request, client, head) => {
    client.on("error", () => client.destroy());
    try {
      const [, hostname, port] = /^(.+):(\d{1,5})$/.exec(request.url) ?? [];
      if (!hostname) return client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      const address = await resolveTarget(hostname, Number(port));
      const upstream = net.connect({ host: address, port: Number(port) });
      upstream.setTimeout(CONNECT_TIMEOUT_MS, () => upstream.destroy());
      upstream.on("connect", () => {
        upstream.setTimeout(0);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        upstream.write(head);
        client.pipe(upstream).pipe(client);
      });
      upstream.on("error", () => client.destroy());
      upstream.on("close", () => client.destroy());
      client.on("close", () => upstream.destroy());
    } catch (error) {
      const refused = error instanceof Refused;
      const status = refused ? "403 Forbidden" : "502 Bad Gateway";
      const body = refused ? error.message : "Could not reach the host\n";
      client.end(
        `HTTP/1.1 ${status}\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
      );
    }
  });
  return server;
}

const isPrivateLiteral = (hostname) => {
  const address = normalizeHost(hostname);
  return net.isIP(address) !== 0 && isPrivateAddress(address);
};

function fail(response, error) {
  if (response.headersSent) return response.destroy();
  const refused = error instanceof Refused;
  response.writeHead(refused ? 403 : 502, { "Content-Type": "text/plain" });
  response.end(refused ? error.message : "Could not reach the host\n");
}
