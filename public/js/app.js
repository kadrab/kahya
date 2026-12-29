import { $, api, app, toast } from "./lib.js";
import { agentsPage, elapsed } from "./agents.js";
import { appearancePage, applyTheme } from "./appearance.js";
import { archivePage } from "./archive.js";
import { boardPage } from "./board.js";
import { chatPage } from "./chat.js";
import { clientsPage } from "./clients.js";
import { historyPage } from "./history.js";
import { connectLive } from "./live.js";
import { drawNav } from "./nav.js";
import { notificationsPage } from "./notifications-page.js";
import { applyLayout, splitter } from "./panes.js";
import { skillsPage } from "./skills.js";
import { refreshTask } from "./task-dialog.js";
import { tasksPage } from "./tasks.js";
import { messagingPage } from "./telegram.js";
import { captureView, restoreView } from "./view-state.js";
import { workspacePage } from "./workspace.js";

const PAGES = {
  chat: chatPage,
  agents: agentsPage,
  tasks: tasksPage,
  board: boardPage,
  history: historyPage,
  messaging: messagingPage,
  notifications: notificationsPage,
  archive: archivePage,
  workspace: workspacePage,
  skills: skillsPage,
  connections: clientsPage,
  appearance: appearancePage,
};
const REFRESH_DELAY_MS = 250;
const MENU_RETRY_MS = 1500;

let generation = 0;
let shownPage = "";
let timer;

function currentRoute() {
  // Links from before other messaging tools were thought of name Telegram.
  const [, page, id, part] = location.hash.replace("#/telegram", "#/messaging").split("/");
  return { page: PAGES[page] ? page : "chat", id: id && decodeURIComponent(id), part };
}

app.render = async () => {
  if (!app.state) return;
  const current = ++generation;
  const route = currentRoute();
  const key = `${route.page}/${route.id || ""}/${route.part || ""}`;
  const content = await PAGES[route.page](route.id, route.part);
  if (current !== generation) return; // a newer render has started
  const samePage = shownPage === key;
  // Do not close an open menu, or a list the user is choosing from while messages keep arriving.
  if (samePage && $("details.menu[open], [data-hold]:focus, .xterm:focus-within"))
    return scheduleRefresh(MENU_RETRY_MS);
  const view = captureView();
  drawNav(route);
  $("#main").replaceChildren(content);
  shownPage = key;
  restoreView(view, samePage);
};

app.refresh = async () => {
  app.state = await api("/state");
  applyTheme(app.state.theme);
  await Promise.all([app.render(), refreshTask()]);
};

const report = (error) => toast(error.message);
function scheduleRefresh(delay = REFRESH_DELAY_MS) {
  clearTimeout(timer);
  timer = setTimeout(() => app.refresh().catch(report), delay);
}

function closeOtherMenus({ target }) {
  document.querySelectorAll("details.menu[open]").forEach((menu) => {
    if (!menu.contains(target)) menu.open = false;
  });
}

/** Running times count up between two redraws. */
function tick() {
  document.querySelectorAll("[data-since]").forEach((element) => {
    element.textContent = elapsed(Number(element.dataset.since));
  });
}

applyLayout();
document.body.append(splitter("nav"));
setInterval(tick, 1000);
addEventListener("hashchange", () => app.render().catch(report));
addEventListener("click", closeOtherMenus);
connectLive(() => scheduleRefresh());
app.refresh().catch(report);
