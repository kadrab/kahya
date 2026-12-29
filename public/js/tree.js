import { h, api, app, act, go, icon, face, fold, accountsIn, projectsIn, select, isLive, pending } from "./lib.js";
import { canMoveTo, chatActions, moveChat, openContextMenu } from "./chat-actions.js";
import { form, input } from "./dialogs.js";
import { layoutOption, setLayoutOption } from "./panes.js";
import { pinRow } from "./pins.js";

const KIND_ICON = { coordinator: "chat", direct: "chat", telegram: "plane" };
const WORDS = { queued: "queued", running: "running", failed: "failed", limit: "limit", cancelled: "stopped" };
let dragged = null; // kept here, so a redraw of the menu in the middle of a drag does not lose it

export const hrefOf = (thread) =>
  thread.kind === "telegram" ? `#/messaging/${thread.channel_id}` : `#/chat/${thread.id}`;

/** A small button in a row of the menu. It acts without following the row's link or toggling its folder. */
export const tool = (label, name, action) =>
  h(
    "button.quiet.square.nav-tool",
    {
      type: "button",
      "aria-label": label,
      title: label,
      onclick: (event) => {
        event.preventDefault();
        event.stopPropagation();
        action(event);
      },
    },
    icon(name),
  );

/** Nothing that led to work leaves its workspace, and a pin never does. */
const fits = (moved, area) =>
  !!moved && (moved.kind === "chats" ? canMoveTo(moved.item, area.id) : moved.item.workspace_id === area.id);

/**
 * Makes an element a place to drop a chat or a pin. `target` is what it stands for: a folder
 * (`folder_id`), a project (`project`), or with neither the workspace itself.
 */
function dropInto(area, target = {}) {
  const over = (event, on) => event.currentTarget.classList.toggle("over", on);
  return {
    ondragover: (event) => {
      if (!fits(dragged, area)) return;
      event.preventDefault();
      event.stopPropagation();
      over(event, true);
    },
    ondragleave: (event) => over(event, false),
    ondrop: act(async (event) => {
      event.preventDefault();
      event.stopPropagation();
      over(event, false);
      const moved = dragged;
      dragged = null;
      if (!fits(moved, area)) return;
      if (moved.kind === "chats") return moveChat(moved.item, { workspace: area.id, ...target });
      await api(`/pins/${moved.item.id}`, { folder_id: target.folder_id ?? null }, "PATCH");
      await app.refresh();
    }),
  };
}

export const draggable = (kind, item) => ({
  draggable: "true",
  ondragstart: (event) => {
    dragged = { kind, item };
    event.dataTransfer.effectAllowed = "move";
  },
  ondragend: () => (dragged = null),
});

const folderFields = (area, folder = {}) => [
  ["name", "Name", input({ required: true, maxlength: 40, value: folder.name || "", placeholder: "Release 2.4" })],
  [
    "project_id",
    "Collects the chats of",
    select(
      [["", "No project: you move chats here yourself"], ...projectsIn(area.id).map((p) => [String(p.id), p.name])],
      String(folder.project_id ?? ""),
    ),
    "With a project, every chat that works in it shows up here by itself.",
  ],
];

const newFolder = (area) =>
  form(
    `New folder in ${area.name}`,
    folderFields(area),
    (values) => api("/pin-folders", { ...values, workspace_id: area.id }),
    "Add folder",
  );

const editFolder = (area, folder) =>
  form("Folder", folderFields(area, folder), (values) => api("/pin-folders/" + folder.id, values, "PATCH"));

async function removeFolder(folder) {
  if (!confirm(`Delete the folder "${folder.name}"? What is in it stays under the workspace.`)) return;
  await api("/pin-folders/" + folder.id, undefined, "DELETE");
  await app.refresh();
}

/** In a word, what a chat needs or does: something to approve comes before something that runs. */
function stateOf(runs) {
  const waiting = runs.filter(pending).length;
  if (waiting) return h("span.nav-state.need", {}, `${waiting} to approve`);
  if (runs.some(isLive)) return h("span.nav-state.run", {}, "running");
  return null;
}

const runRow = (thread, run, route) => {
  const href = `#/chat/${thread.id}/${run.id}`;
  const word = pending(run) ? "to approve" : WORDS[run.status] || "";
  return h(
    "a.nav-run",
    { href, title: run.title, "aria-current": route.page === "chat" && route.part === String(run.id) && "page" },
    face("account", { id: run.account_id, name: app.state.accounts.find((a) => a.id === run.account_id)?.name || "?" }),
    h("span.grow", {}, run.title),
    word && h(`span.nav-state${isLive(run) ? ".run" : ""}`, {}, word),
  );
};

/** The chats about work that was asked for in this one. */
const chatsUnder = (thread) => app.state.threads.filter((item) => item.parent_id === thread.id).sort(byUse);
/** A chat stands under the one it came from as long as that is in the menu. */
const isNested = (thread) => app.state.threads.some((item) => item.id === thread.parent_id);

/** Whether what a chat led to is listed: as the user left it; else its chats always, its tasks while it is open or one runs. */
const runsShown = (thread, current, chats) =>
  app.opened["chat-runs-" + thread.id] ?? (chats.length > 0 || current || thread.runs.some(isLive));

/** A chat that stands for one task: its row leads there, so the task gets none of its own. */
const isSingle = (thread) => thread.kind === "direct" || (!!thread.card_id && thread.runs.length === 1);

/** What a chat led to: the chats about work that was asked for in it, and its own tasks. */
const underChat = (thread, chats, route) => [
  chats.length > 0 &&
    h(
      ".nav-under",
      {},
      chats.map((item) => chatRow(item, route)),
    ),
  !isSingle(thread) && thread.runs.map((run) => runRow(thread, run, route)),
];

function leadOf(thread, many, shown) {
  if (!many) return h("span.nav-gap", {}, icon(KIND_ICON[thread.kind]));
  const toggle = () => {
    app.opened["chat-runs-" + thread.id] = !shown;
    app.render();
  };
  return tool(shown ? "Hide its work" : "Show its work", shown ? "open" : "closed", toggle);
}

/** A chat in the menu, with what it led to under it. */
function chatRow(thread, route) {
  const current = route.page === "chat" && route.id === String(thread.id);
  const chats = chatsUnder(thread);
  const many = chats.length > 0 || (thread.runs.length > 0 && !isSingle(thread));
  const shown = many && runsShown(thread, current, chats);
  const here = current && (isSingle(thread) || !route.part);
  const counted = shown ? thread.runs : [thread, ...chats].flatMap((item) => item.runs);
  return h(
    ".nav-thread",
    {},
    h(
      ".nav-row",
      {
        ...draggable("chats", thread),
        "aria-current": here && "page",
        oncontextmenu: (event) => openContextMenu(event, chatActions(thread)),
      },
      leadOf(thread, many, shown),
      h(
        "a.grow",
        { href: hrefOf(thread), title: thread.title },
        thread.pinned_at && icon("pin"),
        h("span.grow", {}, thread.title),
      ),
      stateOf(counted),
      tool(`More for ${thread.title}`, "more", (event) => openContextMenu(event, chatActions(thread))),
    ),
    shown && underChat(thread, chats, route),
  );
}

/** A folder of the menu that a chat or a pin can be dropped on. */
function dropFold(area, key, target, summary, content) {
  const block = fold(key, summary, content, true, "details.nav-folder");
  Object.entries(dropInto(area, target)).forEach(([name, handler]) => block.addEventListener(name.slice(2), handler));
  return block;
}

/** Every project is a place for chats, also when the user made no folder for it. */
function projectBlock(area, project, chats, route) {
  const summary = [icon("folder"), h("span.grow", {}, project.name), h("span.mute", {}, String(chats.length))];
  const rows = chats.map((thread) => chatRow(thread, route));
  return dropFold(area, "nav-project-" + project.id, { project: project.id }, summary, rows);
}

function folderBlock(area, folder, chats, pins, route) {
  const summary = [
    icon("folder"),
    h("span.grow", {}, folder.name),
    h("span.mute", {}, String(chats.length + pins.length)),
    tool(`Change ${folder.name}`, "edit", () => editFolder(area, folder)),
    tool(
      `Delete ${folder.name}`,
      "close",
      act(() => removeFolder(folder)),
    ),
  ];
  const content = [chats.map((thread) => chatRow(thread, route)), pins.map(pinRow)];
  // In a folder that collects a project, belonging to that project is what puts a chat there.
  const target = folder.project_id ? { project: folder.project_id, folder_id: folder.id } : { folder_id: folder.id };
  return dropFold(area, "pin-folder-" + folder.id, target, summary, content);
}

/** In one word, what the accounts of a workspace are doing; they are listed on the workspace's own page. */
function accountState(area) {
  const accounts = accountsIn(area.id);
  if (accounts.some((account) => account.busy)) return h("span.nav-state.run", {}, "running");
  const signedOut = accounts.some((account) => !account.auth?.ok && !account.local_url);
  return signedOut ? h("span.nav-state.off", {}, "sign in") : null;
}

const byUse = (a, b) => (b.pinned_at ? 1 : 0) - (a.pinned_at ? 1 : 0) || b.updated_at - a.updated_at;

/**
 * A workspace in the menu: its chats, in the folders the user made, with what was pinned. The name
 * leads to its board and the pencil to its accounts and settings. It opens and closes.
 */
export function workspaceTree(area, route) {
  const closed = layoutOption("closedAreas") || [];
  const isClosed = closed.includes(area.id);
  const toggle = () => {
    setLayoutOption("closedAreas", isClosed ? closed.filter((id) => id !== area.id) : [...closed, area.id]);
    app.render();
  };
  const chats = app.state.threads.filter((thread) => thread.workspace_id === area.id && !isNested(thread)).sort(byUse);
  const folders = app.state.pins.folders.filter((folder) => folder.workspace_id === area.id);
  const pins = app.state.pins.pins.filter((pin) => pin.workspace_id === area.id);
  /** A chat is in the folder the user put it in, or else in the one that collects its project. */
  const folderOf = (thread) =>
    folders.find((folder) => folder.id === thread.folder_id) ||
    (!thread.folder_id && thread.project_id && folders.find((folder) => folder.project_id === thread.project_id));
  /** Projects without a folder of their own, with the chats that are in no folder. */
  const projects = projectsIn(area.id).filter((project) => !folders.some((folder) => folder.project_id === project.id));
  const projectOf = (thread) => !folderOf(thread) && projects.find((project) => project.id === thread.project_id);
  const current = ["workspace", "board"].includes(route.page) && route.id === area.id;
  return h(
    ".nav-ws",
    { color: area.color },
    h(
      ".nav-ws-head",
      { "aria-current": current && "page", ...dropInto(area) },
      tool(isClosed ? `Open ${area.name}` : `Close ${area.name}`, isClosed ? "closed" : "open", toggle),
      h("a.nav-ws-name.grow", { href: `#/board/${area.id}` }, h("i.swatch"), h("strong", {}, area.name)),
      accountState(area),
      tool(`New folder in ${area.name}`, "plus", () => newFolder(area)),
      tool(`Edit ${area.name}: accounts, project folders and network`, "edit", () => go("#/workspace/" + area.id)),
    ),
    !isClosed && [
      folders.map((folder) =>
        folderBlock(
          area,
          folder,
          chats.filter((thread) => folderOf(thread) === folder),
          pins.filter((pin) => pin.folder_id === folder.id),
          route,
        ),
      ),
      projects.map((project) =>
        projectBlock(
          area,
          project,
          chats.filter((thread) => projectOf(thread) === project),
          route,
        ),
      ),
      chats.filter((thread) => !folderOf(thread) && !projectOf(thread)).map((thread) => chatRow(thread, route)),
      pins.filter((pin) => !pin.folder_id).map(pinRow),
    ],
  );
}

/** Where archived chats are, once there are any. */
export const archiveLink = (route) =>
  app.state.archivedChats > 0 &&
  h(
    "a.nav-link",
    { href: "#/archive", "aria-current": route.page === "archive" && "page" },
    icon("clock"),
    h("span.grow", {}, "Archived chats"),
    h("span.mute", {}, String(app.state.archivedChats)),
  );

/** Chats with the coordinator that belong to no workspace until they are moved or lead to a task. */
export function unfiledChats(route) {
  const chats = app.state.threads.filter((thread) => !thread.workspace_id).sort(byUse);
  if (!chats.length) return [];
  return [
    h(
      ".nav-ws",
      {},
      h(".nav-title", {}, "Not in a workspace yet"),
      chats.map((thread) => chatRow(thread, route)),
    ),
  ];
}
