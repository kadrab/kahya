import { $, h, app, icon, workspaces, accountsIn, wsOf, coordinator, pending, COORD } from "./lib.js";
import { newWorkspace } from "./dialogs.js";
import { notificationsOn, showWaiting, toggleNotifications } from "./notifications.js";

const RECENT_CHATS = 6;
const LINKS = [
  { page: "chat", label: "Chat", icon: "chat" },
  { page: "agents", label: "Agents", icon: "grid" },
  { page: "tasks", label: "Tasks", icon: "tasks" },
  { page: "history", label: "History", icon: "clock" },
  { page: "telegram", label: "Telegram", icon: "plane" },
  { page: "skills", label: "Skills", icon: "book" },
  { page: "connections", label: "Connections", icon: "link" },
];
const STATES = { run: "running", ok: "ready", off: "sign in" };

export function drawNav(route) {
  const waiting = waitingCount();
  showWaiting(waiting);
  const addArea = { "aria-label": "New workspace", title: "New workspace", onclick: newWorkspace };
  $("#nav").replaceChildren(
    h("a.brand", { href: "#/chat" }, icon("key"), "Kahya"),
    h(
      ".nav-group",
      {},
      LINKS.map((link) => pageLink(link, route, waiting)),
      notificationButton(),
    ),
    recentChats(route),
    h(
      ".nav-group.areas",
      { "data-scroll": "areas" },
      h(".nav-title", {}, h("span.grow", {}, "Workspaces"), h("button.quiet.square", addArea, icon("plus"))),
      workspaces().map((area) =>
        areaLink(area, `#/workspace/${area.id}`, route.page === "workspace" && route.id === area.id),
      ),
    ),
    ...(coordinator() ? [h(".nav-group.coord", {}, areaLink(wsOf(COORD), "#/connections", false))] : []),
  );
}

const waitingCount = () => app.state.open.filter(pending).length;
const liveCount = () => app.state.open.length - waitingCount();

/** The latest conversations by name, as a shortcut into the history. */
function recentChats(route) {
  const chats = app.state.chats.slice(0, RECENT_CHATS);
  if (!chats.length) return null;
  return h(
    ".nav-group.chats",
    {},
    h(".nav-title", {}, "Recent chats"),
    chats.map((chat) =>
      h(
        "a.nav-chat",
        {
          href: `#/history/${chat.id}`,
          color: wsOf(chat.workspace_id).color,
          title: chat.title,
          "aria-current": route.page === "history" && route.id === String(chat.id) && "page",
        },
        h("i.swatch"),
        h("span.grow", {}, chat.title),
      ),
    ),
  );
}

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

function pageLink({ page, label, icon: name }, route, waiting) {
  return h(
    "a.nav-link",
    { href: `#/${page}`, "aria-current": route.page === page && "page" },
    icon(name),
    h("span.grow", {}, label),
    page === "tasks" && waiting > 0 && h("span.count", { title: "Tasks that need approval" }, waiting),
    page === "agents" && liveCount() > 0 && h("span.count.live", { title: "Tasks running or queued" }, liveCount()),
  );
}

const areaLink = (area, href, current) =>
  h(
    "a.nav-area",
    { href, color: area.color, "aria-current": current && "page" },
    h("strong", {}, h("i.swatch"), area.name),
    accountsIn(area.id).map(accountLine),
  );

function accountLine(account) {
  const state = account.busy ? "run" : account.auth?.ok || account.local_url ? "ok" : "off";
  return h("span.nav-acc", {}, h("span.grow", {}, account.name), h(`span.nav-state.${state}`, {}, STATES[state]));
}
