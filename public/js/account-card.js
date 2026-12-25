import { h, api, app, act, menu, time, num, toast, pending, pausedUntil, COORD } from "./lib.js";
import { editAccount, terminal, checkAccount } from "./dialogs.js";
import { showAccount } from "./tasks.js";

const HIGH_USAGE = 80;

export function accountCard(account, area) {
  const isCoordinator = area.id === COORD;
  return h(
    "article.account",
    {},
    h(
      "header",
      {},
      h(".grow", {}, h("h3", {}, account.name), h("p.mute", {}, describe(account, area)), stateBadge(account)),
      primaryAction(account, isCoordinator),
      menu(`acc-${account.id}`, `More actions for ${account.name}`, menuItems(account, isCoordinator)),
    ),
    quota(account),
    !isCoordinator && usage(account),
  );
}

const isReady = (account) => !!(account.auth?.ok || account.local_url);

function describe(account, area) {
  const engine = app.state.engines.find((e) => e.id === account.engine);
  const parts = [engine?.name || account.engine, account.model || "default model"];
  if (area.id !== COORD && area.default_account_id === account.id) parts.push("workspace default");
  return parts.join(", ");
}

function stateBadge(account) {
  const badge = (kind, text) => h(`span.status.${kind}`, {}, text);
  if (account.busy) return badge("run", "Running");
  if (pausedUntil(account)) return badge("wait", `Limit reached, tasks wait until ${time(pausedUntil(account))}`);
  if (account.auth?.ok) return badge("ok", account.auth.detail || "Signed in");
  if (account.local_url) return badge("ok", "Local model, no login needed");
  return account.auth ? badge("bad", "Not signed in") : badge("idle", "Login not checked");
}

function primaryAction(account, isCoordinator) {
  if (!isReady(account)) return h("button.main", { onclick: () => terminal(account, "login") }, "Sign in");
  return !isCoordinator && h("button", { onclick: () => showAccount(account.id) }, "Prompts and output");
}

function menuItems(account, isCoordinator) {
  const running = account.container === "running";
  const toggle = act(async () => {
    await api(`/accounts/${account.id}/${running ? "stop" : "start"}`, {});
    await app.refresh();
  });
  const resume = act(async () => {
    await api(`/accounts/${account.id}/resume`, {});
    await app.refresh();
  });
  return [
    pausedUntil(account) && ["Stop waiting for the limit", resume],
    ["Model and settings", act(() => editAccount(account))],
    ["Refresh login and quota", act(() => checkAccount(account.id))],
    !isCoordinator && !isReady(account) && ["Prompts and output", () => showAccount(account.id)],
    ["Open CLI", () => terminal(account, "cli")],
    isReady(account) && ["Sign in again", () => terminal(account, "login")],
    [running ? "Stop container" : "Start container", toggle],
    ["Delete account", act(() => remove(account))],
  ];
}

/** Asks first, and says what goes with the account. */
async function remove(account) {
  const waiting = app.state.open.filter((task) => task.account_id === account.id && pending(task)).length;
  const lost = waiting
    ? ` ${waiting} ${waiting === 1 ? "task has" : "tasks have"} changes you did not apply; they are lost.`
    : "";
  const question = `Delete "${account.name}"? Its container, its login (the volume) and the copies its tasks worked in are deleted.${lost} What its tasks asked and reported stays in the history. This cannot be undone.`;
  if (!confirm(question)) return;
  await api("/accounts/" + account.id, undefined, "DELETE");
  toast(`${account.name} was deleted.`);
  await app.refresh();
}

function quota({ quota: data, auth }) {
  if (data?.rows?.length) {
    const rows = data.rows.filter((row) => !row.resets || row.resets > Date.now());
    if (rows.length) return h(".quota", {}, rows.map(meter));
    return h("p.mute", {}, "The limits have reset since the last check. Refresh to see the current usage.");
  }
  return data?.note && auth?.ok ? h("p.mute", {}, data.note) : null;
}

function meter(row) {
  const percent = Math.round(row.percent);
  const width = Math.min(100, percent);
  const aria = {
    role: "meter",
    "aria-label": `${row.label} usage`,
    "aria-valuenow": width,
    "aria-valuemin": 0,
    "aria-valuemax": 100,
  };
  return h(
    ".meter",
    {},
    h(".meter-top", {}, h("span", {}, row.label), h("strong", {}, `${percent}%`)),
    h(width >= HIGH_USAGE ? ".bar.high" : ".bar", aria, h("i", { style: `width:${width}%` })),
    row.resets && h("span.mute", {}, `Resets ${time(row.resets)}`),
  );
}

function usage({ usage: { h5, d7 } }) {
  const sum = (period) =>
    `${period.turns} ${period.turns === 1 ? "prompt" : "prompts"}, ${num(period.tin + period.tout)} tokens`;
  const text = d7.turns
    ? `Sent from here in 7 days: ${sum(d7)}. In 5 hours: ${sum(h5)}.`
    : "No tasks sent from here yet.";
  return h("p.mute", {}, text);
}
