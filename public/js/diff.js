import { h } from "./lib.js";

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const MOSTLY = 0.7; // above this share of a line, marking the changed part says nothing

/** Where two versions of a line differ: what they share at the start and at the end is left out. */
export function changedPart(before, after) {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start++;
  let end = 0;
  while (end < shortest - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  if (shortest - start - end > shortest * MOSTLY) return null;
  return { start, end };
}

/** A patch as rows with the line numbers of both sides. Rows of a changed line know what changed in it. */
export function diffRows(patch) {
  const rows = [];
  let before = 1;
  let after = 1;
  for (const line of patch.split("\n")) {
    const hunk = HUNK.exec(line);
    if (hunk) {
      const skipped = Number(hunk[2]) - after;
      if (skipped > 0) rows.push({ kind: "gap", text: `${skipped} unmodified ${skipped === 1 ? "line" : "lines"}` });
      [before, after] = [Number(hunk[1]), Number(hunk[2])];
    } else if (line.startsWith("+")) rows.push({ kind: "add", after: after++, text: line.slice(1) });
    else if (line.startsWith("-")) rows.push({ kind: "del", before: before++, text: line.slice(1) });
    else if (line.startsWith("\\")) rows.push({ kind: "gap", text: line.slice(2) });
    else rows.push({ kind: "same", before: before++, after: after++, text: line.slice(1) });
  }
  markChanges(rows);
  return rows;
}

/** As many removed lines followed by as many added ones are the same lines, changed. */
function markChanges(rows) {
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind !== "del") continue;
    const from = i;
    while (rows[i]?.kind === "del") i++;
    const count = i - from;
    let added = 0;
    while (rows[i + added]?.kind === "add") added++;
    if (added === count)
      for (let k = 0; k < count; k++) {
        const [old, now] = [rows[from + k], rows[i + k]];
        old.changed = now.changed = changedPart(old.text, now.text);
      }
    i += added - 1;
  }
}

function lineText({ text, changed }) {
  if (!changed) return text;
  const end = text.length - changed.end;
  return [text.slice(0, changed.start), h("mark", {}, text.slice(changed.start, end)), text.slice(end)];
}

export const rowOf = (row) =>
  row.kind === "gap"
    ? h(".line.gap", {}, h("span.code", {}, row.text))
    : h(
        `.line.${row.kind}`,
        {},
        h("span.no", {}, String(row.before ?? "")),
        h("span.no", {}, String(row.after ?? "")),
        h("span.code", {}, lineText(row)),
      );
