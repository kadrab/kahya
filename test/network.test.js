import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { EgressGateway } from "../src/runtime/egress-gateway.js";
import { reachFromContainer } from "../src/runtime/egress/address.js";
import { decide, isPrivateAddress, parseRule, routeAllowed } from "../src/runtime/egress/policy.mjs";
import { createProxy } from "../src/runtime/egress/proxy.mjs";
import { createKahya, tempDir } from "./support/kahya.js";

const policy = (rules = {}) => ({ mode: "limited", allow: [], hostRoutes: [], ...rules });
const listen = (server) =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

test("rules match exact names, subdomains and ports, nothing more", () => {
  const allowed = (rule, host, port = 443) => decide(policy({ allow: [rule] }), host, port).allowed;
  assert.ok(allowed("example.com", "EXAMPLE.com."));
  assert.ok(!allowed("example.com", "www.example.com"));
  assert.ok(!allowed("example.com", "example.com.evil.test"));
  assert.ok(allowed("*.example.com", "a.b.example.com"));
  assert.ok(!allowed("*.example.com", "badexample.com"));
  assert.ok(!allowed("example.com", "example.com", 22));
  assert.ok(allowed("example.com:8443", "example.com", 8443));
  assert.ok(!allowed("example.com:8443", "example.com", 443));
  for (const bad of ["", "https://example.com", "a b", "*", "example.com/path", "x:0", "x:99999", "a.*.com"])
    assert.equal(parseRule(bad), null, bad);
});

test("only a host listed by its exact name may be private", () => {
  assert.equal(decide(policy({ allow: ["*.example.com"] }), "a.example.com", 443).privateAllowed, false);
  assert.equal(decide(policy({ mode: "open" }), "a.example.com", 443).privateAllowed, false);
  assert.equal(decide(policy({ allow: ["nas.example.com"] }), "nas.example.com", 443).privateAllowed, true);
  for (const address of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "::1", "fd00::1"])
    assert.ok(isPrivateAddress(address), address);
  assert.ok(isPrivateAddress("::ffff:192.168.0.1"));
  for (const address of ["1.1.1.1", "172.32.0.1", "2606:4700::1111"]) assert.ok(!isPrivateAddress(address), address);
});

test("a route to this computer covers one port and path", () => {
  const rules = policy({ hostRoutes: [{ port: 4700, path: "/mcp" }] });
  assert.ok(routeAllowed(rules, 4700, "/mcp"));
  for (const target of ["/api/state", "/mcpx", "/mcp/../api/state", "/mcp/%2e%2e/api/state"])
    assert.ok(!routeAllowed(rules, 4700, target), target);
  assert.ok(!routeAllowed(rules, 5432, "/mcp"));
});

test("addresses on this computer go through the proxy route, others get a rule", () => {
  assert.deepEqual(reachFromContainer("http://localhost:11434/v1/"), {
    url: "http://kahya-proxy:3128/host/11434/v1",
    allow: [],
    hostRoutes: [{ port: 11434, path: "/v1" }],
  });
  assert.deepEqual(reachFromContainer("http://192.168.1.5:8080/v1").allow, ["192.168.1.5:8080"]);
});

async function startProxy(t, rules) {
  const target = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => response.end(`${request.method} ${request.url} ${request.headers.host} ${body}`));
  });
  const targetPort = await listen(target);
  const policyFile = path.join(tempDir(), "policy.json");
  const setPolicy = (next) => fs.writeFileSync(policyFile, JSON.stringify(policy(next(targetPort))));
  setPolicy(rules);
  const log = [];
  const proxy = createProxy({ policyFile, log: (line) => log.push(JSON.parse(line)), host: "127.0.0.1" });
  const port = await listen(proxy);
  t.after(() => [target, proxy].forEach((server) => (server.closeAllConnections(), server.close())));
  const request = (url, options = {}) =>
    new Promise((resolve, reject) => {
      const outgoing = http.request({ host: "127.0.0.1", port, path: url, ...options }, (reply) => {
        let text = "";
        reply.on("data", (chunk) => (text += chunk)).on("end", () => resolve({ status: reply.statusCode, text }));
      });
      outgoing.on("error", reject).end(options.body);
    });
  const connect = (authority) =>
    new Promise((resolve, reject) => {
      const socket = net.connect(port, "127.0.0.1", () =>
        socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`),
      );
      socket.once("data", (data) => resolve({ socket, reply: data.toString() })).on("error", reject);
    });
  return { request, connect, setPolicy, log, targetPort, policyFile };
}

test("the proxy forwards what is listed and refuses the rest", async (t) => {
  const { request, connect, setPolicy, log, targetPort } = await startProxy(t, (port) => ({
    allow: [`localhost:${port}`],
    hostRoutes: [{ port, path: "/mcp" }],
  }));
  const plain = await request(`http://localhost:${targetPort}/a?b=1`, { method: "POST", body: "data" });
  assert.deepEqual([plain.status, plain.text], [200, `POST /a?b=1 localhost:${targetPort} data`]);
  const routed = await request(`/host/${targetPort}/mcp`, { method: "POST", body: "x" });
  assert.equal(routed.text, `POST /mcp host.docker.internal:${targetPort} x`);
  assert.equal((await request(`/host/${targetPort}/api/state`)).status, 403);
  assert.equal((await request(`/host/${targetPort}/mcp/../api/state`)).status, 403);
  assert.equal((await request("/anything")).status, 400);

  const { socket, reply } = await connect(`localhost:${targetPort}`);
  assert.match(reply, /^HTTP\/1.1 200/);
  const answer = new Promise((resolve) => socket.once("data", (data) => resolve(data.toString())));
  socket.write("GET /tunnel HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
  assert.match(await answer, /GET \/tunnel x/);

  const refused = await connect("blocked.example:443");
  assert.match(refused.reply, /^HTTP\/1.1 403[\s\S]*blocked\.example:443 is not on the network allow list/);
  assert.ok(log.some((entry) => entry.blocked === "blocked.example:443" && !entry.private));

  setPolicy(() => ({ mode: "open" }));
  assert.match((await connect(`localhost:${targetPort}`)).reply, /^HTTP\/1.1 403/);
  assert.ok(log.some((entry) => entry.blocked === `localhost:${targetPort}` && entry.private));
});

test("a request waits for rules that are being replaced, and nothing passes without rules", async (t) => {
  const { request, setPolicy, targetPort, policyFile } = await startProxy(t, () => ({}));
  const route = (port) => ({ hostRoutes: [{ port, path: "/mcp" }] });
  fs.rmSync(policyFile);
  const early = request(`/host/${targetPort}/mcp`, { method: "POST", body: "x" });
  const forbidden = request(`/host/${targetPort}/api/state`);
  setTimeout(() => setPolicy(route), 200);
  assert.deepEqual([(await early).status, (await forbidden).status], [200, 403]);
  fs.rmSync(policyFile);
  assert.equal((await request(`/host/${targetPort}/mcp`)).status, 502);
});

test("rules that did not change are not written again", () => {
  const dir = tempDir();
  const gateway = new EgressGateway(null, { dirs: { network: dir } });
  const file = path.join(dir, "coordinator", "policy.json");
  gateway.setPolicy("coordinator", policy());
  const { ino } = fs.statSync(file);
  gateway.setPolicy("coordinator", policy());
  assert.equal(fs.statSync(file).ino, ino);
  gateway.setPolicy("coordinator", policy({ mode: "open" }));
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).mode, "open");
});

test("a workspace gets the hosts of its own CLIs; only the coordinator reaches the MCP server", async () => {
  const { registry, network, runtime, config } = await createKahya();
  registry.addAccount({ workspace_id: "workspace-1", engine: "claude" });
  registry.addAccount({ workspace_id: "workspace-1", engine: "opencode", local_url: "http://localhost:11434/v1" });
  registry.addAccount({ workspace_id: "coordinator", engine: "claude" });
  registry.allWorkspaces().forEach(({ id }) => network.sync(id));
  const { "workspace-1": first, "workspace-2": second, coordinator } = runtime.policies;
  assert.ok(first.allow.includes("api.anthropic.com") && first.allow.includes("registry.npmjs.org"));
  assert.deepEqual(first.hostRoutes, [{ port: 11434, path: "/v1" }]);
  assert.ok(!second.allow.includes("api.anthropic.com"));
  assert.deepEqual(second.hostRoutes, []);
  assert.deepEqual(coordinator.hostRoutes, [{ port: config.port, path: "/mcp" }]);
  assert.ok(!coordinator.allow.includes("registry.npmjs.org"));
});

test("network rules are checked, saved per workspace and take refused hosts off the list", async () => {
  const { network, runtime } = await createKahya();
  runtime.blocked = [
    { host: "github.com:443", private: false, at: 3 },
    { host: "github.com:80", private: false, at: 2 },
    { host: "nas.example:443", private: true, at: 1 },
  ];
  const refused = async () => (await network.describe("workspace-1")).blocked.map(({ host }) => host);
  assert.deepEqual(await refused(), ["github.com", "nas.example"]);
  assert.throws(() => network.update("workspace-1", { mode: "limited", hosts: "https://x.com" }), /not a host name/);
  assert.throws(() => network.update("workspace-1", { mode: "any", hosts: "" }), /Choose/);
  network.update("workspace-1", { mode: "limited", hosts: "GitHub.com, *.example.com" });
  assert.ok(runtime.policies["workspace-1"].allow.includes("github.com"));
  assert.ok(!runtime.policies["workspace-2"].allow.includes("github.com"));
  assert.deepEqual(await refused(), ["nas.example"]);
  network.update("workspace-1", { mode: "open", hosts: "" });
  assert.deepEqual(await refused(), ["nas.example"]);
});
