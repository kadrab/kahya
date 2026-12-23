import assert from "node:assert/strict";
import test from "node:test";
import { currentRows, nextReset } from "../src/services/usage-limits.js";
import { createKahya, eventually, finished } from "./support/kahya.js";

const ACCOUNT = "workspace-1-agent";
const send = (kahya, prompt) => kahya.taskService.dispatch({ workspace: "workspace-1", prompt }).id;

/** An account whose first `failures` runs hit the usage limit. */
async function limitedKahya(failures) {
  let left = failures;
  return createKahya({
    script: async () => (left-- > 0 ? { error: "usage limit reached" } : "ok"),
  });
}

test("a limit pauses the account, so queued tasks wait instead of failing", async () => {
  const kahya = await limitedKahya(1);
  const [first, second] = [send(kahya, "one"), send(kahya, "two")];
  assert.equal((await finished(kahya, first)).status, "limit");
  assert.ok(kahya.registry.account(ACCOUNT).paused_until > Date.now());
  assert.equal(kahya.taskService.get(second).status, "queued");
  assert.equal(kahya.runtime.calls.length, 1);

  kahya.limits.resume(ACCOUNT);
  assert.equal((await finished(kahya, second)).status, "done");
  assert.equal(kahya.taskService.get(first).status, "limit", "without the option, the user continues it");
});

test("with the option, the interrupted task goes on, on the same account", async () => {
  const kahya = await limitedKahya(2);
  kahya.registry.updateAccount(ACCOUNT, { auto_resume: true });
  const id = send(kahya, "add a refund");
  for (const runs of [1, 2]) {
    await eventually(() => kahya.tasks.turns(id).length === runs + 1 && !kahya.runner.isBusy(ACCOUNT));
    assert.equal(kahya.taskService.get(id).status, "queued");
    kahya.limits.resume(ACCOUNT);
  }
  const task = await finished(kahya, id);
  assert.deepEqual([task.status, task.account_id], ["done", ACCOUNT]);
  const { prompt } = kahya.tasks.lastTurn(id);
  assert.equal(prompt.match(/A usage limit interrupted/g).length, 1, "the original request, not a nested one");
  assert.match(prompt, /add a refund$/);
});

test("a task that keeps hitting the limit is given back to the user", async () => {
  const kahya = await limitedKahya(100);
  kahya.registry.updateAccount(ACCOUNT, { auto_resume: true });
  const id = send(kahya, "x");
  await eventually(() => {
    if (!kahya.runner.isBusy(ACCOUNT) && kahya.taskService.get(id).status === "queued") kahya.limits.resume(ACCOUNT);
    return kahya.taskService.get(id).status === "limit" && !kahya.runner.isBusy(ACCOUNT);
  });
  assert.equal(kahya.tasks.turns(id).length, 6);
});

test("the pause ends at the earliest reset of a used-up limit", () => {
  const rows = [
    { percent: 100, resets: 5000 },
    { percent: 100, resets: 3000 },
    { percent: 40, resets: 2000 },
    { percent: 100, resets: 500 },
  ];
  assert.equal(nextReset(rows, 1000), 3000);
  assert.equal(nextReset([{ percent: 100 }], 1000), null);
});

test("a percentage from before the reset is not shown as current", () => {
  const rows = [{ percent: 100, resets: 500 }, { percent: 40, resets: 2000 }, { percent: 10 }];
  assert.deepEqual(
    currentRows(rows, 1000).map((row) => row.percent),
    [40, 10],
  );
});
