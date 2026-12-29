import assert from "node:assert/strict";
import test from "node:test";
import { marked } from "marked";
import { diffRows } from "../public/js/diff.js";
import { changedLines, isMarkdown, placed, splitFront } from "../public/js/markdown-lines.js";

const places = (text, first) =>
  placed(marked.lexer(text), first)
    .filter(({ token }) => token.type !== "space")
    .map(({ token, from, to }) => [token.type, from, to]);

test("every part of a Markdown page knows the lines it stands on", () => {
  const text = "# Title\n\nOne\ntwo\n\n\n- a\n  - b\n- c\n\n| x | y |\n|---|---|\n| 1 | 2 |\n\n<!-- hidden -->\n";
  assert.deepEqual(places(text), [
    ["heading", 1, 1],
    ["paragraph", 3, 4],
    ["list", 7, 9],
    ["table", 11, 13],
    ["html", 15, 15],
  ]);
  const list = marked.lexer(text).find(({ type }) => type === "list");
  assert.deepEqual(
    placed(list.items, 7).map(({ from, to }) => [from, to]),
    [
      [7, 8],
      [9, 9],
    ],
  );
});

test("settings at the top of a file are kept apart and still count as lines", () => {
  const { front, text, first } = splitFront("---\nname: x\n---\n\n# Title\n");
  assert.equal(front, "---\nname: x\n---");
  assert.deepEqual(places(text, first), [["heading", 5, 5]]);
  assert.equal(splitFront("# Title\n\n---\n").front, "");
});

test("a preview marks new and changed lines and notes where lines were only removed", () => {
  const patch = "@@ -1,6 +1,5 @@\n # Title\n-old\n+new\n \n-gone\n-too\n same\n+more\n@@ -20,2 +19,1 @@\n end\n-last";
  const { added, removed } = changedLines(diffRows(patch));
  assert.deepEqual([...added], [2, 5]);
  assert.deepEqual(
    [...removed],
    [
      [4, 2],
      [20, 1],
    ],
  );
});

test("only Markdown files have a preview", () => {
  assert.ok(isMarkdown("docs/Design.MD"));
  assert.ok(!isMarkdown("src/md.js"));
});
