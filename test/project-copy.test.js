import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ProjectCopy } from "../src/runtime/project-copy.js";
import { foldersOverlap, resolveProjectFolder } from "../src/runtime/project-folder.js";
import { createRepo, sh, tempDir } from "./support/kahya.js";

async function copyOf(project) {
  const root = tempDir();
  const work = path.join(root, "work");
  const copy = new ProjectCopy(work, path.join(root, "git"));
  await copy.createFrom(project);
  return { copy, work, read: (file) => fs.readFileSync(path.join(work, file), "utf8") };
}
const write = (folder, file, text) => fs.writeFileSync(path.join(folder, file), text);

test("the copy carries uncommitted changes and leaves the original alone", async () => {
  const project = createRepo();
  write(project, "a.txt", "one\ntwo\n");
  write(project, "new.txt", "n\n");
  write(project, "secret", "s");
  const before = sh(project, "status", "--porcelain");
  const { copy, work, read } = await copyOf(project);
  assert.equal(sh(project, "status", "--porcelain"), before);
  assert.equal(read("a.txt"), "one\ntwo\n");
  assert.ok(fs.existsSync(path.join(work, "new.txt")));
  assert.ok(!fs.existsSync(path.join(work, "secret")));
  assert.equal(sh(work, "config", "user.name").trim(), "Company");
  assert.equal(sh(work, "remote").trim(), "");
  assert.equal((await copy.diff()).files.length, 0);
});

test("changes are found even if the agent commits, and apply once", async () => {
  const project = createRepo();
  write(project, "new.txt", "n\n");
  const { copy, work } = await copyOf(project);
  fs.appendFileSync(path.join(work, "a.txt"), "three\n");
  fs.rmSync(path.join(work, "new.txt"));
  sh(work, "add", "-A");
  sh(work, "commit", "-qm", "agent");
  assert.equal((await copy.applyTo(project)).length, 2);
  assert.equal(fs.readFileSync(path.join(project, "a.txt"), "utf8"), "one\nthree\n");
  assert.ok(!fs.existsSync(path.join(project, "new.txt")));
  await assert.rejects(copy.applyTo(project), /No file was touched/);
});

test("after applying, the next round holds only new changes", async () => {
  const project = createRepo();
  const { copy, work } = await copyOf(project);
  fs.appendFileSync(path.join(work, "a.txt"), "two\n");
  await copy.applyTo(project);
  assert.equal((await copy.diff()).files.length, 1, "applied changes stay visible until the next round");
  copy.startNextRound();
  assert.equal((await copy.diff()).files.length, 0);
  fs.appendFileSync(path.join(work, "a.txt"), "three\n");
  await copy.applyTo(project);
  assert.equal(fs.readFileSync(path.join(project, "a.txt"), "utf8"), "one\ntwo\nthree\n");
});

test("changes that were not applied carry over to the next round", async () => {
  const project = createRepo();
  const { copy, work } = await copyOf(project);
  write(work, "first.txt", "1\n");
  copy.startNextRound();
  write(work, "second.txt", "2\n");
  assert.equal((await copy.applyTo(project)).length, 2);
});

test("the agent's git settings do not run on the host", async () => {
  const { copy, work } = await copyOf(createRepo());
  const mark = path.join(tempDir(), "executed");
  sh(work, "config", "core.fsmonitor", `touch ${mark}`);
  sh(work, "config", "diff.external", `touch ${mark}`);
  sh(work, "config", "filter.x.clean", `sh -c 'touch ${mark}; cat'`);
  write(work, ".gitattributes", "* filter=x\n");
  write(work, "b", "b");
  fs.rmSync(mark, { force: true });
  assert.equal((await copy.diff()).files.length, 2);
  assert.ok(!fs.existsSync(mark));
});

test("a folder without git works too, and .env is not copied", async () => {
  const project = tempDir();
  write(project, "x.md", "1\n");
  write(project, ".env", "S=1");
  const { copy, work } = await copyOf(project);
  assert.ok(!fs.existsSync(path.join(work, ".env")));
  write(work, "x.md", "2\n");
  await copy.applyTo(project);
  assert.equal(fs.readFileSync(path.join(project, "x.md"), "utf8"), "2\n");
  assert.ok(!fs.existsSync(path.join(project, ".git")));
});

test("folder checks", () => {
  const root = tempDir();
  for (const folder of [".ssh", "Library", "project"]) fs.mkdirSync(path.join(root, folder));
  assert.equal(resolveProjectFolder("~/project", root), path.join(root, "project"));
  for (const input of ["~/.ssh", "~/Library", "~/", "/etc", "relative", "~/missing", ""])
    assert.throws(() => resolveProjectFolder(input, root), undefined, input);
  assert.ok(foldersOverlap("/a/b", "/a/b/c"));
  assert.ok(!foldersOverlap("/a/b", "/a/bc"));
});
