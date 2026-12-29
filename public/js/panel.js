import { h, api, app, icon, select, accOf, isLive } from "./lib.js";
import { background } from "./background.js";
import { files } from "./files.js";
import { layoutOption, setLayoutOption } from "./panes.js";
import { loadRun, runChanges, runChat } from "./run.js";
import { shell } from "./shell.js";
import { approvalCard, decisionCard, jobCard } from "./tasks.js";
import { messagingPanel } from "./telegram.js";

const KEY = "kahya-panels";
const KEPT = 60; // chats whose open tabs are remembered
const KINDS = {
  background: { label: "Background tasks", icon: "layers" },
  foryou: { label: "For you", icon: "bell" },
  messaging: { label: "Messaging", icon: "plane" },
  changes: { label: "Changes", icon: "changes", ofRun: true },
  files: { label: "Files", icon: "folder", ofRun: true },
  terminal: { label: "Terminal", icon: "terminal", ofRun: true },
  run: { icon: "chat", ofRun: true },
};

/** Per chat: which tabs are open and which one is shown. Kept across reloads. */
const saved = read();
const shownPart = {}; // the task the address last asked for, so it opens once and not on every redraw
const chosenRun = {}; // per chat: the task whose container the next tab opens in

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}

function keep() {
  const ids = Object.keys(saved);
  ids.slice(0, Math.max(0, ids.length - KEPT)).forEach((id) => delete saved[id]);
  localStorage.setItem(KEY, JSON.stringify(saved));
}

const parse = (tab) => {
  const [kind, ref] = tab.split(":");
  return { kind, id: ref ? Number(ref) : null };
};

/** The tabs of a chat, without those of tasks that are gone. A task named in the address opens once. */
function tabsOf(view, part) {
  const newest = view.card_id && view.runs.at(-1)?.id;
  const first = [newest && `run:${newest}`, view.runs.length && "background"].filter(Boolean);
  const state = (saved[view.id] ||= { open: first, active: first[0] || null });
  const known = (tab) => !KINDS[parse(tab).kind].ofRun || view.runs.some((run) => run.id === parse(tab).id);
  state.open = state.open.filter(known);
  if (part && shownPart[view.id] !== part && view.runs.some((run) => String(run.id) === part))
    show(state, `run:${part}`);
  shownPart[view.id] = part;
  if (newest) followWork(state, newest);
  if (!state.open.includes(state.active)) state.active = null;
  return state;
}

/** In a chat about one piece of work, what the coordinator and an agent say to each other opens when it begins. */
function followWork(state, run) {
  if (state.newest === run) return;
  const reading = state.active && !["run", "background"].includes(parse(state.active).kind);
  const tab = `run:${run}`;
  if (!reading) return void show(Object.assign(state, { newest: run }), tab);
  state.newest = run;
  if (!state.open.includes(tab)) state.open.push(tab);
  keep();
}

function show(state, tab) {
  if (!state.open.includes(tab)) state.open.push(tab);
  state.active = tab;
  keep();
}

function shut(state, tab) {
  state.open = state.open.filter((item) => item !== tab);
  if (state.active === tab) state.active = state.open.at(-1) ?? null;
  keep();
}

const titleOf = (view, tab) => {
  const { kind, id } = parse(tab);
  const run = view.runs.find((item) => item.id === id);
  if (kind === "run") return run.title;
  return run && view.runs.length > 1 ? `${KINDS[kind].label}, ${accOf(run.account_id).name}` : KINDS[kind].label;
};

/**
 * The panel beside a chat. Nothing is open in it by itself: the user opens what they need as a tab,
 * closes it again, and can have several at once. Files, a terminal and the changes open for one
 * task, in the container of the account that ran it.
 */
export async function panel(view, part, hide) {
  const state = tabsOf(view, part);
  const act1 = (change) => () => {
    change();
    app.render();
  };
  const tab = (id) =>
    h(
      `.tab${id === state.active ? ".on" : ""}`,
      {},
      h(
        "button",
        {
          role: "tab",
          "aria-selected": String(id === state.active),
          title: titleOf(view, id),
          onclick: act1(() => show(state, id)),
        },
        icon(KINDS[parse(id).kind].icon),
        h("span", {}, titleOf(view, id)),
      ),
      h(
        "button.quiet.square",
        { "aria-label": `Close ${titleOf(view, id)}`, onclick: act1(() => shut(state, id)) },
        icon("close"),
      ),
    );
  const wide = layoutOption("railWide");
  const arrange = (name, value) => act1(() => setLayoutOption(name, value));
  return h(
    "aside.panel",
    { "aria-label": "Side panel" },
    h(
      ".tabs",
      { role: "tablist" },
      state.open.map(tab),
      h(
        `button.quiet.square${state.active ? "" : ".on"}`,
        {
          "aria-label": "Open something else in the panel",
          title: "Open in the panel",
          onclick: act1(() => (state.active = null)),
        },
        icon("plus"),
      ),
      h("span.grow"),
      h(
        "button.quiet.square",
        {
          "aria-label": wide ? "Show the chat again" : "Use the whole window",
          title: wide ? "Show the chat again" : "Use the whole window",
          onclick: arrange("railWide", !wide),
        },
        icon("expand"),
      ),
      h(
        "button.quiet.square",
        { "aria-label": "Hide the panel", title: "Hide the panel", onclick: hide },
        icon("side"),
      ),
    ),
    h(".panel-body", { "data-scroll": `panel-${view.id}-${state.active}` }, await body(view, state)),
  );
}

async function body(view, state) {
  if (!state.active) return launcher(view, state);
  const { kind, id } = parse(state.active);
  const open = (tab) => () => {
    show(state, tab);
    app.render();
  };
  if (kind === "background") return background(view, open);
  if (kind === "foryou") return forYou(view);
  if (kind === "messaging") return messagingPanel(view);
  if (kind === "terminal") return terminal(view, id);
  if (kind === "files") return files(id);
  const data = await loadRun(id).catch((error) => ({ error: error.message }));
  if (data.error) return h("p.bad", {}, data.error);
  return kind === "changes" ? [containerNote(view, id), runChanges(data)] : runChat(data);
}

const containerNote = (view, id) => {
  const run = view.runs.find((item) => item.id === id);
  return h("p.mute", {}, `${accOf(run.account_id).name}, ${run.title}`);
};

/** What can be opened. Files, a terminal and the changes belong to one task, chosen above the list. */
function launcher(view, state) {
  const runs = view.runs;
  if (!runs.some((run) => run.id === chosenRun[view.id])) chosenRun[view.id] = runs.at(-1)?.id;
  const run = runs.find((item) => item.id === chosenRun[view.id]);
  const choice = (kind, meta) => {
    const tab = KINDS[kind].ofRun ? `${kind}:${run?.id}` : kind;
    const open = () => {
      show(state, tab);
      app.render();
    };
    return h(
      "button.choice",
      { onclick: open, disabled: KINDS[kind].ofRun && !run },
      icon(KINDS[kind].icon),
      h("span", {}, KINDS[kind].label),
      meta && h("span.mute", {}, meta),
    );
  };
  const live = runs.filter(isLive).length;
  return h(
    ".launcher",
    {},
    run &&
      h(
        "label.pick",
        {},
        "Open in the container of",
        select(
          runs.map((item) => [String(item.id), `${accOf(item.account_id).name}, ${item.title}`]),
          String(run.id),
          {
            "data-hold": true,
            onchange: (event) => ((chosenRun[view.id] = Number(event.target.value)), event.target.blur(), app.render()),
          },
        ),
      ),
    choice("changes", run?.changed ? `${run.changed} ${run.changed === 1 ? "file" : "files"}` : ""),
    choice("files"),
    choice("terminal"),
    choice("background", live ? `${live} running` : ""),
    choice("foryou"),
    choice("messaging"),
    !run && h("p.mute", {}, "Files, a terminal and changes open here once this chat has started a task."),
  );
}

async function forYou(view) {
  const inbox = await api("/inbox");
  const mine = (item) => item.thread_id === view.id;
  const items = [
    inbox.decisions.filter(mine).map(decisionCard),
    inbox.jobs.filter(mine).map(jobCard),
    inbox.approvals.filter(mine).map(approvalCard),
  ].flat();
  return items.length ? items : h("p.mute", {}, "Nothing in this chat waits for you.");
}

function terminal(view, id) {
  const run = view.runs.find((item) => item.id === id);
  const account = accOf(run.account_id);
  const again = () => {
    shell(account, id, true);
    app.render();
  };
  return [
    h("p.mute", {}, `A shell in the container of ${account.name}, in the folder of "${run.title}".`),
    shell(account, id),
    h(
      ".actions",
      {},
      h("button", { onclick: again }, "New shell"),
      h("span.mute", {}, "What you change here shows up under Changes, like the agent's own edits."),
    ),
  ];
}
