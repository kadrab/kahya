import { $, api, app, toast } from "./lib.js";
import { chatPage } from "./chat.js";
import { clientsPage } from "./clients.js";
import { connectLive } from "./live.js";
import { drawNav } from "./nav.js";
import { skillsPage } from "./skills.js";
import { tasksPage } from "./tasks.js";
import { captureView, restoreView } from "./view-state.js";
import { workspacePage } from "./workspace.js";

const PAGES = {
  chat: chatPage,
  tasks: tasksPage,
  workspace: workspacePage,
  skills: skillsPage,
  connections: clientsPage,
};
const REFRESH_DELAY_MS = 250;
const MENU_RETRY_MS = 1500;

let generation = 0;
let shownPage = "";
let timer;

function currentRoute() {
  const [, page, id] = location.hash.split("/");
  return { page: PAGES[page] ? page : "chat", id: id && decodeURIComponent(id) };
}

app.render = async () => {
  if (!app.state) return;
  const current = ++generation;
  const route = currentRoute();
  const key = `${route.page}/${route.id || ""}`;
  const content = await PAGES[route.page](route.id);
  if (current !== generation) return; // a newer render has started
  const samePage = shownPage === key;
  if (samePage && $("details.menu[open]")) return scheduleRefresh(MENU_RETRY_MS); // do not close an open menu
  const view = captureView();
  drawNav(route);
  $("#main").replaceChildren(content);
  shownPage = key;
  restoreView(view, samePage);
};

app.refresh = async () => {
  app.state = await api("/state");
  await app.render();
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

addEventListener("hashchange", () => app.render().catch(report));
addEventListener("click", closeOtherMenus);
connectLive(() => scheduleRefresh());
app.refresh().catch(report);
