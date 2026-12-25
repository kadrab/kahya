import {
  h,
  api,
  app,
  act,
  toast,
  badge,
  select,
  fold,
  draftArea,
  markdown,
  icon,
  go,
  time,
  num,
  workspaces,
  accountsIn,
  wsOf,
  accOf,
  pausedUntil,
} from "./lib.js";
import { splitter } from "./panes.js";
import { pinButton } from "./pins.js";

let filter = "";
export const showAccount = (id) => {
  filter = "account:" + id;
  go("#/tasks");
};

export async function tasksPage(id) {
  const [kind, value] = filter.split(":");
  const [list, task] = await Promise.all([
    api("/tasks" + (filter ? `?${kind}=${encodeURIComponent(value)}` : "")),
    id ? detail(id).catch((e) => h("section.detail", {}, h("p.bad", {}, e.message))) : null,
  ]);
  const options = [
    ["", "All tasks"],
    ...workspaces().flatMap((w) => [
      ["workspace:" + w.id, w.name],
      ...accountsIn(w.id).map((a) => ["account:" + a.id, `${w.name}, ${a.name}`]),
    ]),
  ];
  return h(
    ".tasks-page" + (id ? ".has-detail" : ""),
    {},
    h(
      "section.list",
      { "data-scroll": "list" },
      h(
        "header.list-head",
        {},
        h("h1", {}, "Tasks"),
        select(options, filter, {
          "aria-label": "Filter tasks",
          onchange: (e) => {
            filter = e.target.value;
            app.render();
          },
        }),
      ),
      list.length
        ? list.map((t) => row(t, id))
        : h("p.mute.pad", {}, filter ? "No tasks match this filter." : "No tasks yet. Send the first one from Chat."),
    ),
    splitter("list"),
    task ||
      h("section.detail.empty", {}, h("p.mute", {}, "Pick a task on the left to see its prompt, output and changes.")),
  );
}

const row = (t, current) =>
  h(
    "button.row",
    {
      color: wsOf(t.workspace_id).color,
      "aria-current": String(t.id) === current && "true",
      onclick: () => go("#/tasks/" + t.id),
    },
    h("strong", {}, t.title),
    h("span.mute", {}, `${wsOf(t.workspace_id).name}, ${accOf(t.account_id).name}`),
    badge(t),
  );

async function detail(id) {
  const [task, diff] = await Promise.all([
    api("/tasks/" + id),
    api(`/tasks/${id}/diff`).catch((e) => ({ files: [], error: e.message })),
  ]);
  const account = accOf(task.account_id);
  const live = ["queued", "running"].includes(task.status);
  const frozen = readOnlyReason(task);
  const canAct = !live && !frozen;
  const hasChanges = diff.files.length > 0 && !task.reviews_task_id;
  return h(
    "section.detail",
    { color: wsOf(task.workspace_id).color, "data-scroll": "detail-" + id },
    detailHead(task, live),
    task.turns.map((t) => turn(t, account, task)),
    diff.error && h("p.bad", {}, diff.error),
    hasChanges && changes(id, diff.files),
    hasChanges && canAct && !task.applied_at && approval(task, diff),
    task.applied_at && canAct && applied(task),
    canAct && followUp(id, account),
    frozen && h("p.mute", {}, frozen),
  );
}

/** Why nothing more can be done with a task, or nothing when it can still be worked on. */
function readOnlyReason(task) {
  if (app.state.removedProjects.some((project) => project.id === task.project_id))
    return "The project was removed from this workspace, so this task can only be read.";
  if (app.state.removedAccounts.some((account) => account.id === task.account_id))
    return "The account of this task was deleted with its copies, so this task can only be read.";
  return "";
}

function detailHead(task, live) {
  const stop = act(() => api(`/tasks/${task.id}/cancel`, {}));
  const project = [...app.state.projects, ...app.state.removedProjects].find((p) => p.id === task.project_id);
  return h(
    "header.detail-head",
    {},
    h(
      ".detail-title",
      {},
      h("h1", {}, task.title),
      live && h("button", { onclick: stop }, "Stop"),
      pinButton("task", task.id),
      h("button.quiet.square", { "aria-label": "Back to the list", onclick: () => go("#/tasks") }, icon("close")),
    ),
    h(
      "dl.facts",
      {},
      fact("Status", badge(task)),
      fact("Workspace", h("span.area", {}, h("i.swatch"), wsOf(task.workspace_id).name)),
      fact("Account", accOf(task.account_id).name),
      fact("Project", project?.name || "None"),
      fact("Sent by", sender(task)),
      task.profile && fact("Works as", app.state.profiles.find((p) => p.id === task.profile)?.name || task.profile),
      task.skills.length > 0 && fact("Skills", task.skills.join(", ")),
      task.reviews_task_id && fact("Reviews", taskLink(task.reviews_task_id)),
      task.reviews.length > 0 &&
        fact(
          "Reviewed in",
          task.reviews.map((review) => taskLink(review.id)),
        ),
      task.reason && fact("Why this account", task.reason),
    ),
  );
}

function sender({ source, client_id: clientId }) {
  if (source === "client") return app.state.clients.find((c) => c.id === clientId)?.name || clientId;
  return { user: "You", coordinator: "Coordinator" }[source];
}

function approval(task, { tree, files: { length: count } }) {
  const apply = act(async () => {
    const { files } = await api(`/tasks/${task.id}/apply`, { tree }).catch((error) => {
      app.render(); // the changes may be newer than what is on screen
      throw error;
    });
    toast(`${files} ${files === 1 ? "file" : "files"} applied to the project. Nothing was committed.`);
  });
  const dismiss = act(async () => {
    await api(`/tasks/${task.id}/close`, {});
    toast("Removed from the approval list. The changes are kept here.");
  });
  const note = ` Not in your project yet${task.closed_at ? "; removed from the approval list" : ""}.`;
  return h(
    ".approve",
    {},
    h("p", {}, h("strong", {}, `${count} ${count === 1 ? "file" : "files"} changed.`), note),
    reviewButton(task),
    !task.closed_at && h("button", { onclick: dismiss }, "Dismiss"),
    h("button.main", { onclick: apply }, "Apply to project"),
  );
}

function applied(task) {
  const undo = act(async () => {
    await api(`/tasks/${task.id}/undo`, {});
    toast("The changes were taken out of the project. They are kept here.");
  });
  return h(
    ".approve",
    {},
    h("p", {}, h("strong", {}, "Applied to the project."), " Undo works as long as the same lines have not changed."),
    h("button", { onclick: undo }, "Undo"),
  );
}

const taskLink = (id) => h("button.link", { onclick: () => go("#/tasks/" + id) }, `Task ${id}`);

/** Another account of the workspace looks at the changes; with several, the user picks one. */
function reviewButton(task) {
  const others = accountsIn(task.workspace_id).filter((account) => account.id !== task.account_id);
  if (!others.length) return null;
  const start = (account) =>
    act(async () => {
      const review = await api(`/tasks/${task.id}/review`, { account: account.id });
      toast(`${account.name} reviews the changes in task ${review.id}.`);
      await app.refresh();
    });
  if (others.length === 1) return h("button", { onclick: start(others[0]) }, `Review with ${others[0].name}`);
  const choose = (event) => {
    const account = others.find(({ id }) => id === event.target.value);
    event.target.value = "";
    return start(account)();
  };
  return select([["", "Review with…"], ...others.map(({ id, name }) => [id, name])], "", {
    "aria-label": "Review with another account",
    onchange: choose,
  });
}

function followUp(id, account) {
  const key = "task-" + id;
  const placeholder = `Continue with ${account.name} in the same context`;
  const area = draftArea(key, { rows: 2, placeholder, "aria-label": "Follow-up message" });
  const send = act(async () => {
    await api(`/tasks/${id}/continue`, { prompt: area.value });
    app.drafts[key] = area.value = "";
  });
  return h(".follow", {}, area, h("button", { onclick: send }, "Continue"));
}

const fact = (k, v) => h("div", {}, h("dt", {}, k), h("dd", {}, v));

/** What an agent with a profile, such as research, hands over is its reply; the report block only sums it up. */
const answerOf = (output) => output.replace(/<REPORT>[\s\S]*?(<\/REPORT>|$)/g, "").trim();

const findings = (r, task) => {
  const answer = task.profile && r.status !== "running" ? answerOf(r.output) : "";
  return answer && h("section.findings", {}, markdown(answer));
};

function turn(r, a, task) {
  const facts = [
    time(r.created_at),
    r.model || "default model",
    r.tokens_in + r.tokens_out > 0 && `${num(r.tokens_in)} tokens in, ${num(r.tokens_out)} out`,
  ]
    .filter(Boolean)
    .join(", ");
  return h(
    "article.turn",
    {},
    h(".ask", {}, h("p", {}, r.prompt)),
    h(
      ".answer",
      {},
      h("p.mute", {}, `${a.name}, ${facts}`),
      r.error && h("pre.bad", {}, r.error),
      findings(r, task),
      r.report && report(r.report),
      r.check_status && check(r),
      r.events.length > 0 &&
        fold(
          "out-" + r.id,
          outputTitle(r),
          h("pre", { "data-turn": r.id, "data-scroll": "out-" + r.id }, r.events.map(eventLine)),
          r.status === "running",
        ),
      r.status === "running" && !r.events.length && h("pre", { "data-turn": r.id }),
      r.status === "queued" && h("p.mute", {}, queueNote(a)),
    ),
  );
}
function outputTitle({ events: { length: shown }, event_count: total }) {
  if (total > shown) return `Output, last ${shown} of ${total} steps`;
  return `Full output, ${total} ${total === 1 ? "step" : "steps"}`;
}
const queueNote = (account) =>
  pausedUntil(account)
    ? `The account reached its usage limit. Starts about ${time(pausedUntil(account))}.`
    : "Starts when the account finishes its current task.";

/** Run by Kahya itself, so it does not depend on what the agent says. */
const check = ({ id, check_status: result, check_output: output }) =>
  h(
    ".check",
    {},
    h(`span.status.${result === "passed" ? "ok" : "bad"}`, {}, `Check ${result}, run by Kahya`),
    output &&
      fold("check-" + id, "Check output", h("pre", { "data-scroll": "check-" + id }, output), result === "failed"),
  );

export const eventLine = (e) =>
  h("span." + ({ tool: "tool", error: "bad", log: "mute" }[e.kind] || "text"), {}, e.text + "\n");

const NAME = "Title"; // already shown as the name of the task
const LABELS = [NAME, "Status", "Changes", "Tests", "Open items"];
export function report(text) {
  const found = [];
  for (const l of text.split("\n")) {
    const m = /^\s*\**([^:*]+)\**:\**\s*(.*)/.exec(l),
      k = m && LABELS.find((x) => x === m[1].trim());
    if (k) found.push([k, m[2]]);
    else if (found.length) found.at(-1)[1] += "\n" + l;
  }
  if (!found.length) return markdown(text);
  return h(
    "dl.report",
    {},
    found
      .filter(([k]) => k !== NAME)
      .map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, markdown(v.trim() || "Not stated")))),
  );
}

function changes(id, files) {
  return h(
    "section.changes",
    {},
    h("h2", {}, "Changes"),
    files.map((f) =>
      fold(
        `diff-${id}-${f.file}`,
        [h("span.file", {}, f.file), h("span.add", {}, "+" + f.add), h("span.del", {}, "−" + f.del)],
        fileDiff(f),
        files.length <= 3,
      ),
    ),
  );
}

const LINE_CLASS = { "+": ".add", "-": ".del", "@": ".mute" };
function fileDiff({ patch, binary, truncated }) {
  if (binary) return h("p.mute", {}, "Binary file; the content is not shown.");
  if (!patch) return h("p.mute", {}, truncated ? "Too long to show here." : "No text changes.");
  return [
    h(
      "pre.diff",
      {},
      patch.split("\n").map((line) => h("span" + (LINE_CLASS[line[0]] || ""), {}, line + "\n")),
    ),
    truncated && h("p.mute", {}, "The rest of this file is hidden because it is too long."),
  ];
}
