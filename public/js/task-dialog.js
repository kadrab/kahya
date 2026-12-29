import { $, h, api, badge, fold, go, icon, time, wsOf, accOf, isLive, threadOf } from "./lib.js";
import { counts, fileChanges } from "./file-changes.js";
import { approvalOf, checksOf, loadRun, nextStep, report } from "./run.js";
import { agentConsole } from "./steps.js";

const dlg = $("#dlg");
const OPEN_LINES = 1500; // files are open from the start until this many changed lines are on screen
let shown = null; // the task in the dialog, and the state it was drawn in

const stateOf = ({ status, updated_at: at, applied_at: applied, closed_at: closed, turns, reviews }) =>
  JSON.stringify([status, at, applied, closed, turns.length, reviews.length]);

/**
 * A task over the page the user is on: what the agent reports, every changed line, and what can be
 * done with it. Nobody has to leave a list to work through it.
 */
export async function openTask(id, onClose = () => {}) {
  const run = await loadRun(id);
  if (dlg.open) return;
  draw(run);
  const leave = () => dlg.close();
  addEventListener("hashchange", leave, { once: true });
  dlg.addEventListener(
    "close",
    () => {
      removeEventListener("hashchange", leave);
      shown = null;
      dlg.className = "";
      onClose();
    },
    { once: true },
  );
  dlg.showModal();
}

/** Called when something changed on the server. What the user reads or types is kept. */
export async function refreshTask() {
  if (!shown) return;
  const { id, state } = shown;
  const task = await api("/tasks/" + id);
  if (shown?.id !== id || stateOf(task) === state) return;
  const run = await loadRun(id);
  if (shown?.id !== id) return;
  const key = dlg.contains(document.activeElement) && document.activeElement.dataset.key;
  const top = $(".task-main").scrollTop;
  draw(run);
  $(".task-main").scrollTop = top;
  if (key) dlg.querySelector(`[data-key="${key}"]`)?.focus();
}

function draw(run) {
  const { task, diff } = run;
  shown = { id: task.id, state: stateOf(task) };
  let lines = 0;
  const files = diff.files.map((file) => {
    lines += file.add + file.del;
    return { file, section: fileChanges(task.id, file, lines <= OPEN_LINES) };
  });
  dlg.className = "task-view";
  dlg.style.setProperty("--c", wsOf(task.workspace_id).color);
  dlg.replaceChildren(
    head(task),
    h(
      `.task-columns${files.length ? "" : ".alone"}`,
      {},
      h(".task-main", { tabindex: "-1" }, story(task), changesOf(run, files)),
      files.length > 0 && fileList(files),
    ),
    h("footer.task-foot", {}, approvalOf(run), nextStep(task, accOf(task.account_id), isLive(task))),
  );
}

function head(task) {
  const thread = task.thread_id && threadOf(task.thread_id);
  const about = [`Task ${task.id}`, wsOf(task.workspace_id).name, accOf(task.account_id).name, time(task.updated_at)];
  return h(
    "header.task-head",
    {},
    h(".grow", {}, h("h2", {}, task.title), h("p.mute", {}, about.join(", "))),
    badge(task),
    thread && h("button.quiet", { onclick: () => go(`#/chat/${thread.id}/${task.id}`) }, "Open in its chat"),
    h("button.quiet.square", { "aria-label": "Close", onclick: () => dlg.close() }, icon("close")),
  );
}

/** What the agent says about its work; the steps it took are there for whoever wants them. */
function story(task) {
  const turn = task.turns.at(-1);
  const running = turn.status === "running";
  return h(
    "section.task-story",
    {},
    turn.error && h("p.bad", {}, turn.error),
    turn.report && fold(`told-${turn.id}`, "What the agent reports", report(turn.report), true),
    checksOf(turn),
    (running || turn.events.length > 0) &&
      fold(`steps-${turn.id}`, "What the agent did", agentConsole(turn, { place: "dialog", running }), running),
    fold(`brief-${turn.id}`, "The brief it worked from", h("p.asked", {}, turn.prompt)),
  );
}

function changesOf({ task, diff }, files) {
  if (diff.error) return h("p.bad", {}, diff.error);
  if (files.length)
    return h(
      ".file-diffs",
      {},
      files.map(({ section }) => section),
    );
  return h("p.mute", {}, isLive(task) ? "Nothing changed yet." : "This run changed no files.");
}

function fileList(files) {
  const show = (section) => () => {
    section.open = true;
    section.scrollIntoView({ block: "start" });
  };
  const row = ({ file, section }) => {
    const cut = file.file.lastIndexOf("/") + 1;
    return h(
      "button.file-link",
      { title: file.file, onclick: show(section) },
      h("span.name", {}, file.file.slice(cut)),
      h("span.mute.grow", {}, file.file.slice(0, Math.max(0, cut - 1))),
      counts(file),
    );
  };
  return h(
    "nav.task-files",
    { "aria-label": "Changed files" },
    h("h3.group", {}, `${files.length} changed ${files.length === 1 ? "file" : "files"}`),
    files.map(row),
  );
}
