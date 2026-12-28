import { $, h, api, app, icon, workspaces, accountsIn, wsOf, coordinator, COORD } from "./lib.js";
import { newWorkspace } from "./dialogs.js";
import { notificationsOn, showWaiting, toggleNotifications } from "./notifications.js";
import { updateLine } from "./desktop.js";
import { unfiledChats, workspaceTree } from "./tree.js";

const LINKS = [
  { page: "chat", label: "New chat", icon: "chat" },
  { page: "agents", label: "Agents", icon: "grid" },
  { page: "tasks", label: "Tasks", icon: "tasks" },
  { page: "board", label: "Board", icon: "lanes" },
  { page: "telegram", label: "Telegram", icon: "plane" },
  { page: "skills", label: "Skills", icon: "book" },
  { page: "connections", label: "Connections", icon: "link" },
  { page: "appearance", label: "Appearance", icon: "drop" },
];
const STATES = { run: "running", ok: "ready", off: "sign in" };
const SEARCH_DELAY_MS = 350;

/** What the search found; null while nothing is searched for. */
let found = null;
let timer;
const search = h("input", {
  type: "search",
  "aria-label": "Search every chat",
  placeholder: "Search every chat, by meaning",
  oninput: () => {
    clearTimeout(timer);
    timer = setTimeout(runSearch, SEARCH_DELAY_MS);
  },
});

async function runSearch() {
  const query = search.value.trim();
  found = query ? await api("/history?q=" + encodeURIComponent(query)).catch(() => []) : null;
  app.render();
}

/** Where a found conversation is shown now: in its chat, or with its task. */
function placeOf(hit) {
  if (hit.task_id) return `#/tasks/${hit.task_id}`;
  if (hit.ref?.startsWith("thread:")) return `#/chat/${hit.ref.slice(7)}`;
  if (hit.ref?.startsWith("telegram:")) return `#/telegram/${hit.ref.slice(9)}`;
  return `#/history/${hit.chat_id}`;
}

const results = () =>
  h(
    ".nav-group.areas",
    { "data-scroll": "areas" },
    h(".nav-title", {}, `${found.length} found`),
    found.map((hit) =>
      h(
        "a.nav-hit",
        { href: placeOf(hit), color: wsOf(hit.workspace_id).color },
        h("strong", {}, h("i.swatch"), h("span.grow", {}, hit.title)),
        h("span.mute", {}, hit.snippet),
      ),
    ),
    !found.length && h("p.mute.pad", {}, "Nothing was said about that. Try other words."),
  );

export function drawNav(route) {
  const searching = document.activeElement === search;
  showWaiting(app.state.waiting);
  const addArea = { "aria-label": "New workspace", title: "New workspace", onclick: newWorkspace };
  $("#nav").replaceChildren(
    h(
      ".nav-top",
      {},
      h("a.brand", { href: "#/chat" }, icon("key"), "Kahya"),
      h("button.quiet.square.nav-toggle", { "aria-label": "Menu", onclick: toggleMenu }, icon("bars")),
    ),
    h(
      ".nav-group",
      {},
      LINKS.map((link) => pageLink(link, route)),
      notificationButton(),
    ),
    h("label.nav-search", {}, icon("search"), search),
    found
      ? results()
      : h(
          ".nav-group.areas",
          { "data-scroll": "areas" },
          h(".nav-title", {}, h("span.grow", {}, "Workspaces"), h("button.quiet.square", addArea, icon("plus"))),
          workspaces().map((area) => workspaceTree(area, route)),
          unfiledChats(route),
        ),
    ...(coordinator() ? [h(".nav-group.coord", {}, coordinatorLine())] : []),
    ...updateLine(),
  );
  if (searching) search.focus();
}

/** On a narrow screen the menu is a drawer; choosing something in it closes it. */
const toggleMenu = () => document.body.classList.toggle("nav-open");
addEventListener("hashchange", () => document.body.classList.remove("nav-open"));

const liveCount = () =>
  app.state.threads.flatMap((thread) => thread.runs).filter((run) => ["queued", "running"].includes(run.status)).length;

function notificationButton() {
  const on = notificationsOn();
  const onclick = async () => {
    await toggleNotifications();
    app.render();
  };
  return h(
    "button.nav-link",
    { onclick, "aria-pressed": String(on) },
    icon("bell"),
    h("span.grow", {}, "Notify me"),
    on && h("span.mute", {}, "on"),
  );
}

function pageLink({ page, label, icon: name }, route) {
  const current = route.page === page && !(page === "chat" && route.id);
  const waiting = app.state.waiting;
  return h(
    "a.nav-link",
    { href: `#/${page}`, "aria-current": current && "page" },
    icon(name),
    h("span.grow", {}, label),
    page === "tasks" && waiting > 0 && h("span.count", { title: "Things that wait for you" }, waiting),
    page === "agents" && liveCount() > 0 && h("span.count.live", { title: "Tasks running or queued" }, liveCount()),
  );
}

/** The coordinator account, in one line: where it is set up and whether it can answer. */
function coordinatorLine() {
  const [account] = accountsIn(COORD);
  const state = account.busy ? "run" : account.auth?.ok || account.local_url ? "ok" : "off";
  return h(
    "a.nav-link",
    { href: "#/connections" },
    h("span.grow", {}, `Coordinator: ${account.name}`),
    h(`span.nav-state.${state}`, {}, STATES[state]),
  );
}
