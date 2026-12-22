import { $, h, app, icon, workspaces, accountsIn, wsOf, coordinator, COORD } from "./lib.js";
import { newWorkspace } from "./dialogs.js";

const LINKS = [
  { page: "chat", label: "Chat", icon: "chat" },
  { page: "tasks", label: "Tasks", icon: "tasks" },
  { page: "skills", label: "Skills", icon: "book" },
  { page: "connections", label: "Connections", icon: "link" },
];
const STATES = { run: "running", ok: "ready", off: "sign in" };

export function drawNav(route) {
  const addArea = { "aria-label": "New workspace", title: "New workspace", onclick: newWorkspace };
  $("#nav").replaceChildren(
    h("a.brand", { href: "#/chat" }, icon("key"), "Kahya"),
    h(
      ".nav-group",
      {},
      LINKS.map((link) => pageLink(link, route)),
    ),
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

function pageLink({ page, label, icon: name }, route) {
  const waiting = page === "tasks" ? app.state.open.filter((task) => task.status === "done").length : 0;
  return h(
    "a.nav-link",
    { href: `#/${page}`, "aria-current": route.page === page && "page" },
    icon(name),
    h("span.grow", {}, label),
    waiting > 0 && h("span.count", { title: "Tasks that need approval" }, waiting),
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
