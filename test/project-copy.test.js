import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ProjectCopy } from "../src/runtime/project-copy.js";
import { foldersOverlap, listFolders, resolveProjectFolder } from "../src/runtime/project-folder.js";
import { createRepo, sh, tempDir } from "./support/kahya.js";

async function copyOf(project, options) {
  const root = tempDir();
  const work = path.join(root, "work");
  const gitDir = path.join(root, "git");
  const copy = new ProjectCopy({ work, gitDir, project, ...options });
  await copy.prepare();
  const files = async () => (await copy.diff()).files.map(({ file }) => file).sort();
  const apply = async () => copy.apply((await copy.diff()).tree);
  return { copy, work, gitDir, files, apply, read: (file) => fs.readFileSync(path.join(work, file), "utf8") };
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
  const { apply, work } = await copyOf(project);
  fs.appendFileSync(path.join(work, "a.txt"), "three\n");
  fs.rmSync(path.join(work, "new.txt"));
  sh(work, "add", "-A");
  sh(work, "commit", "-qm", "agent");
  assert.equal((await apply()).length, 2);
  assert.equal(fs.readFileSync(path.join(project, "a.txt"), "utf8"), "one\nthree\n");
  assert.ok(!fs.existsSync(path.join(project, "new.txt")));
  await assert.rejects(apply(), /No file was touched/);
});

test("after applying, the next round holds only new changes", async () => {
  const project = createRepo();
  const { copy, apply, work } = await copyOf(project);
  fs.appendFileSync(path.join(work, "a.txt"), "two\n");
  await apply();
  assert.equal((await copy.diff()).files.length, 1, "applied changes stay visible until the next round");
  copy.startNextRound();
  assert.equal((await copy.diff()).files.length, 0);
  fs.appendFileSync(path.join(work, "a.txt"), "three\n");
  await apply();
  assert.equal(fs.readFileSync(path.join(project, "a.txt"), "utf8"), "one\ntwo\nthree\n");
});

test("changes that were not applied carry over to the next round", async () => {
  const project = createRepo();
  const { copy, apply, work } = await copyOf(project);
  write(work, "first.txt", "1\n");
  copy.startNextRound();
  write(work, "second.txt", "2\n");
  assert.equal((await apply()).length, 2);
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
  const { apply, work } = await copyOf(project);
  assert.ok(!fs.existsSync(path.join(work, ".env")));
  write(work, "x.md", "2\n");
  await apply();
  assert.equal(fs.readFileSync(path.join(project, "x.md"), "utf8"), "2\n");
  assert.ok(!fs.existsSync(path.join(project, ".git")));
});

test("a tracked file that also matches .gitignore is compared, even when it is deleted and written again", async () => {
  const project = createRepo();
  write(project, ".gitignore", ".env*\n");
  write(project, ".env.example", "A=1\n");
  sh(project, "add", "-f", ".gitignore", ".env.example");
  sh(project, "commit", "-qm", "example");
  const { copy, work, files, apply } = await copyOf(project);
  fs.rmSync(path.join(work, ".env.example"));
  await copy.diff();
  write(work, ".env.example", "A=2\n");
  write(work, ".env.local", "secret\n");
  assert.deepEqual(await files(), [".env.example"]);
  await apply();
  assert.equal(fs.readFileSync(path.join(project, ".env.example"), "utf8"), "A=2\n");
});

test("only the reviewed changes are applied", async () => {
  const project = createRepo();
  const { copy, work } = await copyOf(project);
  write(work, "a.txt", "reviewed\n");
  const { tree } = await copy.diff();
  write(work, "a.txt", "changed later\n");
  await assert.rejects(copy.apply(tree), /Review them again/);
  await assert.rejects(copy.apply(undefined), /Review them again/);
  assert.equal(fs.readFileSync(path.join(project, "a.txt"), "utf8"), "one\n");
  await copy.apply((await copy.diff()).tree);
  assert.equal(fs.readFileSync(path.join(project, "a.txt"), "utf8"), "changed later\n");
});

test("a copy that was cut off halfway is made again; a finished one is kept", async () => {
  const project = createRepo();
  const { copy, work, gitDir, files } = await copyOf(project);
  write(work, "a.txt", "work\n");
  await copy.prepare();
  assert.deepEqual(await files(), ["a.txt"]);
  fs.rmSync(path.join(gitDir, "kahya-base"));
  write(work, "leftover", "x");
  await copy.prepare();
  assert.ok(!fs.existsSync(path.join(work, "leftover")));
  assert.deepEqual(await files(), []);
});

test("a subfolder of a repository follows the ignore rules above it", async () => {
  const root = createRepo();
  write(root, ".gitignore", "node_modules\n.env.local\n/app/build\n");
  const project = path.join(root, "app");
  fs.mkdirSync(path.join(project, "build"), { recursive: true });
  for (const file of ["index.js", ".env.local", ".env", "build/out.js"]) write(project, file, "1\n");
  sh(root, "add", "app/index.js");
  sh(root, "commit", "-qm", "app");
  write(project, "draft.js", "1\n");
  const { work, files, apply } = await copyOf(project);
  assert.deepEqual(fs.readdirSync(work).sort(), [".git", "draft.js", "index.js"]);
  for (const folder of ["node_modules/x", "build", "lib/node_modules"])
    fs.mkdirSync(path.join(work, folder), { recursive: true });
  for (const file of ["node_modules/x/i.js", "build/out.js", "lib/node_modules/y.js", "lib/new.js"])
    write(work, file, "2\n");
  write(work, "index.js", "2\n");
  assert.deepEqual(await files(), ["index.js", "lib/new.js"]);
  await apply();
  assert.equal(fs.readFileSync(path.join(project, "lib/new.js"), "utf8"), "2\n");
});

test("a project folder that its surrounding repository ignores is still copied", async () => {
  const root = createRepo();
  write(root, ".gitignore", "*\n");
  const project = path.join(root, "app");
  fs.mkdirSync(project);
  write(project, "x.js", "1\n");
  const { work, files } = await copyOf(project);
  assert.ok(fs.existsSync(path.join(work, "x.js")));
  write(work, "y.js", "1\n");
  assert.deepEqual(await files(), ["y.js"]);
});

test("files in a repository the agent created are not lost", async () => {
  const project = createRepo();
  const { work, files, apply } = await copyOf(project);
  for (const [folder, commit] of [
    ["empty", false],
    ["site", true],
  ]) {
    const nested = path.join(work, folder);
    fs.mkdirSync(path.join(nested, "dist"), { recursive: true });
    sh(nested, "init", "-q");
    write(nested, ".gitignore", "dist\n");
    write(nested, "a.txt", "page\n");
    write(nested, "dist/out", "x");
    if (commit) {
      sh(nested, "add", "-A");
      sh(nested, "-c", "user.name=a", "-c", "user.email=a@example.com", "commit", "-qm", "x");
    }
  }
  assert.deepEqual(await files(), ["empty/.gitignore", "empty/a.txt", "site/.gitignore", "site/a.txt"]);
  await apply();
  assert.equal(fs.readFileSync(path.join(project, "site/a.txt"), "utf8"), "page\n");
});

test("changes can be read several times at once", async () => {
  const { copy, work } = await copyOf(createRepo());
  write(work, "a.txt", "two\n");
  const trees = await Promise.all(Array.from({ length: 6 }, () => copy.diff().then(({ tree }) => tree)));
  assert.equal(new Set(trees).size, 1);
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

test("choosing a folder only shows what could be added", () => {
  const root = tempDir();
  for (const folder of [".ssh", "Library", "code/shop/Library", "code/.git", "Apps"])
    fs.mkdirSync(path.join(root, folder), { recursive: true });
  fs.writeFileSync(path.join(root, "notes.txt"), "");
  fs.symlinkSync("/etc", path.join(root, "elsewhere"));
  const home = fs.realpathSync(root);
  assert.deepEqual(listFolders("", root), { path: home, parent: null, folders: ["Apps", "code"] });
  assert.deepEqual(listFolders("~", root).folders, ["Apps", "code"]);
  assert.deepEqual(listFolders("~/code", root), { path: path.join(home, "code"), parent: home, folders: ["shop"] });
  assert.deepEqual(listFolders(`${home}/code/shop/`, root).folders, ["Library"], "only a system folder in the home");
  for (const input of ["/etc", "~/.ssh", "~/Library", "~/elsewhere", "~/code/../..", "~/missing", "~/notes.txt"])
    assert.throws(() => listFolders(input, root), undefined, input);
});

test("without the history, old commits stay out of the copy and changes still apply", async () => {
  const project = createRepo();
  write(project, "key.txt", "old secret\n");
  sh(project, "add", "-A");
  sh(project, "commit", "-qm", "add key");
  sh(project, "rm", "-q", "key.txt");
  sh(project, "commit", "-qm", "remove key");
  write(project, "a.txt", "one\nuncommitted\n");
  write(project, "secret", "ignored");

  const full = await copyOf(project);
  assert.match(sh(full.work, "log", "--all", "-p"), /old secret/);
  const { work, read, files, apply } = await copyOf(project, { withHistory: false });
  assert.doesNotMatch(sh(work, "log", "--all", "-p"), /old secret/);
  assert.equal(sh(work, "rev-list", "--all", "--count").trim(), "1");
  assert.equal(read("a.txt"), "one\nuncommitted\n");
  assert.ok(!fs.existsSync(path.join(work, "secret")));
  assert.deepEqual(await files(), []);
  fs.appendFileSync(path.join(work, "a.txt"), "agent\n");
  await apply();
  assert.equal(fs.readFileSync(path.join(project, "a.txt"), "utf8"), "one\nuncommitted\nagent\n");
});
