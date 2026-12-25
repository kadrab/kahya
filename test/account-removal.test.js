import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { REPORT, createKahya, eventually, finished } from "./support/kahya.js";

const AGENT = "workspace-1-agent";
const edit = async ({ folder }) => {
  fs.appendFileSync(path.join(folder, "a.txt"), "agent\n");
  return `Done.\n${REPORT}`;
};

test("deleting an account takes its container, login and copies; its tasks stay to be read", async () => {
  const kahya = await createKahya({ script: edit });
  const { registry, taskService, tasks, config, runtime } = kahya;
  const { id } = taskService.dispatch({ workspace: "workspace-1", prompt: "fix it" });
  await finished(kahya, id);
  const work = config.accountWorkDir(registry.account(AGENT));
  const gitDir = path.join(config.dirs.git, `task-${id}`);
  assert.ok(fs.existsSync(path.join(work, `task-${id}`)) && fs.existsSync(gitDir));
  assert.equal(tasks.open().length, 1, "its changes wait for approval");

  await kahya.accountRemoval.remove(AGENT);
  assert.deepEqual([runtime.removed, runtime.closedNetworks], [[AGENT], ["workspace-1"]]);
  assert.ok(!fs.existsSync(work) && !fs.existsSync(gitDir));
  assert.deepEqual(registry.accounts("workspace-1"), []);
  assert.throws(() => registry.account(AGENT), /Account not found/);
  assert.deepEqual(registry.removedAccounts(), [
    { id: AGENT, workspace_id: "workspace-1", name: "Agent", engine: "fake" },
  ]);
  assert.equal(registry.workspace("workspace-1").default_account_id, null);

  const task = taskService.get(id);
  assert.deepEqual([task.status, task.account_id, !!task.closed_at], ["done", AGENT, true]);
  assert.equal(tasks.open().length, 0, "nothing is left to approve");
  assert.match(tasks.lastTurn(id).report, /Status: completed/);
  assert.deepEqual((await taskService.diff(id)).files, []);
  assert.throws(() => taskService.continue(id, "more"), /account of this task was deleted/);
  await assert.rejects(taskService.apply(id, "tree"), /account of this task was deleted/);
  assert.throws(() => taskService.dispatch({ workspace: "workspace-1", prompt: "x" }), /has no accounts/);
  assert.equal(fs.readFileSync(path.join(kahya.folders.api, "a.txt"), "utf8"), "one\n", "the project is untouched");

  await assert.rejects(kahya.accountRemoval.remove(AGENT), /Account not found/);
  const again = registry.addAccount({ workspace_id: "workspace-1", engine: "fake", name: "Agent" });
  assert.equal(again.id, `${AGENT}-2`, "a new account never gets the folder or volume of a deleted one");
});

test("an account without tasks leaves no trace, and one that is working is not deleted", async () => {
  let release;
  const waiting = new Promise((resolve) => (release = resolve));
  const kahya = await createKahya({ script: () => waiting.then(() => `Done.\n${REPORT}`) });
  const { registry, runtime } = kahya;
  const second = registry.addAccount({ workspace_id: "workspace-1", engine: "fake", name: "Second" });
  registry.updateWorkspace("workspace-1", { default_account_id: second.id });

  await kahya.accountRemoval.remove(second.id);
  assert.equal(registry.accountRecord(second.id), undefined);
  assert.deepEqual(registry.removedAccounts(), []);
  assert.equal(registry.workspace("workspace-1").default_account_id, AGENT, "the default moves on");

  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "long work" });
  await eventually(() => kahya.tasks.find(id).status === "running");
  await assert.rejects(kahya.accountRemoval.remove(AGENT), /running or queued on this account/);
  assert.deepEqual([runtime.removed, runtime.closedNetworks], [[second.id], []], "the proxy stays for the other");
  assert.ok(registry.account(AGENT));
  release();
  await finished(kahya, id);
});

test("deleting the coordinator account forgets the sessions that were in its container", async () => {
  const { registry, db, accountRemoval } = await createKahya();
  const { id } = registry.addAccount({ workspace_id: "coordinator", engine: "fake", name: "Main" });
  const keys = () => db.all("SELECT key FROM settings WHERE key LIKE 'coord-session:%'").map((row) => row.key);
  for (const key of [`coord-session:${id}`, `coord-session:${id}:telegram:room`, "coord-session:another"])
    db.run("INSERT INTO settings VALUES(?, 'session')", key);
  await accountRemoval.remove(id);
  assert.deepEqual(keys(), ["coord-session:another"]);
  assert.equal(registry.coordinatorAccount(), undefined);
});

test("the agent image is built from the page, and a failed build says why", async () => {
  const { agentImage, runtime } = await createKahya();
  const stateWhenSettled = async () => {
    for (;;) {
      const status = await agentImage.status();
      if (status.state !== "building") return status;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  assert.deepEqual(await agentImage.status(), { state: "present" });
  runtime.image = "missing";
  assert.deepEqual(await agentImage.status(), { state: "missing" });
  agentImage.build();
  assert.deepEqual(await agentImage.status(), { state: "building", log: ["Step 1/2 : FROM node"] });
  assert.throws(() => agentImage.build(), /already being built/);
  assert.deepEqual(await stateWhenSettled(), { state: "present" });

  runtime.image = "missing";
  runtime.imageFails = true;
  agentImage.build();
  assert.deepEqual(await stateWhenSettled(), {
    ...{ state: "failed", error: "no space left" },
    log: ["Step 1/2 : FROM node"],
  });
});
