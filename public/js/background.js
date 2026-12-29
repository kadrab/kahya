import { h, api, app, act, badge, face, fold, accOf, isLive, pending } from "./lib.js";
import { elapsed } from "./agents.js";
import { report } from "./run.js";
import { agentConsole } from "./steps.js";

const TAIL_STEPS = 200;

/**
 * What a chat has running, what waits behind it, what agents left running in their containers, and
 * what ended. Every task is one line that opens to what its agent writes and does.
 */
export async function background(view, open) {
  if (!view.runs.length) return h("p.mute", {}, "This chat has not started a task yet.");
  const [rows, processes] = await Promise.all([
    Promise.all(view.runs.map(async (run) => [run, await taskRow(run, open)])),
    processesOf(view),
  ]);
  const group = (title, belongs) => {
    const found = rows.filter(([run]) => belongs(run));
    return (
      found.length > 0 && [
        h("h2.group", {}, `${title} ${found.length}`),
        h(
          ".card",
          {},
          found.map(([, row]) => row),
        ),
      ]
    );
  };
  return [
    group("Running", isLive),
    group("Needs approval", pending),
    processes.length > 0 && [
      h("h2.group", {}, `Left running in a container ${processes.length}`),
      h(".card", {}, processes.map(processRow)),
    ],
    group("Finished", (run) => !isLive(run) && !pending(run)),
  ];
}

/** The steps of a task are only loaded while its line is open. */
async function taskRow(run, open) {
  const key = `background-${run.id}`;
  let shown = app.opened[key] ?? run.status === "running";
  const task = shown && (await api("/tasks/" + run.id).catch((error) => ({ error: error.message })));
  const row = fold(
    key,
    [face("account", accOf(run.account_id)), h("span.grow", {}, run.title), badge(run)],
    task && h(".run-body", {}, task.error ? h("p.bad", {}, task.error) : flow(task, open)),
    shown,
    "details.run-fold",
  );
  row.addEventListener("toggle", () => {
    if (row.open && !shown) app.render();
    shown = row.open;
  });
  return row;
}

function flow(task, open) {
  const turn = task.turns.at(-1);
  const running = turn.status === "running";
  const stop = act(() => api(`/tasks/${task.id}/cancel`, {}));
  return [
    h(
      ".actions",
      {},
      h(
        "span.mute.grow",
        {},
        accOf(task.account_id).name,
        running && [", for ", h("span", { "data-since": turn.started_at }, elapsed(turn.started_at))],
      ),
      isLive(task) && h("button", { onclick: stop }, "Stop"),
      h("button", { onclick: open(`run:${task.id}`) }, "Open"),
    ),
    fold(`asked-${turn.id}`, "What was asked", h("p.asked", {}, turn.prompt)),
    turn.status === "queued" && h("p.mute", {}, "Starts when the account finishes its current task."),
    (running || turn.events.length > 0) && agentConsole(turn, { place: "background", tail: TAIL_STEPS, running }),
    turn.error && h("p.bad", {}, turn.error),
    turn.report && fold(`report-${turn.id}`, "Report", report(turn.report), true),
  ];
}

async function processesOf(view) {
  const accounts = [...new Set(view.runs.map((run) => run.account_id))].filter(
    (id) => app.state.accounts.find((account) => account.id === id)?.container === "running",
  );
  return (await Promise.all(accounts.map((id) => api(`/accounts/${id}/processes`).catch(() => [])))).flat();
}

const duration = (seconds) => (seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`);

/** One line per process; the whole command opens below it. */
function processRow(process) {
  const stop = act(async () => {
    await api(`/accounts/${process.account_id}/processes/${process.pid}/stop`, {});
    await app.render();
  });
  const about = `${accOf(process.account_id).name}, ${duration(process.seconds)}`;
  return h(
    ".process",
    {},
    fold(
      `process-${process.account_id}-${process.pid}`,
      [h("code.grow", {}, process.command), h("span.mute", {}, about)],
      h("pre", {}, process.command),
      false,
      "details.run-fold",
    ),
    h("button.quiet", { onclick: stop }, "Stop"),
  );
}
