import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ClientCaller } from "../src/services/callers.js";
import { createKahya, finished, REPORT, sh } from "./support/kahya.js";

/** Workspace 1 with a change waiting for approval. The first account writes, any other only reads. */
async function withPendingChange({ onReview = () => {}, secondAccount = true } = {}) {
  const kahya = await createKahya({
    script: async ({ account, folder }) => {
      if (account.id !== "workspace-1-agent") onReview(folder);
      else {
        fs.writeFileSync(path.join(folder, "a.txt"), "agent\n");
        fs.writeFileSync(path.join(folder, "new.txt"), "new\n");
      }
      return REPORT;
    },
  });
  if (secondAccount) kahya.registry.addAccount({ workspace_id: "workspace-1", engine: "fake", name: "Second" });
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "fix it" });
  await finished(kahya, id);
  return { kahya, id, file: path.join(kahya.folders.api, "a.txt") };
}

test("a second account reviews the waiting changes in its own copy", async () => {
  let seen;
  const onReview = (folder) => {
    seen = sh(folder, "diff", "HEAD");
    fs.writeFileSync(path.join(folder, "a.txt"), "reviewer\n");
  };
  const { kahya, id, file } = await withPendingChange({ onReview });
  const review = await finished(kahya, kahya.taskService.review(id).id);
  assert.deepEqual([review.account_id, review.reviews_task_id, review.changed], ["workspace-1-second", id, 0]);
  assert.match(seen, /-one\n\+agent/);
  assert.match(seen, /\+new/);
  assert.deepEqual(review.skills, ["code-review"]);
  assert.equal(fs.readFileSync(file, "utf8"), "one\n");
  await assert.rejects(kahya.taskService.apply(review.id, "x"), /no changes to apply/);
  const { patch } = await kahya.taskService.diff(id);
  assert.doesNotMatch(patch.toString(), /reviewer/);
});

test("a review stays in the workspace and needs a different account", async () => {
  const { kahya, id } = await withPendingChange();
  const review = (account, caller) => () => kahya.taskService.review(id, { account }, caller);
  assert.throws(review("workspace-2-agent"), /does not belong/);
  assert.throws(review("workspace-1-agent"), /other than the one/);
  assert.throws(review(undefined, new ClientCaller({ id: "x", workspace_id: "workspace-2" })), /not found/);
  const single = await withPendingChange({ secondAccount: false });
  assert.throws(() => single.kahya.taskService.review(single.id), /no second account/);
});

test("applied changes can be undone and applied again", async () => {
  const { kahya, id, file } = await withPendingChange();
  const { tree } = await kahya.taskService.diff(id);
  await assert.rejects(kahya.taskService.undo(id), /not applied/);
  await kahya.taskService.apply(id, tree);
  await kahya.taskService.undo(id);
  assert.equal(fs.readFileSync(file, "utf8"), "one\n");
  assert.ok(!fs.existsSync(path.join(kahya.folders.api, "new.txt")));
  assert.equal(kahya.tasks.open().length, 1);
  await kahya.taskService.apply(id, tree);
  assert.equal(fs.readFileSync(file, "utf8"), "agent\n");
});

test("undo touches nothing when the same lines were edited since", async () => {
  const { kahya, id, file } = await withPendingChange();
  await kahya.taskService.apply(id, (await kahya.taskService.diff(id)).tree);
  fs.writeFileSync(file, "mine\n");
  await assert.rejects(kahya.taskService.undo(id), /No file was touched/);
  assert.equal(fs.readFileSync(file, "utf8"), "mine\n");
  assert.ok(fs.existsSync(path.join(kahya.folders.api, "new.txt")));
  assert.ok(kahya.taskService.get(id).applied_at);
});
