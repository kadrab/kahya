import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../src/http/app.js";
import { CoordinatorTurn } from "../src/services/callers.js";
import { createKahya, REPORT } from "./support/kahya.js";

async function startServer(t, options) {
  const kahya = await createKahya(options);
  const app = await createApp(kahya);
  await app.listen({ port: kahya.config.port, host: "127.0.0.1" });
  t.after(() => app.close());
  return kahya;
}

/** Connects with the .mcp.json file that Claude Code would read. */
async function connect(t, kahya, input = {}) {
  const { id } = kahya.clients.create({ engine: "claude", name: "Main Claude", ...input });
  const file = path.join(kahya.config.dirs.clients, id, ".mcp.json");
  const { url, headers } = JSON.parse(fs.readFileSync(file, "utf8")).mcpServers.kahya;
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
  t.after(() => client.close());
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const [{ text }] = result.content;
    return result.isError ? { error: text } : JSON.parse(text);
  };
  return { id, file, client, call, headers };
}
const job = { skills: [], reason: "test" };

test("an external CLI delegates, waits and gets the report; approval stays with the user", async (t) => {
  const kahya = await startServer(t, {
    script: async ({ folder }) => {
      fs.writeFileSync(path.join(folder, "a.txt"), "new\n");
      return `Done.\n${REPORT}`;
    },
  });
  const { id, client, call } = await connect(t, kahya);
  assert.match(client.getInstructions(), /Do not do the work yourself/);
  const tools = (await client.listTools()).tools.map((tool) => tool.name);
  assert.deepEqual(tools.sort(), [
    "cancel_task",
    "continue_task",
    "dispatch",
    "get_task",
    "list_workspaces",
    "recent_tasks",
    "review_task",
  ]);
  const workspaces = await call("list_workspaces");
  assert.deepEqual(
    workspaces.map((workspace) => workspace.id),
    ["workspace-1", "workspace-2"],
  );
  assert.ok(!JSON.stringify(workspaces).includes(kahya.home), "folder paths must not leak");

  const sent = await call("dispatch", { ...job, workspace: "workspace-1", prompt: "fix it" });
  const result = await call("get_task", { task_id: sent.id, wait_seconds: 10 });
  assert.deepEqual([result.status, result.approval, result.changed_files], ["done", "waiting", 1]);
  assert.match(result.report, /Changes: fixed/);
  const task = kahya.taskService.get(sent.id);
  assert.deepEqual([task.source, task.client_id], ["client", id]);
  assert.equal(fs.readFileSync(path.join(kahya.folders.api, "a.txt"), "utf8"), "one\n");
});

test("a CLI limited to one workspace cannot see, start, continue or stop work elsewhere", async (t) => {
  const kahya = await startServer(t);
  const { call } = await connect(t, kahya, { workspace_id: "workspace-1" });
  const other = kahya.taskService.dispatch({ workspace: "workspace-2", prompt: "private task" });
  await kahya.taskService.waitUntilSettled(other.id, 5000);
  assert.deepEqual(
    (await call("list_workspaces")).map((workspace) => workspace.id),
    ["workspace-1"],
  );
  assert.deepEqual(await call("recent_tasks", { workspace: "workspace-2" }), []);
  assert.match((await call("dispatch", { ...job, workspace: "workspace-2", prompt: "x" })).error, /no access/);
  assert.match((await call("get_task", { task_id: other.id })).error, /not found/);
  assert.match((await call("continue_task", { task_id: other.id, prompt: "x" })).error, /not found/);
  assert.match((await call("cancel_task", { task_id: other.id })).error, /not found/);
});

test("report content stays private when sharing is off", async (t) => {
  const kahya = await startServer(t);
  kahya.registry.updateWorkspace("workspace-1", { share_reports: false });
  const { call } = await connect(t, kahya);
  const { id } = await call("dispatch", { ...job, workspace: "workspace-1", prompt: "x" });
  const result = await call("get_task", { task_id: id, wait_seconds: 10 });
  assert.equal(result.status, "done");
  assert.equal(result.report, undefined);
  assert.match(result.note, /sharing is off/);
  const direct = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "confidential subject" });
  await kahya.taskService.waitUntilSettled(direct.id, 5000);
  const answers = [
    await call("recent_tasks", { workspace: "workspace-1" }),
    await call("continue_task", { task_id: direct.id, prompt: "go on" }),
    await call("get_task", { task_id: direct.id, wait_seconds: 10 }),
    await call("cancel_task", { task_id: direct.id }),
  ];
  assert.doesNotMatch(JSON.stringify(answers), /confidential/);
  assert.equal(answers[0].length, 2);
});

test("only a token hash is stored; disconnecting removes the file and the access", async (t) => {
  const kahya = await startServer(t);
  const { id, file, headers } = await connect(t, kahya);
  const token = headers.Authorization.replace("Bearer ", "");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(!JSON.stringify(kahya.db.all("SELECT * FROM clients")).includes(token));
  assert.ok(!JSON.stringify(kahya.clients.list()).includes(token));
  kahya.clients.revoke(id);
  assert.ok(!fs.existsSync(file));
  const post = (authorization) =>
    fetch(`http://127.0.0.1:${kahya.config.port}/mcp`, { method: "POST", headers: { authorization } });
  assert.equal((await post(headers.Authorization)).status, 401);
  assert.equal((await post("Bearer wrong")).status, 401);
});

test("the built-in coordinator token only works during an active reply", async (t) => {
  const kahya = await startServer(t);
  const headers = { authorization: `Bearer ${kahya.config.coordinatorToken}`, "content-type": "application/json" };
  const request = () =>
    fetch(`http://127.0.0.1:${kahya.config.port}/mcp`, {
      method: "POST",
      headers: { ...headers, accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
  assert.equal((await request()).status, 401);
  kahya.coordinator.currentTurn = new CoordinatorTurn();
  const names = (await (await request()).json()).result.tools.map((tool) => tool.name);
  assert.ok(names.includes("dispatch") && !names.includes("get_task"));
});

test("the UI rejects requests without a token or from a foreign origin", async (t) => {
  const { config } = await startServer(t);
  const status = async (headers) => (await fetch(`http://127.0.0.1:${config.port}/api/tasks`, { headers })).status;
  const cookie = `kahya=${config.uiToken}`;
  assert.equal(await status({}), 401);
  assert.equal(await status({ cookie, origin: "http://evil.example" }), 403);
  assert.equal(await status({ cookie }), 200);
});
