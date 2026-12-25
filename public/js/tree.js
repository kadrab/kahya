import { h, api, app, act, go, icon, face, fold, accountsIn, projectsIn, select, isLive, pending } from "./lib.js";
import { form, input } from "./dialogs.js";
import { layoutOption, setLayoutOption } from "./panes.js";
import { pinRow } from "./pins.js";

const KIND_ICON = { coordinator: "chat", direct: "chat", telegram: "plane" };
const WORDS = { queued: "queued", running: "running", failed: "failed", limit: "limit", cancelled: "stopped" };
let dragged = null; // kept here, so a redraw of the menu in the middle of a drag does not lose it

export const hrefOf = (thread) =>
  thread.kind === "telegram" ? `#/telegram/${thread.channel_id}` : `#/chat/${thread.id}`;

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

/** Makes an element a place to drop a chat or a pin: `folderId` is the folder it goes into, null for none. */
function dropInto(area, folderId) {
  const over = (event, on) => event.currentTarget.classList.toggle("over", on);
  return {
    ondragover: (event) => {
      if (dragged?.item.workspace_id !== area.id) return; // nothing leaves its workspace
      event.preventDefault();
      over(event, true);
    },
    ondragleave: (event) => over(event, false),
    ondrop: act(async (event) => {
      event.preventDefault();
      event.stopPropagation();
      over(event, false);
      const moved = dragged;
      dragged = null;
      if (!moved || moved.item.folder_id === folderId) return;
      await api(`/${moved.kind}/${moved.item.id}`, { folder_id: folderId }, "PATCH");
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
function stateOf(thread) {
  const waiting = thread.runs.filter(pending).length;
  if (waiting) return h("span.nav-state.need", {}, `${waiting} to approve`);
  if (thread.runs.some(isLive)) return h("span.nav-state.run", {}, "running");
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

/** Whether the tasks of a chat are listed: as the user left it, else while the chat is open or something runs. */
const runsShown = (thread, current) => app.opened["chat-runs-" + thread.id] ?? (current || thread.runs.some(isLive));

/** A chat in the menu, with the tasks it led to under it. */
function chatRow(thread, route) {
  const current = route.page === "chat" && route.id === String(thread.id);
  const many = thread.runs.length > 0 && thread.kind !== "direct";
  const shown = many && runsShown(thread, current);
  const toggle = () => {
    app.opened["chat-runs-" + thread.id] = !shown;
    app.render();
  };
  const lead = many
    ? tool(shown ? "Hide its tasks" : "Show its tasks", shown ? "open" : "closed", toggle)
    : h("span.nav-gap", {}, icon(KIND_ICON[thread.kind]));
  const link = [thread.pinned_at && icon("pin"), h("span.grow", {}, thread.title)];
  return h(
    ".nav-thread",
    {},
    h(
      ".nav-row",
      { ...draggable("chats", thread), "aria-current": current && !route.part && "page" },
      lead,
      h("a.grow", { href: hrefOf(thread), title: thread.title }, link),
      stateOf(thread),
    ),
    shown && thread.runs.map((run) => runRow(thread, run, route)),
  );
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
  const block = fold("pin-folder-" + folder.id, summary, content, true, "details.nav-folder");
  Object.entries(dropInto(area, folder.id)).forEach(([name, handler]) =>
    block.addEventListener(name.slice(2), handler),
  );
  return block;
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
  const chats = app.state.threads.filter((thread) => thread.workspace_id === area.id).sort(byUse);
  const folders = app.state.pins.folders.filter((folder) => folder.workspace_id === area.id);
  const pins = app.state.pins.pins.filter((pin) => pin.workspace_id === area.id);
  /** A chat is in the folder the user put it in, or else in the one that collects its project. */
  const folderOf = (thread) =>
    folders.find((folder) => folder.id === thread.folder_id) ||
    (!thread.folder_id && thread.project_id && folders.find((folder) => folder.project_id === thread.project_id));
  const current = ["workspace", "board"].includes(route.page) && route.id === area.id;
  return h(
    ".nav-ws",
    { color: area.color },
    h(
      ".nav-ws-head",
      { "aria-current": current && "page", ...dropInto(area, null) },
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
      chats.filter((thread) => !folderOf(thread)).map((thread) => chatRow(thread, route)),
      pins.filter((pin) => !pin.folder_id).map(pinRow),
    ],
  );
}

/** Chats with the coordinator that have not led to a task yet, so they belong to no workspace. */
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
