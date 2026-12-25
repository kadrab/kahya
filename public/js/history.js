import { h, api, app, go, time, markdown, wsOf } from "./lib.js";
import { splitter } from "./panes.js";
import { pinButton } from "./pins.js";
import { report } from "./tasks.js";

const SEARCH_DELAY_MS = 350;
const KINDS = { task: "Task", coordinator: "Coordinator chat", telegram: "Telegram chat" };
let query = "";
let timer;

/** The audit log: every conversation by name, and a search that goes by meaning. */
export async function historyPage(id) {
  const [list, chat] = await Promise.all([
    api("/history" + (query ? `?q=${encodeURIComponent(query)}` : "")),
    id ? api("/history/" + id).catch((error) => ({ error: error.message })) : null,
  ]);
  const search = h("input", {
    type: "search",
    "data-key": "history-search",
    "aria-label": "Search the conversations",
    placeholder: "Search by meaning, in any language",
    value: query,
    oninput: (event) => {
      clearTimeout(timer);
      const { value } = event.target;
      timer = setTimeout(() => {
        query = value.trim();
        app.render();
      }, SEARCH_DELAY_MS);
    },
  });
  return h(
    ".tasks-page.history" + (id ? ".has-detail" : ""),
    {},
    h(
      "section.list",
      { "data-scroll": "history" },
      h("header.list-head", {}, h("h1", {}, "History"), search),
      list.length ? list.map((item) => entry(normalize(item), id)) : h("p.mute.pad", {}, emptyNote()),
    ),
    splitter("list"),
    chat ? transcript(chat) : h("section.detail.empty", {}, h("p.mute", {}, "Pick a conversation on the left.")),
  );
}

const emptyNote = () =>
  query ? "Nothing was said about that. Try other words." : "Nothing yet. Every request and answer is kept here.";

/** A search hit and a chat from the list carry the same facts under different names. */
const normalize = (item) => ({
  id: item.chat_id ?? item.id,
  title: item.title,
  workspace_id: item.workspace_id,
  where: (item.workspace ?? item.workspace_name) || KINDS[item.kind] || "Coordinator",
  at: item.at ?? item.updated_at,
  actors: Array.isArray(item.actors) ? item.actors : (item.actors || "").split(",").filter(Boolean),
  snippet: item.snippet,
});

const entry = (item, current) =>
  h(
    "button.row",
    {
      color: wsOf(item.workspace_id).color,
      "aria-current": String(item.id) === current && "true",
      onclick: () => go("#/history/" + item.id),
    },
    h("strong", {}, item.title),
    item.snippet && h("span.snippet", {}, item.snippet),
    h("span.mute", {}, [item.where, item.actors.join(" and "), time(item.at)].filter(Boolean).join(", ")),
  );

function transcript(chat) {
  if (chat.error) return h("section.detail", {}, h("p.bad", {}, chat.error));
  const close = { "aria-label": "Back to the list", onclick: () => go("#/history") };
  return h(
    "section.detail",
    { color: wsOf(chat.workspace_id).color, "data-scroll": "chat-" + chat.id },
    h(
      "header.detail-head",
      {},
      h(
        ".detail-title",
        {},
        h("h1", {}, chat.title),
        chat.workspace_id && pinButton("chat", chat.id),
        h("button.quiet", close, "Close"),
      ),
      h(
        "dl.facts",
        {},
        fact("Kind", KINDS[chat.kind] || chat.kind),
        chat.workspace_name && fact("Workspace", h("span.area", {}, h("i.swatch"), chat.workspace_name)),
        fact("Started", time(chat.started_at)),
        chat.task_id &&
          fact("Work", h("button.link", { onclick: () => go("#/tasks/" + chat.task_id) }, `Task ${chat.task_id}`)),
      ),
    ),
    h(".transcript", {}, chat.messages.map(message)),
    h("p.mute.note", {}, "Kept for the record: what was asked and answered. Code and changes are not stored here."),
  );
}

const fact = (label, value) => h("div", {}, h("dt", {}, label), h("dd", {}, value));

function message(m) {
  const asked = m.kind === "request";
  const body = m.kind === "report" ? report(m.text) : asked ? h("p", {}, m.text) : markdown(m.text);
  return h(
    `.said.${asked ? "asked" : "answered"}${m.kind === "error" ? ".bad" : ""}`,
    {},
    h("p.mute", {}, `${m.actor || m.role}, ${time(m.at)}${m.kind === "report" ? ", report" : ""}`),
    body,
  );
}
