import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { main } from "../src/cli/main.js";
import { CodeSandbox } from "../src/runtime/code-sandbox.js";
import { REPORT, startServer } from "./support/kahya.js";

/** A scripting connection for Claude Code, used the way its launcher would use it. */
function connect(kahya, input = {}) {
  const { id } = kahya.clients.create({ engine: "claude", name: "Desk", mode: "script", ...input });
  const folder = path.join(kahya.config.dirs.clients, id);
  const file = path.join(folder, "connection.json");
  const { url, token } = JSON.parse(fs.readFileSync(file, "utf8"));
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const request = (pathname, init = {}) => fetch(url + pathname, { ...init, headers });
  const run = async (code, seconds) =>
    (await request("/script", { method: "POST", body: JSON.stringify({ code, seconds }) })).json();
  return { id, folder, file, token, request, run };
}

test("a script reaches nothing but the functions it was given", async () => {
  const sandbox = new CodeSandbox();
  const functions = {
    add: async ({ a, b }) => a + b,
    refuse: async () => Promise.reject(new Error("no access")),
  };
  const run = (code, timeoutMs = 2000) => sandbox.run(code, { functions, timeoutMs });
  const both = await run("async () => Promise.all([kahya.add({ a: 1, b: 2 }), kahya.add({ a: 3, b: 4 })])");
  assert.deepEqual(both.result, [3, 7]);
  const outside = await run("return [typeof process, typeof require, typeof fetch, typeof setTimeout]");
  assert.deepEqual(outside.result, Array(4).fill("undefined"));
  assert.equal((await run("try { await kahya.refuse() } catch (e) { return e.message }")).result, "no access");
  assert.match((await run("await kahya.refuse()")).error, /no access/);
  assert.deepEqual((await run("console.log('seen', { n: 1 }); return 1")).logs, ['seen {"n":1}']);
  // The script names the function it calls; names that every object inherits must not work.
  const inherited = await run("return __call('constructor', '{}').catch((error) => error.message)");
  assert.match(inherited.result, /not a function/);
});

test("a script that never stops is ended and does not hold up the server", async () => {
  const sandbox = new CodeSandbox();
  const functions = { slow: () => new Promise((resolve) => setTimeout(() => resolve("late"), 300)) };
  let ticks = 0;
  const ticker = setInterval(() => ticks++, 10);
  const spinning = await sandbox.run("while (true) {}", { functions, timeoutMs: 5000, cpuMs: 300 });
  clearInterval(ticker);
  assert.match(spinning.error, /computing time/);
  assert.ok(ticks > 10, `this thread kept running while the script spun (${ticks} ticks)`);

  const afterWaiting = await sandbox.run("await kahya.slow(); while (true) {}", {
    functions,
    timeoutMs: 5000,
    cpuMs: 100,
  });
  assert.match(afterWaiting.error, /computing time/);
  const waiting = await sandbox.run("return kahya.slow()", { functions, timeoutMs: 5000, cpuMs: 100 });
  assert.equal(waiting.result, "late", "waiting does not count as computing");
  const stuck = await sandbox.run("console.log('started'); await new Promise(() => {})", { functions, timeoutMs: 200 });
  assert.match(stuck.error, /ran longer/);
  assert.deepEqual(stuck.logs, ["started"], "what was logged before the end is kept");
});

test("one script sends tasks to several agents, waits for all and returns only what matters", async (t) => {
  const kahya = await startServer(t, { script: async () => `Done.\n${REPORT}` });
  const { run, request } = connect(kahya);
  const api = await (await request("/script/api")).text();
  assert.match(api, /declare const kahya: \{/);
  assert.match(api, /dispatch\(input: \{[\s\S]*workspace: string;[\s\S]*\}\): Promise<TaskSummary>;/);
  assert.match(api, /waitForTasks\(/);

  const outcome = await run(`async () => {
    const workspaces = await kahya.listWorkspaces();
    const sent = await Promise.all(workspaces.map((w) => kahya.dispatch({ workspace: w.id, prompt: "fix it" })));
    const done = await kahya.waitForTasks({ task_ids: sent.map((task) => task.id), wait_seconds: 20 });
    return done.map(({ workspace, status, report }) => ({ workspace, status, fixed: /fixed/.test(report) }));
  }`);
  assert.equal(outcome.ok, true, outcome.error);
  assert.deepEqual(outcome.result, [
    { workspace: "workspace-1", status: "done", fixed: true },
    { workspace: "workspace-2", status: "done", fixed: true },
  ]);
  assert.deepEqual(outcome.calls, ["list_workspaces", "dispatch", "dispatch", "wait_for_tasks"]);
  assert.deepEqual(
    kahya.tasks.list().map((task) => task.source),
    ["client", "client"],
  );
});

test("a script cannot do more than its connection: other workspaces stay closed", async (t) => {
  const kahya = await startServer(t);
  const other = kahya.taskService.dispatch({ workspace: "workspace-2", prompt: "private task" });
  const { run } = connect(kahya, { workspace_id: "workspace-1" });
  const outcome = await run(`
    const attempt = async (call) => call().then(() => "allowed", (error) => error.message);
    return {
      seen: (await kahya.listWorkspaces()).map((w) => w.id),
      start: await attempt(() => kahya.dispatch({ workspace: "workspace-2", prompt: "x" })),
      read: await attempt(() => kahya.getTask({ task_id: ${other.id} })),
      stop: await attempt(() => kahya.cancelTask({ task_id: ${other.id} })),
      running: (await kahya.runningTasks()).length,
    };`);
  assert.deepEqual(outcome.result.seen, ["workspace-1"]);
  assert.match(outcome.result.start, /no access/);
  assert.match(outcome.result.read, /not found/);
  assert.match(outcome.result.stop, /not found/);
  assert.equal(outcome.result.running, 0);
  assert.equal(kahya.tasks.list().length, 1);
});

test("wrong input and long output are answered in a way a model can act on", async (t) => {
  const kahya = await startServer(t);
  const { run, request } = connect(kahya);
  const wrong = await run("return kahya.dispatch({ workspace: 5 })");
  assert.equal(wrong.ok, false);
  assert.match(wrong.error, /dispatch/);
  const long = await run("return 'x'.repeat(100000)");
  assert.equal(long.truncated, true);
  assert.ok(JSON.stringify(long).length < 30_000);
  const empty = await request("/script", { method: "POST", body: JSON.stringify({ code: " " }) });
  assert.equal(empty.status, 400);
  assert.match((await run("return 1", 9999)).error, /time limit/);
});

test("the skill for the CLI holds no token, and disconnecting takes it away with the access", async (t) => {
  const kahya = await startServer(t);
  const { id, folder, file, token, request } = connect(kahya);
  const skill = path.join(kahya.home, ".claude/skills/kahya/SKILL.md");
  const text = fs.readFileSync(skill, "utf8");
  assert.match(text, /^---\nname: kahya\n/);
  assert.ok(text.includes(`allowed-tools: Bash(${path.join(folder, "kahya")} *)`));
  assert.ok(!text.includes(token));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(!JSON.stringify(kahya.db.all("SELECT * FROM clients")).includes(token));

  const second = kahya.clients.create({ engine: "claude", name: "Other", mode: "script", workspace_id: "workspace-1" });
  const secondSkill = path.join(kahya.home, `.claude/skills/kahya-${second.id}/SKILL.md`);
  assert.match(fs.readFileSync(secondSkill, "utf8"), /only the workspace "Workspace 1"/);

  kahya.clients.revoke(id);
  assert.ok(!fs.existsSync(skill) && !fs.existsSync(file) && fs.existsSync(secondSkill));
  assert.equal((await request("/script/api")).status, 401);
  assert.equal((await fetch(`http://127.0.0.1:${kahya.config.port}/script/api`)).status, 401);
});

test("the command line runs a script through the connection it is started with", async (t) => {
  const kahya = await startServer(t);
  const { file } = connect(kahya);
  const printed = [];
  const options = { env: { KAHYA_CONNECTION: file }, out: (text) => printed.push(text) };
  const script = path.join(kahya.home, "script.js");
  fs.writeFileSync(script, "async () => (await kahya.listWorkspaces()).length");
  assert.equal(await main(["run", script], options), 0);
  assert.equal(JSON.parse(printed[0]).result, 2);
  fs.writeFileSync(script, "throw new Error('stop')");
  assert.equal(await main(["run", "--seconds", "5", script], options), 1);
  assert.match(JSON.parse(printed[1]).error, /stop/);
  assert.equal(await main(["api"], options), 0);
  assert.match(printed[2], /declare const kahya/);
});
