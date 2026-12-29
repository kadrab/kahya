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
  go,
  time,
  num,
  accountsIn,
  accOf,
  face,
  pausedUntil,
  coordinator,
  threadOf,
} from "./lib.js";
import { fileChanges } from "./file-changes.js";
import { modelPicker } from "./models.js";
import { agentConsole } from "./steps.js";
import { discuss } from "./talk-about.js";

/** One task with its diff, as the page needs it. A missing copy is not an error: the task can still be read. */
export const loadRun = async (id) => {
  const [task, diff] = await Promise.all([
    api("/tasks/" + id),
    api(`/tasks/${id}/diff`).catch((error) => ({ files: [], error: error.message })),
  ]);
  return { task, diff };
};

/**
 * The chat of one task: what it was asked, what the agent wrote and did, its report, and below that
 * what is left for the user to do with it.
 */
export function runChat({ task, diff }, { withChanges = true } = {}) {
  const account = accOf(task.account_id);
  const live = ["queued", "running"].includes(task.status);
  return [
    runHead(task, live),
    task.turns.map((t) => turn(t, account, task)),
    withChanges ? runChanges({ task, diff }, true) : approvalOf({ task, diff }),
    nextStep(task, account, live),
  ];
}

/** What the user can do with a task that ended, or why not. */
export function nextStep(task, account, live) {
  if (live)
    return h("p.mute", {}, `You can write to ${account.name} when this run has finished. Until then you can stop it.`);
  const frozen = readOnlyReason(task);
  if (frozen) return h("p.mute", {}, frozen);
  return hasCoordinator(task) ? askInChat(task) : followUp(task, account);
}

/** Its chat is one with the coordinator, who hands corrections to the agents; otherwise the user writes to the agent. */
const hasCoordinator = ({ thread_id: id }) =>
  !!coordinator() && ["coordinator", "telegram"].includes(threadOf(id)?.kind);

const askInChat = (task) =>
  h(
    ".ask-in-chat",
    {},
    h("p.mute", {}, "Not what you wanted? Tell the coordinator; it has the right agent correct it."),
    h("button", { onclick: () => discuss(task) }, "Ask for changes in the chat"),
  );

/** Applying, undoing and reviewing, without the diff itself. */
export function approvalOf({ task, diff }) {
  const settled = !["queued", "running"].includes(task.status) && !readOnlyReason(task);
  if (!settled || task.reviews_task_id) return null;
  if (task.applied_at) return applied(task);
  return diff.files.length > 0 ? approval(task, diff) : null;
}

/** The changes of a task and what the user can do with them. `quiet`: say nothing when there are none. */
export function runChanges({ task, diff }, quiet = false) {
  if (diff.error) return h("p.bad", {}, diff.error);
  if (!diff.files.length || task.reviews_task_id) {
    if (quiet) return null;
    return h(
      "p.mute",
      {},
      ["queued", "running"].includes(task.status) ? "Nothing changed yet." : "This run changed no files.",
    );
  }
  return [changes(task.id, diff.files), approvalOf({ task, diff })];
}

/** Why nothing more can be done with a task, or nothing when it can still be worked on. */
function readOnlyReason(task) {
  if (app.state.removedProjects.some((project) => project.id === task.project_id))
    return "The project was removed from this workspace, so this task can only be read.";
  if (app.state.removedAccounts.some((account) => account.id === task.account_id))
    return "The account of this task was deleted with its copies, so this task can only be read.";
  return "";
}

function runHead(task, live) {
  const stop = act(() => api(`/tasks/${task.id}/cancel`, {}));
  const project = [...app.state.projects, ...app.state.removedProjects].find((p) => p.id === task.project_id);
  const works = task.profile && (app.state.profiles.find((p) => p.id === task.profile)?.name || task.profile);
  const facts = [project?.name, works, task.skills.length > 0 && `skills: ${task.skills.join(", ")}`, task.reason];
  return h(
    "header.run-head",
    {},
    h(".detail-title", {}, h("h2", {}, task.title), badge(task), live && h("button", { onclick: stop }, "Stop")),
    h("p.mute", {}, [`Task ${task.id}`, ...facts].filter(Boolean).join(", ")),
    task.reviews_task_id && h("p.mute", {}, "Reviews ", taskLink(task.reviews_task_id)),
    task.reviews.length > 0 &&
      h(
        "p.mute",
        {},
        "Reviewed in ",
        task.reviews.map((review) => taskLink(review.id)),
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

const taskLink = (id) => h("button.link", { onclick: () => go("#/tasks/" + id) }, `task ${id} `);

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

function followUp({ id, model }, account) {
  const setModel = async (name) => {
    await api("/tasks/" + id, { model: name }, "PATCH");
    await app.render();
  };
  const key = "task-" + id;
  const placeholder = `Continue with ${account.name} in the same context`;
  const area = draftArea(key, { rows: 2, placeholder, "aria-label": "Follow-up message" });
  const send = act(async () => {
    await api(`/tasks/${id}/continue`, { prompt: area.value });
    app.drafts[key] = area.value = "";
  });
  return [
    h(".follow", {}, area, h("button", { onclick: send }, "Continue")),
    h(".composer-foot", {}, modelPicker(account, model, setModel, "Continues with")),
  ];
}

/** What an agent with a profile, such as research, hands over is its reply; the report block only sums it up. */
const answerOf = (output) => output.replace(/<REPORT>[\s\S]*?(<\/REPORT>|$)/g, "").trim();

const findings = (r, task) => {
  const answer = task.profile && r.status !== "running" ? answerOf(r.output) : "";
  return answer && h("section.findings", {}, markdown(answer));
};

function turn(r, a, task) {
  const facts = [
    time(r.ended_at || r.started_at || r.created_at),
    r.model || "default model",
    r.tokens_in + r.tokens_out > 0 && `${num(r.tokens_in)} tokens in, ${num(r.tokens_out)} out`,
  ]
    .filter(Boolean)
    .join(", ");
  return h(
    "article.turn",
    {},
    said(senderFace(task), sender(task), time(r.created_at), h("p.asked", {}, r.prompt)),
    said(
      face("account", a),
      a.name,
      facts,
      r.error && h("pre.bad", {}, r.error),
      findings(r, task),
      r.report && report(r.report),
      checksOf(r),
      r.events.length > 0 &&
        fold(
          "out-" + r.id,
          outputTitle(r),
          agentConsole(r, { place: "out", running: r.status === "running" }),
          r.status === "running",
        ),
      r.status === "running" && !r.events.length && agentConsole(r, { place: "out", running: true }),
      r.status === "queued" && h("p.mute", {}, queueNote(a)),
    ),
  );
}

/** One thing somebody said: who, when, and what, with the speaker's colour on the name. */
export const said = (who, name, when, ...content) =>
  h(
    ".said-row",
    {},
    who,
    h(
      ".said-body",
      {},
      h("p.said-who", {}, h("strong", { class: who.dataset.tone }, name), " ", h("span.mute", {}, when)),
      content,
    ),
  );

const senderFace = ({ source }) => face(source === "coordinator" ? "coordinator" : "you");

function outputTitle({ events: { length: shown }, event_count: total }) {
  if (total > shown) return `Output, last ${shown} of ${total} steps`;
  return `Full output, ${total} ${total === 1 ? "step" : "steps"}`;
}
const queueNote = (account) =>
  pausedUntil(account)
    ? `The account reached its usage limit. Starts about ${time(pausedUntil(account))}.`
    : "Starts when the account finishes its current task.";

const GUARDIAN_STATES = {
  passed: ["ok", "all rules kept"],
  fixed: ["ok", "fixed something in the change"],
  open: ["bad", "left something open"],
  failed: ["bad", "could not finish"],
};
/** One line per guardian; what it wrote opens by itself when there is something left to do. */
const guardians = ({ id, guardians: list }) =>
  list.map(({ name, status: result, report: text }) => {
    const [tone, outcome] = GUARDIAN_STATES[result];
    return h(
      ".check",
      {},
      h(`span.status.${tone}`, {}, `${name}: ${outcome}`),
      text &&
        fold(
          `guardian-${id}-${name}`,
          "What it found",
          result === "failed" ? h("pre", {}, text) : report(text),
          tone === "bad",
        ),
    );
  });

/** What others than the agent found: the guardians and the project's own check. */
export const checksOf = (turn) => [guardians(turn), turn.check_status && check(turn)];

/** Run by Kahya itself, so it does not depend on what the agent says. */
const check = ({ id, check_status: result, check_output: output }) =>
  h(
    ".check",
    {},
    h(`span.status.${result === "passed" ? "ok" : "bad"}`, {}, `Check ${result}, run by Kahya`),
    output &&
      fold("check-" + id, "Check output", h("pre", { "data-scroll": "check-" + id }, output), result === "failed"),
  );

const NAME = "Title"; // already shown as the name of the task
const LABELS = [NAME, "Status", "Changes", "Tests", "Open items"];
/** The labelled parts of a report, in their order; empty when it has another form. */
function reportParts(text) {
  const found = [];
  for (const line of text.split("\n")) {
    const [, name, rest] = /^\s*\**([^:*]+)\**:\**\s*(.*)/.exec(line) || [];
    const label = name && LABELS.find((known) => known === name.trim());
    if (label) found.push([label, rest]);
    else if (found.length) found.at(-1)[1] += "\n" + line;
  }
  return found;
}

/** What a report says was changed, for a list; the whole text when it has another form. */
export const summaryOf = (text) => {
  const parts = reportParts(text);
  return (parts.length ? (parts.find(([label]) => label === "Changes")?.[1] ?? "") : text).trim();
};

export function report(text) {
  const parts = reportParts(text);
  if (!parts.length) return markdown(text);
  return h(
    "dl.report",
    {},
    parts
      .filter(([label]) => label !== NAME)
      .map(([label, value]) => h("div", {}, h("dt", {}, label), h("dd", {}, markdown(value.trim() || "Not stated")))),
  );
}

const changes = (id, files) =>
  h(
    "section.changes",
    {},
    h("h2", {}, "Changes"),
    files.map((file) => fileChanges(id, file, files.length <= 3)),
  );
