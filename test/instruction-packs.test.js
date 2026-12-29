import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { readZip } from "../src/runtime/zip-archive.js";
import { fieldOf, frontMatter } from "../src/services/front-matter.js";
import { REPORT, createKahya, finished, startServer } from "./support/kahya.js";

/** A zip as other tools write it. `files`: [path, content, unix mode]. */
function zipOf(files) {
  const locals = [];
  const entries = [];
  let at = 0;
  for (const [name, content, mode = 0o100644] of files) {
    const file = Buffer.from(name);
    const packed = zlib.deflateRawSync(Buffer.from(content));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(file.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt16LE(file.length, 28);
    entry.writeUInt32LE((mode << 16) >>> 0, 38);
    entry.writeUInt32LE(at, 42);
    locals.push(local, file, packed);
    entries.push(entry, file);
    at += 30 + file.length + packed.length;
  }
  const directory = Buffer.concat(entries);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, directory, end]);
}

const MAIN = `---
name: layout-guard
description: >
  Audit responsive screens.
  Türkçe: mobilde taşıyor
allowed-tools: Bash
metadata:
  author: Deniz
---

# Layout Guard

Run \`node "$SKILL_DIR/scripts/run.cjs"\`.
`;
const PACK = [
  ["layout-guard/SKILL.md", MAIN],
  ["layout-guard/scripts/run.cjs", "console.log('ok')", 0o100755],
  ["layout-guard/references/testing.md", "how"],
  ["__MACOSX/layout-guard/._SKILL.md", "x"],
];
const shared = { scope: "shared" };
const find = (kahya, kind) => kahya.instructions.list(kind).find(({ name }) => name === "layout-guard");

test("a skill from a zip keeps its files and its front matter, and is chosen and installed for a task", async () => {
  const kahya = await createKahya();
  assert.deepEqual(kahya.instructions.add("skill", zipOf(PACK), shared), { name: "layout-guard" });
  await kahya.instructions.settled();
  const skill = find(kahya, "skill");
  assert.equal(skill.description, "Audit responsive screens. Türkçe: mobilde taşıyor");
  assert.deepEqual(skill.files, ["references/testing.md", "scripts/run.cjs"]);
  assert.match(skill.text, /allowed-tools: Bash/);
  assert.match(skill.text, /author: Deniz/);
  const folder = path.join(kahya.config.dirs.skills, "shared", "layout-guard");
  assert.ok(fs.statSync(path.join(folder, "scripts/run.cjs")).mode & 0o100);

  kahya.instructions.save("skill", { ...shared, name: "layout-guard", summary: "s", description: "d", body: "new" });
  assert.deepEqual(find(kahya, "skill").files, skill.files, "editing the text keeps the files");
  assert.match(find(kahya, "skill").text, /allowed-tools: Bash/);
});

test("the words of a skill from a zip call for it", async () => {
  const kahya = await createKahya();
  kahya.instructions.add("skill", zipOf(PACK), shared);
  const { skills } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "Kart mobilde taşıyor" });
  assert.ok(skills.includes("layout-guard"));
});

test("a guardian from a zip has its scripts at hand while it works", async () => {
  let staged = null;
  const kahya = await createKahya({
    script: async ({ prompt, folder }) => {
      if (!prompt.startsWith("You are the guardian")) fs.writeFileSync(path.join(folder, "app.css"), "x");
      return `Done.\n${REPORT}`;
    },
  });
  const run = kahya.runtime.run.bind(kahya.runtime);
  kahya.runtime.run = async (account, argv, options) => {
    const stage = path.join(kahya.config.accountWorkDir(account), ".kahya-skills");
    if (argv[0] === "bash" && fs.existsSync(path.join(stage, "layout-guard")))
      staged = fs.readdirSync(path.join(stage, "layout-guard")).sort();
    return run(account, argv, options);
  };
  kahya.instructions.add("guardian", zipOf(PACK), { ...shared, area: "ui" });
  await finished(kahya, kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "nicer" }).id);
  assert.deepEqual(staged, ["SKILL.md", "references", "scripts"]);
  const { prompt } = kahya.runtime.calls.at(-1);
  assert.match(prompt, /relative to \/home\/node\/\.fake\/skills\/layout-guard/);
  assert.match(prompt, /# Layout Guard/);
});

test("an existing item is only replaced when asked, and keeps how it was set", async () => {
  const kahya = await createKahya();
  kahya.instructions.add("skill", zipOf(PACK), { ...shared, auto: "code" });
  assert.throws(() => kahya.instructions.add("skill", zipOf(PACK), shared), { statusCode: 409 });
  kahya.instructions.add("skill", zipOf(PACK.slice(0, 1)), { ...shared, replace: true });
  assert.deepEqual([find(kahya, "skill").files, find(kahya, "skill").auto], [[], "code"]);
});

test("an archive cannot write outside its folder, bring links, or be anything but one skill", async () => {
  const kahya = await createKahya();
  const add = (files) => kahya.instructions.add("skill", zipOf(files), shared);
  for (const bad of ["../evil", "a/../../evil", "/etc/evil", "C:/evil", "..\\evil"])
    assert.throws(() => add([...PACK, [bad, "x"]]), /not allowed/, bad);
  assert.throws(() => add([["a/readme.md", "x"]]), /no SKILL\.md/);
  assert.throws(
    () =>
      add([
        ["a/SKILL.md", MAIN],
        ["b/SKILL.md", MAIN],
      ]),
    /several skills/,
  );
  assert.throws(() => readZip(Buffer.from("not a zip at all, but long enough to look")), /not a zip/);
  assert.throws(() => readZip(zipOf([["big", Buffer.alloc(31_000_000)]])), /more than 30 MB/);
  add([...PACK, ["layout-guard/link", "/etc/passwd", 0o120777]]);
  assert.ok(!find(kahya, "skill").files.includes("link"));
  assert.throws(() => kahya.instructions.add("skill", zipOf(PACK), { scope: "nowhere" }), /Workspace not found/);
});

test("front matter that people write is read, and what is written is valid for a strict reader", () => {
  assert.equal(fieldOf("description: 'It''s fine'", "description"), "It's fine");
  assert.equal(fieldOf("description: one\n  two\nname: x", "description"), "one two");
  const head = frontMatter({ name: "x", description: "Use for this: that", metadata: {} });
  assert.match(head, /description: "Use for this: that"/);
  assert.equal(fieldOf(head, "description"), "Use for this: that");
});

test("a zip is added over HTTP, and other content is refused", async (t) => {
  const kahya = await startServer(t);
  const url = `http://127.0.0.1:${kahya.config.port}/api/guardians/import?scope=shared&area=ui`;
  const send = (body, type) =>
    fetch(url, { method: "POST", headers: { Cookie: `kahya=${kahya.config.uiToken}`, "Content-Type": type }, body });
  assert.equal((await send(zipOf(PACK), "application/zip")).status, 200);
  assert.equal((await send(zipOf(PACK), "application/zip")).status, 409);
  assert.equal((await send("{}", "application/json")).status, 400);
  // What a page saves is text; it cannot smuggle in files by their path.
  const body = { ...shared, name: "x", area: "ui", summary: "s", body: "b", files: [{ path: "../x", data: "x" }] };
  kahya.instructions.save("guardian", body);
  assert.deepEqual(kahya.instructions.list("guardian").find(({ name }) => name === "x").files, []);
});
