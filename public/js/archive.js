import { h, api, act, time, wsOf } from "./lib.js";
import { deleteChat, restoreChat } from "./chat-actions.js";

/** The chats that were taken out of the menu: to read, bring back or delete. */
export async function archivePage() {
  const chats = await api("/chats");
  const row = (chat) =>
    h(
      "article.card.item",
      { color: wsOf(chat.workspace_id).color },
      h("h3", {}, h("a", { href: `#/chat/${chat.id}` }, chat.title)),
      h(
        "p.mute",
        {},
        [wsOf(chat.workspace_id).name || "No workspace", `archived ${time(chat.archived_at)}`].join(", "),
      ),
      h(
        ".actions",
        {},
        h("button.main", { onclick: act(() => restoreChat(chat)) }, "Restore"),
        h("button.quiet.bad", { onclick: act(() => deleteChat(chat)) }, "Delete"),
      ),
    );
  return h(
    ".page",
    { "data-scroll": "archive" },
    h("header.page-head", {}, h("h1", {}, "Archived chats")),
    h("p.lead", {}, "Not in the menu any more. Restore one to go on in it."),
    chats.length ? chats.map(row) : h("p.mute", {}, "No chat is archived."),
  );
}
