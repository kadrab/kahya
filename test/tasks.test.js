import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ClientCaller, CoordinatorTurn } from "../src/services/callers.js";
import { createKahya, eventually, finished, REPORT } from "./support/kahya.js";

const appendLine = async ({ folder }) => {
  fs.appendFileSync(path.join(folder, "a.txt"), "agent\n");
  return `Done.\n${REPORT}`;
};

const approve = async (kahya, id) => kahya.taskService.apply(id, (await kahya.taskService.diff(id)).tree);

test("a task cannot go to another workspace's account or project", async () => {
  const { taskService, db } = await createKahya();
  const send = (extra) => () => taskService.dispatch({ workspace: "workspace-1", prompt: "x", ...extra });
  assert.throws(send({ account: "workspace-2-agent" }), /does not belong/);
  assert.throws(send({ project: "web" }), /There is no project/);
  assert.throws(send({ workspace: "coordinator" }), /Workspace not found/);
  const insert = `INSERT INTO tasks(workspace_id,account_id,title,source,status,created_at,updated_at)
                  VALUES('workspace-1','workspace-2-agent','x','user','queued',1,1)`;
  assert.throws(() => db.run(insert), /FOREIGN KEY/);
});

test("an overlapping folder cannot be added to a second workspace", async () => {
  const { registry, folders } = await createKahya();
  assert.throws(() => registry.addProject({ workspace_id: "workspace-2", path: folders.api }), /overlaps/);
});

test("a task runs in a copy, applies on approval and continues in the same session", async () => {
  const kahya = await createKahya({ script: appendLine });
  const file = path.join(kahya.folders.api, "a.txt");
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "fix it" });
  const task = await finished(kahya, id);
  assert.deepEqual([task.status, task.changed, task.source], ["done", 1, "user"]);
  assert.equal(kahya.tasks.open().length, 1);
  assert.equal(fs.readFileSync(file, "utf8"), "one\n");
  assert.match(kahya.tasks.lastTurn(id).report, /^Status: completed/);

  await approve(kahya, id);
  assert.equal(fs.readFileSync(file, "utf8"), "one\nagent\n");
  assert.equal(kahya.tasks.open().length, 0);
  await assert.rejects(approve(kahya, id), /already/);

  kahya.taskService.continue(id, "continue");
  await finished(kahya, id);
  assert.equal(kahya.runtime.calls.at(-1).session, "session-workspace-1-agent");
  assert.equal(kahya.tasks.open().length, 1);
  await approve(kahya, id);
  assert.equal(fs.readFileSync(file, "utf8"), "one\nagent\nagent\n");
});

test("cancelling a queued follow-up does not ask to approve applied changes again", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const script = (call) => (call.prompt.includes("block") ? gate.then(() => "ok") : appendLine(call));
  const kahya = await createKahya({ script });
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "fix it" });
  await finished(kahya, id);
  await approve(kahya, id);
  const blocker = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "block" });
  kahya.taskService.continue(id, "continue");
  await kahya.runner.cancel(id);
  assert.equal(
    kahya.tasks.open().some((task) => task.id === id),
    false,
  );
  release();
  await finished(kahya, blocker.id);
});

test("dismissed changes leave the approval list but are kept", async () => {
  const kahya = await createKahya({ script: appendLine });
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "fix it" });
  await finished(kahya, id);
  kahya.taskService.dismiss(id);
  assert.equal(kahya.tasks.open().length, 0);
  assert.equal((await kahya.taskService.diff(id)).files.length, 1);
});

test("an account runs one task at a time; a queued one can be cancelled", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const kahya = await createKahya({ script: () => gate.then(() => "ok") });
  const send = (prompt) => kahya.taskService.dispatch({ workspace: "workspace-1", prompt }).id;
  const [first, second] = [send("one"), send("two")];
  await eventually(() => kahya.runtime.calls.length === 1);
  assert.equal(kahya.taskService.get(second).status, "queued");
  assert.throws(() => kahya.taskService.continue(first, "x"), /still running/);
  await kahya.runner.cancel(second);
  release();
  assert.equal((await finished(kahya, first)).status, "done");
  assert.equal(kahya.taskService.get(second).status, "cancelled");
  assert.equal(kahya.runtime.calls.length, 1);
});

test("a CLI error fails the task without blocking the next one", async () => {
  let failing = true;
  const kahya = await createKahya({
    script: async () => {
      if (failing) throw new Error("boom");
      return "ok";
    },
  });
  const first = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "x" }).id;
  assert.equal((await finished(kahya, first)).status, "failed");
  assert.equal(kahya.tasks.lastTurn(first).error, "boom");
  failing = false;
  const second = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "y" }).id;
  assert.equal((await finished(kahya, second)).status, "done");
});

test("interrupted work is marked failed on restart", async () => {
  const kahya = await createKahya();
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "x" });
  await finished(kahya, id);
  kahya.db.run("UPDATE tasks SET status='running'");
  kahya.db.run("UPDATE turns SET status='running'");
  kahya.tasks.failInterrupted("Kahya was restarted");
  assert.equal(kahya.taskService.get(id).status, "failed");
});

test("a DeepSeek account needs a model before it accepts tasks", async () => {
  const { registry, taskService } = await createKahya();
  const { id } = registry.addAccount({ workspace_id: "workspace-1", engine: "deepseek" });
  assert.throws(() => taskService.dispatch({ workspace: "workspace-1", account: id, prompt: "x" }), /Choose a model/);
});

test("caller permissions", () => {
  const limited = new ClientCaller({ id: "c", workspace_id: "workspace-1" });
  assert.throws(() => limited.authorizeStart("workspace-2"), /no access/);
  assert.doesNotThrow(() => limited.authorizeStart("workspace-1"));
  const turn = new CoordinatorTurn({ onlyWorkspace: "workspace-1" });
  assert.throws(() => turn.authorizeStart("workspace-2"), /cannot start work/);
  for (let i = 0; i < 8; i++) turn.recordStart();
  assert.throws(() => turn.authorizeStart("workspace-1"), /at most/);
});

test("the built-in coordinator gets the report; nothing leaks when sharing is off", async () => {
  const kahya = await createKahya({
    script: async ({ command, prompt }) => (command === "coordinate" ? `reply: ${prompt}` : `Done.\n${REPORT}`),
  });
  kahya.registry.addAccount({ workspace_id: "coordinator", engine: "fake", name: "Main" });
  const dispatch = (workspace) => kahya.taskService.dispatch({ workspace, prompt: "x" }, new CoordinatorTurn());
  dispatch("workspace-1");
  const open = await eventually(() => kahya.chat.recent()[0]);
  assert.match(open.text, /Changes: fixed/);
  kahya.registry.updateWorkspace("workspace-2", { share_reports: false });
  dispatch("workspace-2");
  const closed = await eventually(() => kahya.chat.recent()[1]);
  assert.doesNotMatch(closed.text, /Changes:/);
  assert.match(closed.text, /sharing is off/);
});

test("changes awaiting approval stay listed when a follow-up is stopped", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const script = (call) => (call.prompt.includes("again") ? gate.then(() => "ok") : appendLine(call));
  const kahya = await createKahya({ script });
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "fix it" });
  await finished(kahya, id);
  kahya.taskService.continue(id, "again");
  await eventually(() => kahya.runtime.calls.length === 2);
  await kahya.runner.cancel(id);
  release();
  assert.equal((await finished(kahya, id)).status, "cancelled");
  assert.deepEqual(
    kahya.tasks.open().map((task) => task.id),
    [id],
  );
});

test("a task whose changes cannot be read does not look finished", async () => {
  const kahya = await createKahya({
    script: async () => {
      fs.rmSync(kahya.config.dirs.git, { recursive: true });
      fs.mkdirSync(path.join(kahya.config.dirs.git, "task-1"), { recursive: true });
      fs.writeFileSync(path.join(kahya.config.dirs.git, "task-1", "kahya-base"), "broken");
      return "ok";
    },
  });
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "x" });
  assert.equal((await finished(kahya, id)).status, "failed");
  assert.match(kahya.tasks.lastTurn(id).error, /Could not read the changes/);
});

test("a follow-up without a session repeats the earlier request; with one it does not", async () => {
  const kahya = await createKahya();
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "add a refund" });
  await finished(kahya, id);
  const followUp = async (prompt) => {
    kahya.taskService.continue(id, prompt);
    await finished(kahya, id);
    return kahya.runtime.calls.at(-1).prompt;
  };
  assert.doesNotMatch(await followUp("and test it"), /add a refund/);
  kahya.tasks.setSession(id, null);
  assert.match(await followUp("document it"), /add a refund[\s\S]*and test it[\s\S]*New request:\ndocument it/);
});

test("a request that starts with a hyphen does not look like an option", async () => {
  const kahya = await createKahya();
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "- fix the login" });
  await finished(kahya, id);
  assert.match(kahya.runtime.calls[0].prompt, /^\n- fix the login/);
  assert.equal(kahya.taskService.get(id).title, "- fix the login");
});

test("stopping the server stops running work and leaves queued work for the next start", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const kahya = await createKahya({ script: () => gate.then(() => Promise.reject(new Error("killed"))) });
  const [running, queued] = ["one", "two"].map(
    (prompt) => kahya.taskService.dispatch({ workspace: "workspace-1", prompt }).id,
  );
  await eventually(() => kahya.runtime.calls.length === 1);
  const stopped = kahya.stop();
  await eventually(() => kahya.runtime.killed.length === 1);
  release();
  await stopped;
  assert.equal(kahya.taskService.get(running).status, "failed");
  assert.match(kahya.tasks.lastTurn(running).error, /Kahya was stopped/);
  assert.equal(kahya.taskService.get(queued).status, "queued");
});

test("a long run shows its latest steps", async () => {
  const kahya = await createKahya();
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "x" });
  await finished(kahya, id);
  const turn = kahya.tasks.lastTurn(id);
  const before = kahya.tasks.eventCount(turn.id);
  for (const text of ["a", "b", "c"]) kahya.tasks.addEvent(turn.id, { kind: "log", text });
  assert.deepEqual(
    kahya.tasks.events(turn.id, 2).map((event) => event.text),
    ["b", "c"],
  );
  assert.equal(kahya.tasks.eventCount(turn.id), before + 3);
});
