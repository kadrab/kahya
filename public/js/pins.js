import { h, api, app, act, go, icon, toast, fold, accountsIn } from "./lib.js";
import { form, input } from "./dialogs.js";

/** What can be pinned: where its page is and which icon stands for it. */
const KINDS = {
  task: { icon: "tasks", href: (pin) => `#/tasks/${pin.ref}` },
  card: { icon: "lanes", href: (pin) => `#/board/${pin.workspace_id}/${pin.ref}` },
  chat: { icon: "clock", href: (pin) => `#/history/${pin.ref}` },
  telegram: { icon: "plane", href: (pin) => `#/telegram/${pin.ref}` },
};

let dragged = null; // kept here, so a redraw of the menu in the middle of a drag does not lose it

export const pinOf = (kind, ref) => app.state.pins.pins.find((pin) => pin.kind === kind && pin.ref === String(ref));

/** A menu entry that pins a thing under its workspace, or takes it out again. */
export function pinAction(kind, ref) {
  const pin = pinOf(kind, ref);
  if (pin) return ["Unpin from the menu", act(() => unpin(pin))];
  return [
    "Pin to the menu",
    act(async () => {
      await api("/pins", { kind, ref: String(ref) });
      toast("Pinned under its workspace in the menu. Drag it into a folder there.");
      await app.refresh();
    }),
  ];
}

/** The same as a button, for a page without a menu. */
export function pinButton(kind, ref) {
  const [, onclick] = pinAction(kind, ref);
  return h("button", { onclick }, pinOf(kind, ref) ? "Unpin" : "Pin");
}

async function unpin(pin) {
  await api("/pins/" + pin.id, undefined, "DELETE");
  await app.refresh();
}

const newFolder = (area) =>
  form(
    `New folder in ${area.name}`,
    [["name", "Name", input({ required: true, maxlength: 40, placeholder: "Release 2.4" }), "Drag pins into it."]],
    (values) => api("/pin-folders", { ...values, workspace_id: area.id }),
    "Add folder",
  );

const renameFolder = (folder) =>
  form(
    "Rename the folder",
    [["name", "Name", input({ required: true, maxlength: 40, value: folder.name })]],
    (values) => api("/pin-folders/" + folder.id, values, "PATCH"),
  );

async function removeFolder(folder, count) {
  const kept = count ? ` Its ${count} ${count === 1 ? "pin stays" : "pins stay"} under the workspace.` : "";
  if (!confirm(`Delete the folder "${folder.name}"?${kept}`)) return;
  await api("/pin-folders/" + folder.id, undefined, "DELETE");
  await app.refresh();
}

/** Makes an element a place to drop a pin: `folderId` is the folder it goes into, null for none. */
function dropInto(area, folderId) {
  const over = (event, on) => event.currentTarget.classList.toggle("over", on);
  return {
    ondragover: (event) => {
      if (dragged?.workspace_id !== area.id) return; // a pin stays in its workspace
      event.preventDefault();
      over(event, true);
    },
    ondragleave: (event) => over(event, false),
    ondrop: act(async (event) => {
      event.preventDefault();
      over(event, false);
      const pin = dragged;
      dragged = null;
      if (!pin || pin.folder_id === folderId) return;
      await api("/pins/" + pin.id, { folder_id: folderId }, "PATCH");
      await app.refresh();
    }),
  };
}

/** A small button in a row of the menu. Inside a folder's summary it must not open or close the folder. */
const tool = (label, name, action) =>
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

/** A row, not one link: the unpin button sits next to the link, as a button inside a link is not allowed. */
function pinLink(pin) {
  const kind = KINDS[pin.kind];
  const href = kind.href(pin);
  return h(
    `.nav-pin${pin.gone ? ".gone" : ""}`,
    {
      draggable: "true",
      ondragstart: (event) => {
        dragged = pin;
        event.dataTransfer.effectAllowed = "move";
      },
    },
    h(
      "a.grow",
      {
        href,
        title: pin.gone ? `${pin.title} (no longer there)` : pin.title,
        "aria-current": location.hash === href && "page",
      },
      icon(kind.icon),
      h("span.grow", {}, pin.title),
    ),
    tool(
      `Unpin ${pin.title}`,
      "close",
      act(() => unpin(pin)),
    ),
  );
}

function folderBlock(area, folder, pins) {
  const summary = [
    icon("folder"),
    h("span.grow", {}, folder.name),
    h("span.mute", {}, String(pins.length)),
    tool(`Rename ${folder.name}`, "edit", () => renameFolder(folder)),
    tool(
      `Delete ${folder.name}`,
      "close",
      act(() => removeFolder(folder, pins.length)),
    ),
  ];
  const block = fold("pin-folder-" + folder.id, summary, pins.map(pinLink), true, "details.nav-folder");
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

/**
 * A workspace in the menu: its name leads to its board, the pencil to its accounts and settings, and
 * below it is what the user pinned, in the folders they made.
 */
export function workspaceTree(area, route) {
  const { folders, pins } = app.state.pins;
  const own = pins.filter((pin) => pin.workspace_id === area.id && KINDS[pin.kind]);
  const current = ["workspace", "board"].includes(route.page) && route.id === area.id;
  return h(
    ".nav-ws",
    { color: area.color },
    h(
      ".nav-ws-head",
      { "aria-current": current && "page", ...dropInto(area, null) },
      h("a.nav-ws-name.grow", { href: `#/board/${area.id}` }, h("i.swatch"), h("strong", {}, area.name)),
      accountState(area),
      tool(`New folder in ${area.name}`, "plus", () => newFolder(area)),
      tool(`Edit ${area.name}: accounts, project folders and network`, "edit", () => go("#/workspace/" + area.id)),
    ),
    own.filter((pin) => !pin.folder_id).map(pinLink),
    folders
      .filter((folder) => folder.workspace_id === area.id)
      .map((folder) =>
        folderBlock(
          area,
          folder,
          own.filter((pin) => pin.folder_id === folder.id),
        ),
      ),
  );
}
