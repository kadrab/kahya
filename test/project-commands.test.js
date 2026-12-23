import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { reportVerdict } from "../src/services/prompts.js";
import { createKahya, finished, REPORT } from "./support/kahya.js";

const write = (folder, name, text) => fs.writeFileSync(path.join(folder, name), text);

async function runTask(kahya, commands) {
  const [project] = kahya.registry.projects("workspace-1");
  kahya.registry.updateProject(project.id, commands);
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "fix it" });
  return finished(kahya, id);
}

test("the setup command runs once, before the agent, and is not part of the changes", async () => {
  const commands = [];
  const kahya = await createKahya({
    shell: async ({ command, folder }) => {
      commands.push(command);
      write(folder, "installed.txt", "x");
      return { code: 0, out: "" };
    },
    script: async ({ folder }) => {
      assert.ok(fs.existsSync(path.join(folder, "installed.txt")));
      write(folder, "a.txt", "agent\n");
      return REPORT;
    },
  });
  const task = await runTask(kahya, { setup_command: "npm ci" });
  assert.equal(task.status, "done");
  const { files } = await kahya.taskService.diff(task.id);
  assert.deepEqual(
    files.map(({ file }) => file),
    ["a.txt"],
  );
  kahya.taskService.continue(task.id, "more");
  await finished(kahya, task.id);
  assert.deepEqual(commands, ["npm ci"]);
});

test("a failed setup stops the task before the agent and is repeated by a follow-up", async () => {
  let code = 1;
  const shell = async ({ folder }) => {
    write(folder, "half-installed.txt", "x");
    return { code, out: "no such package" };
  };
  const kahya = await createKahya({ shell });
  const task = await runTask(kahya, { setup_command: "npm ci" });
  assert.deepEqual([task.status, task.changed, kahya.runtime.calls.length], ["failed", 0, 0]);
  assert.match(kahya.tasks.lastTurn(task.id).error, /npm ci\nno such package/);
  code = 0;
  kahya.taskService.continue(task.id, "again");
  assert.equal((await finished(kahya, task.id)).status, "done");
});

test("the check result is Kahya's own, whatever the report says", async () => {
  const change = async ({ folder }) => {
    write(folder, "a.txt", "agent\n");
    return "<REPORT>\nStatus: completed\nTests: passed\n</REPORT>";
  };
  const kahya = await createKahya({ script: change, shell: async () => ({ code: 1, out: "1 test failed" }) });
  const task = await runTask(kahya, { check_command: "npm test" });
  const turn = kahya.tasks.lastTurn(task.id);
  assert.deepEqual([task.status, task.verdict], ["done", "check_failed"]);
  assert.deepEqual([turn.check_status, turn.check_output], ["failed", "1 test failed"]);
});

test("nothing is checked when no file changed", async () => {
  const kahya = await createKahya({ shell: async () => assert.fail("must not run") });
  const task = await runTask(kahya, { check_command: "npm test" });
  assert.deepEqual([task.status, kahya.tasks.lastTurn(task.id).check_status], ["done", ""]);
});

test("unfinished work is recognised from the report's status line only", () => {
  assert.equal(reportVerdict("Status: completed\nOpen items: partial support"), "");
  assert.equal(reportVerdict("**Status:** partial"), "partial");
  assert.equal(reportVerdict("Status: not completed\nChanges: none"), "not_completed");
  assert.equal(reportVerdict("Status: completed | partial"), "");
});
