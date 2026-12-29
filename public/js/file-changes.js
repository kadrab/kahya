import { h, api, fold } from "./lib.js";
import { diffRows, rowOf } from "./diff.js";
import { changedLines, isMarkdown } from "./markdown-lines.js";
import { markdownPage } from "./markdown-view.js";

const DELETED = /^@@ -\S+ \+0,0 @@/;
const previewed = new Set(); // changed files the user reads as a page
const texts = new Map(); // the last text of each of them, so a redraw does not blink

export const counts = ({ add, del }) => [h("span.add", {}, "+" + add), h("span.del", {}, "−" + del)];

/** Two ways to look at the same file; the pressed one is shown. */
export function viewSwitch(options, current, pick) {
  const buttons = options.map(([value, label]) =>
    h(
      "button",
      {
        "aria-pressed": String(value === current),
        onclick: () => {
          buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(options[i][0] === value)));
          pick(value);
        },
      },
      label,
    ),
  );
  return h("span.view-switch", { role: "group", "aria-label": "How to show this file" }, buttons);
}

function lines({ patch, binary, truncated }) {
  if (binary) return h("p.mute", {}, "Binary file; the content is not shown.");
  if (!patch) return h("p.mute", {}, truncated ? "Too long to show here." : "No text changes.");
  return [
    h(".diff", {}, diffRows(patch).map(rowOf)),
    truncated && h("p.mute", {}, "The rest of this file is hidden because it is too long."),
  ];
}

/** The new file as a page, with what changed marked. In a new file that is everything, so nothing is. */
function page({ patch, truncated }, { text, truncated: cut }) {
  const rows = diffRows(patch);
  const isNew = rows.every((row) => row.kind === "add" || row.kind === "gap");
  return [
    h("p.mute", {}, isNew ? "A new file." : "Marked: what is new or changed. Removed text is under Changes."),
    (truncated || cut) && h("p.mute", {}, "This file is too long to show or mark all of it."),
    markdownPage(text, isNew ? {} : changedLines(rows)),
  ];
}

/** One changed file. Its lines are only drawn when it is opened, so a large change opens quickly. */
export function fileChanges(taskId, file, open) {
  const key = `diff-${taskId}-${file.file}`;
  const body = h(".file-body");
  const fill = (content) => body.replaceChildren(...[content].flat().filter(Boolean));
  const drawPage = async () => {
    const known = texts.get(key);
    if (known?.patch === file.patch) return fill(page(file, known.content));
    fill(h("p.mute", {}, "Loading"));
    try {
      const content = await api(`/tasks/${taskId}/file?path=${encodeURIComponent(file.file)}`);
      texts.set(key, { patch: file.patch, content });
      if (previewed.has(key)) fill(page(file, content));
    } catch (error) {
      if (previewed.has(key)) fill(h("p.bad", {}, error.message));
    }
  };
  const draw = () => (previewed.has(key) ? drawPage() : fill(lines(file)));
  const pick = (view) => {
    previewed[view === "preview" ? "add" : "delete"](key);
    if (section.open) draw();
    else section.open = true;
  };
  const readable = isMarkdown(file.file) && file.patch && !DELETED.test(file.patch);
  const choices = [
    ["changes", "Changes"],
    ["preview", "Preview"],
  ];
  const section = fold(
    key,
    [
      h("span.file", {}, file.file),
      readable && viewSwitch(choices, previewed.has(key) ? "preview" : "changes", pick),
      counts(file),
    ],
    body,
    open,
    "details.file-diff",
  );
  let drawnFor = null;
  const drawOnce = () => {
    const view = previewed.has(key);
    if (!section.open || drawnFor === view) return;
    drawnFor = view;
    draw();
  };
  section.addEventListener("toggle", drawOnce);
  drawOnce();
  return section;
}
