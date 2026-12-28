import { h, api, app, act, go, select, toast, workspaces, projectsIn, wsOf } from "./lib.js";
import { form, input } from "./dialogs.js";

/** Whether a chat may go under this workspace. One that led to work stays with it; the server holds to the same. */
export const canMoveTo = (thread, areaId) =>
  thread.workspace_id === areaId || (thread.kind !== "telegram" && !thread.runs?.length);

/** `target`: `{ workspace, project, folder_id }`; without a project or folder it goes right under the workspace. */
export async function moveChat(thread, target) {
  await api(`/chats/${thread.id}/move`, target);
  await app.refresh();
}

/** Every place a chat can go: a workspace, a project in it, or a folder the user made there. */
function placesFor(thread) {
  return workspaces()
    .filter((area) => canMoveTo(thread, area.id))
    .flatMap((area) => [
      { label: area.name, target: { workspace: area.id } },
      ...projectsIn(area.id).map((project) => ({
        label: `${area.name} / ${project.name}`,
        target: { workspace: area.id, project: project.id },
      })),
      ...app.state.pins.folders
        .filter((folder) => folder.workspace_id === area.id && !folder.project_id)
        .map((folder) => ({
          label: `${area.name} / ${folder.name} (folder)`,
          target: { workspace: area.id, folder_id: folder.id },
        })),
    ]);
}

function choosePlace(thread) {
  const places = placesFor(thread);
  if (!places.length) return toast("Add a workspace first; then the chat can move there.");
  const here = places.findIndex(
    ({ target }) =>
      target.workspace === thread.workspace_id &&
      (target.project ?? null) === thread.project_id &&
      (target.folder_id ?? null) === thread.folder_id,
  );
  const fixed = thread.workspace_id && (thread.kind === "telegram" || thread.runs?.length > 0);
  form(
    `Move "${thread.title}"`,
    [
      [
        "place",
        "Move to",
        select(
          places.map(({ label }, index) => [String(index), label]),
          String(Math.max(0, here)),
        ),
        fixed
          ? `This chat already works for ${wsOf(thread.workspace_id).name}, so it stays in that workspace.`
          : "Once the chat has started a task, it stays with the workspace of that task.",
      ],
    ],
    ({ place }) => api(`/chats/${thread.id}/move`, places[Number(place)].target),
    "Move",
  );
}

export const renameChat = (thread) =>
  form(
    "Rename the chat",
    [["title", "Name", input({ required: true, maxlength: 120, value: thread.title })]],
    (values) => api("/chats/" + thread.id, values, "PATCH"),
  );

const leave = (thread) => location.hash.startsWith(`#/chat/${thread.id}`) && go("#/chat");

export async function restoreChat(thread) {
  await api(`/chats/${thread.id}/restore`, {});
  toast(`"${thread.title}" is back in the menu.`);
  await app.refresh();
}

export async function deleteChat(thread) {
  const question = `Delete "${thread.title}"? What was said in it is deleted and cannot be brought back. Tasks it started, and the search history, are kept.`;
  if (!confirm(question)) return;
  await api("/chats/" + thread.id, undefined, "DELETE");
  leave(thread);
  toast("The chat was deleted.");
  await app.refresh();
}

/** What can be done with a chat, for its own page and for the menu. */
export function chatActions(thread) {
  const pin = act(async () => {
    await api("/chats/" + thread.id, { pinned: !thread.pinned_at }, "PATCH");
    await app.refresh();
  });
  const archive = act(async () => {
    await api(`/chats/${thread.id}/archive`, {});
    leave(thread);
    toast("Archived. You find it under Archived chats at the end of the menu.");
    await app.refresh();
  });
  const remove = ["Delete…", act(() => deleteChat(thread))];
  if (thread.archived_at) return [["Restore", act(() => restoreChat(thread))], remove];
  const own = thread.kind !== "telegram"; // a followed chat is named and disconnected on its own page
  return [
    own && ["Rename…", () => renameChat(thread)],
    [thread.pinned_at ? "Unpin" : "Pin to the top", pin],
    ["Move to…", () => choosePlace(thread)],
    own && ["Archive", archive],
    own && remove,
  ].filter(Boolean);
}

/** The same list where the user clicked. It is outside the page, so a redraw does not close it. */
export function openContextMenu(event, items) {
  event.preventDefault();
  event.stopPropagation();
  document.querySelector(".context-menu")?.remove();
  const close = () => {
    // First the listeners: taking away the focused button is a blur of its own.
    ["pointerdown", "keydown", "blur"].forEach((name) => removeEventListener(name, onEvent, true));
    list.remove();
  };
  const onEvent = (happened) => {
    if (happened.type === "keydown" && happened.key !== "Escape") return;
    if (happened.type === "blur" && happened.target !== window) return; // the focus only moved inside the page
    if (happened.type === "pointerdown" && list.contains(happened.target)) return;
    close();
  };
  const list = h(
    ".menu-list.context-menu",
    { role: "menu" },
    items.map(([label, action]) =>
      h("button", { role: "menuitem", onclick: (click) => (close(), action(click)) }, label),
    ),
  );
  document.body.append(list);
  // A button opened from the keyboard has no position of its own.
  const at = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : below(event.currentTarget);
  list.style.left = `${Math.min(at.x, innerWidth - list.offsetWidth - 8)}px`;
  list.style.top = `${Math.min(at.y, innerHeight - list.offsetHeight - 8)}px`;
  list.querySelector("button").focus();
  ["pointerdown", "keydown", "blur"].forEach((name) => addEventListener(name, onEvent, true));
}

function below(element) {
  const { left, bottom } = element.getBoundingClientRect();
  return { x: left, y: bottom };
}
