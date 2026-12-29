import { h, api, app, act, toast, badge, time, wsOf, accOf, pausedUntil, pending } from "./lib.js";
import { inSavedOrder, reorderable } from "./panes.js";
import { agentConsole } from "./steps.js";
import { openTask } from "./task-dialog.js";

const TAIL_STEPS = 120;
const cancel = (id) => api(`/tasks/${id}/cancel`, {});
const open = (id) => act(() => openTask(id));

/** Every agent at once: what it runs, live, and what waits behind it. Tiles can be dragged into order. */
export async function agentsPage() {
  const { agents, recent } = await api("/fleet");
  const running = agents.filter((agent) => agent.running);
  const queued = agents.flatMap((agent) => agent.queued);
  const waiting = app.state.open.filter(pending);
  const live = [...running.map((agent) => agent.running), ...queued];
  const stopAll = act(async () => {
    await Promise.all(live.map((task) => cancel(task.id)));
    toast(`Stopped ${live.length} ${live.length === 1 ? "task" : "tasks"}.`);
  });
  const item = reorderable("agentOrder", () => app.render());
  return h(
    ".page.agents",
    { "data-scroll": "agents" },
    h("header.page-head", {}, h("h1", {}, "Agents"), live.length > 0 && h("button", { onclick: stopAll }, "Stop all")),
    h(
      "dl.counters",
      {},
      counter("Running", running.length),
      counter("Queued", queued.length),
      counter("Need approval", waiting.length),
      counter("Agents", agents.length),
    ),
    agents.length
      ? h(
          ".fleet",
          {},
          inSavedOrder("agentOrder", agents).map((agent) => tile(agent, item(agent.id))),
        )
      : h("p.mute", {}, "No agents yet. Add an account to a workspace and it shows up here."),
    recent.length > 0 && h("section.block", {}, h(".block-head", {}, h("h2", {}, "Finished lately")), recent.map(row)),
  );
}

const counter = (label, value) => h("div", {}, h("dt", {}, label), h("dd", {}, String(value)));

function tile(agent, dragging) {
  const area = wsOf(agent.workspace_id);
  const account = accOf(agent.id);
  return h(
    "article.agent" + (agent.running ? ".busy" : ""),
    { color: area.color, ...dragging },
    h(
      "header",
      {},
      h(
        ".grow",
        {},
        h("h3", {}, agent.name),
        h("p.mute", {}, [area.name, agent.model || agent.engine].filter(Boolean).join(", ")),
      ),
      state(agent, account),
    ),
    agent.running ? current(agent.running) : h("p.mute", {}, idleNote(agent, account)),
    agent.queued.length > 0 && queue(agent.queued),
  );
}

function state(agent, account) {
  if (agent.running) return h("span.status.run", {}, "Running");
  if (pausedUntil(agent)) return h("span.status.bad", {}, "Limit reached");
  if (agent.queued.length) return h("span.status.wait", {}, "Starting");
  const signedIn = account.auth?.ok || account.local_url;
  return h(`span.status.${signedIn ? "idle" : "bad"}`, {}, signedIn ? "Idle" : "Sign in");
}

const idleNote = (agent, account) =>
  pausedUntil(agent)
    ? `Waits for its usage limit, until about ${time(pausedUntil(agent))}.`
    : account.auth?.ok || account.local_url
      ? "Nothing to do."
      : "Open its workspace and sign in before it can work.";

function current(task) {
  return h(
    ".now",
    {},
    h("button.link.title", { onclick: open(task.id) }, task.title),
    h(
      "p.mute",
      {},
      task.profile && h("span.tag", {}, task.profile),
      "Running for ",
      h("span", { "data-since": task.started_at }, elapsed(task.started_at)),
    ),
    agentConsole({ id: task.turn_id, events: task.events }, { place: "agent", tail: TAIL_STEPS, running: true }),
    h(
      ".actions",
      {},
      h("button", { onclick: act(() => cancel(task.id)) }, "Stop"),
      h("button", { onclick: open(task.id) }, "Open"),
    ),
  );
}

const queue = (tasks) =>
  h(
    "ol.queue",
    { "aria-label": "Waiting behind it" },
    tasks.map((task) =>
      h(
        "li",
        {},
        h("button.link.grow", { onclick: open(task.id) }, task.title),
        h("button.quiet", { onclick: act(() => cancel(task.id)) }, "Remove"),
      ),
    ),
  );

const row = (task) =>
  h(
    "button.row",
    { color: wsOf(task.workspace_id).color, onclick: open(task.id) },
    h("strong", {}, task.title),
    h("span.mute", {}, `${wsOf(task.workspace_id).name}, ${accOf(task.account_id).name}, ${time(task.updated_at)}`),
    badge(task),
  );

export function elapsed(since) {
  const seconds = Math.max(0, Math.round((Date.now() - since) / 1000));
  const pad = (value) => String(value).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(seconds % 60)}`
    : `${minutes}:${pad(seconds % 60)}`;
}
