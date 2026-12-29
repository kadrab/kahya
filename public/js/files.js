import { h, api, app, icon } from "./lib.js";
import { viewSwitch } from "./file-changes.js";
import { isMarkdown } from "./markdown-lines.js";
import { markdownPage } from "./markdown-view.js";

const NARROW = 480; // below this the list and a file do not fit beside each other; the same as in app.css
const trees = {}; // per task: which folders are open, which file is shown, and whether the list is
let asPage = true; // how Markdown files are shown, for all of them

const at = (id, kind, path) => api(`/tasks/${id}/${kind}?path=${encodeURIComponent(path)}`);
const parentsOf = (path) => {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
};

/** The copy a task works in: the file on one side, the folders on the other. Folders load when they are opened. */
export async function files(id) {
  const tree = (trees[id] ||= { open: [], file: null, filter: "", list: true });
  const load = (path) => at(id, "files", path).catch(() => []);
  const [root, changed, shown, ...folders] = await Promise.all([
    load(""),
    api(`/tasks/${id}/diff`).then(
      (diff) => diff.files.map((file) => file.file),
      () => [],
    ),
    tree.file ? at(id, "file", tree.file).catch((error) => ({ path: tree.file, error: error.message })) : null,
    ...tree.open.map(load),
  ]);
  const inside = Object.fromEntries(tree.open.map((path, i) => [path, folders[i]]));
  return h(
    `.files${tree.list || !shown ? ".with-list" : ""}${shown ? ".with-file" : ""}`,
    {},
    h(
      ".files-columns",
      {},
      h(
        "section.file-view",
        { "aria-label": "File" },
        shown
          ? [fileHead(tree, shown), h(".file-text", { "data-scroll": `file-${id}-${shown.path}` }, text(tree, shown))]
          : h("p.hint", {}, "Pick a file in the list and it opens here."),
      ),
      h(
        "section.file-list",
        { "aria-label": "Files of this task" },
        filterField(id, tree),
        h(
          ".file-tree",
          { "data-scroll": `tree-${id}` },
          root.length ? rowsOf(tree, inside, changed, root) : h("p.mute", {}, "This task has no files."),
        ),
        h("p.mute", {}, "The task's copy, read only."),
      ),
    ),
  );
}

function show(tree, path, event) {
  tree.file = path;
  const view = event?.currentTarget.closest(".files");
  if (view && view.clientWidth < NARROW) tree.list = false;
  app.render();
}

function rowsOf(tree, inside, changed, root) {
  const word = tree.filter.toLowerCase();
  const pick = (entry) => (event) => {
    if (entry.kind === "file") return show(tree, entry.path, event);
    tree.open = tree.open.includes(entry.path)
      ? tree.open.filter((path) => path !== entry.path)
      : [...tree.open, entry.path];
    app.render();
  };
  const row = (entry, level) => {
    const isFolder = entry.kind === "folder";
    const isOpen = tree.open.includes(entry.path);
    const touched = changed.some((file) => file === entry.path || file.startsWith(entry.path + "/"));
    return h(
      `button.file-row${tree.file === entry.path ? ".on" : ""}${touched ? ".changed" : ""}`,
      {
        style: `padding-left:${8 + level * 14}px`,
        title: entry.path,
        onclick: pick(entry),
        disabled: entry.kind === "link",
        "aria-expanded": isFolder && String(isOpen),
        "aria-current": tree.file === entry.path && "true",
      },
      icon(isFolder ? (isOpen ? "open" : "closed") : "file"),
      h("span.grow", {}, entry.name),
      touched && h("span.mark", {}, isFolder ? "•" : "M"),
      entry.kind === "link" && h("span.mute", {}, "link"),
    );
  };
  const rows = (entries, level) =>
    entries
      .filter((entry) => entry.kind === "folder" || !word || entry.name.toLowerCase().includes(word))
      .flatMap((entry) => [
        row(entry, level),
        ...(tree.open.includes(entry.path) ? rows(inside[entry.path] || [], level + 1) : []),
      ]);
  return rows(root, 0);
}

const filterField = (id, tree) =>
  h("input", {
    type: "search",
    "data-key": "files-" + id,
    "aria-label": "Filter the files",
    placeholder: "Filter",
    value: tree.filter,
    oninput: (event) => {
      tree.filter = event.target.value;
      app.render();
    },
  });

function fileHead(tree, file) {
  const change = (fields) => () => {
    Object.assign(tree, fields);
    app.render();
  };
  const views = [
    ["page", "Preview"],
    ["source", "Source"],
  ];
  const listed = tree.list ? "Hide the list" : "Show the list";
  return h(
    "header.file-head",
    {},
    h("strong.grow", { title: file.path }, file.path),
    isMarkdown(file.path) &&
      !file.error &&
      viewSwitch(views, asPage ? "page" : "source", (view) => {
        asPage = view === "page";
        app.render();
      }),
    h(
      `button.quiet.square${tree.list ? ".on" : ""}`,
      { "aria-label": listed, title: listed, onclick: change({ list: !tree.list }) },
      icon("tasks"),
    ),
    h(
      "button.quiet.square",
      { "aria-label": "Close the file", title: "Close the file", onclick: change({ file: null, list: true }) },
      icon("close"),
    ),
  );
}

function text(tree, file) {
  if (file.error) return h("p.bad", {}, file.error);
  if (file.binary) return h("p.mute", {}, "This is not a text file, so it is not shown.");
  const open = (href) => {
    const path = pathOf(file.path, href);
    tree.open = [...new Set([...tree.open, ...parentsOf(path)])];
    show(tree, path);
  };
  return [
    isMarkdown(file.path) && asPage ? markdownPage(file.text, { open }) : source(file.text),
    file.truncated && h("p.mute", {}, "Only the beginning is shown; the file is too long."),
  ];
}

/** Where a link in a file leads, seen from the top of the copy. */
function pathOf(from, href) {
  const { pathname } = new URL(href, new URL(encodeURI(from), "http://copy/"));
  try {
    return decodeURIComponent(pathname.slice(1));
  } catch {
    return pathname.slice(1); // a stray % in a name
  }
}

function source(content) {
  const count = content.replace(/\n$/, "").split("\n").length;
  const numbers = Array.from({ length: count }, (_, i) => i + 1).join("\n");
  return h(".source", {}, h("pre.numbers", { "aria-hidden": "true" }, numbers), h("pre", {}, content));
}
