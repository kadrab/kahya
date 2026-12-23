import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { diffView } from "../src/http/diff-view.js";
import { ProjectCopy } from "../src/runtime/project-copy.js";
import { createRepo, tempDir } from "./support/kahya.js";

async function viewOf(before, change) {
  const project = createRepo();
  for (const [file, text] of Object.entries(before)) fs.writeFileSync(path.join(project, file), text);
  const root = tempDir();
  const work = path.join(root, "work");
  const copy = new ProjectCopy({ work, gitDir: path.join(root, "git"), project });
  await copy.prepare();
  change((file) => path.join(work, file));
  const { files } = diffView(await copy.diff());
  return Object.fromEntries(files.map((file) => [file.file, file]));
}

test("a removed or added line that looks like a diff header is shown", async () => {
  const view = await viewOf({ "q.sql": "-- old comment\nselect 1;\n" }, (at) =>
    fs.writeFileSync(at("q.sql"), "++ new\nselect 1;\n"),
  );
  assert.match(view["q.sql"].patch, /^--- old comment$/m);
  assert.match(view["q.sql"].patch, /^\+\+\+ new$/m);
  assert.doesNotMatch(view["q.sql"].patch, /a\/q\.sql/);
});

test("a large binary or long file does not hide the files after it", async () => {
  const view = await viewOf({}, (at) => {
    fs.writeFileSync(at("a.bin"), crypto.getRandomValues(new Uint8Array(60_000)));
    fs.writeFileSync(at("b.txt"), "long line\n".repeat(50_000));
    fs.writeFileSync(at("c.txt"), "visible\n");
  });
  assert.deepEqual([view["a.bin"].binary, view["a.bin"].patch], [true, ""]);
  assert.equal(view["b.txt"].truncated, true);
  assert.match(view["c.txt"].patch, /\+visible/);
});

test("a file replaced by a symlink does not shift the files after it", async () => {
  const view = await viewOf({ "b.txt": "text\n" }, (at) => {
    fs.rmSync(at("b.txt"));
    fs.symlinkSync("a.txt", at("b.txt"));
    fs.writeFileSync(at("c.txt"), "next\n");
  });
  assert.match(view["b.txt"].patch, /-text[\s\S]*\+a\.txt/);
  assert.match(view["c.txt"].patch, /\+next/);
});
