import { h, api, app, act, badge, go, toast, time, select, draftArea, markdown } from "./lib.js";
import { workspaces, wsOf, accOf, threadOf } from "./lib.js";
import { summaryOf } from "./run.js";
import { openTask } from "./task-dialog.js";

const KINDS = [
  ["decisions", "Decisions"],
  ["approvals", "Changes"],
  ["jobs", "By hand"],
  ["requests", "Access"],
];
const GIVEN = "given";
let shown = ""; // one of KINDS, what was settled, or everything that waits
let only = ""; // a workspace id, or all of them
let opened = ""; // the task the address named, so it opens once and not on every redraw
const ASKED_BY = {
  coordinator: "Coordinator",
  client: "A connected CLI",
  guest: "A guest of the board",
  user: "You",
  kahya: "Kahya",
};

/**
 * What waits for the user, in one list: decisions, changes to approve, jobs to do by hand and agents
 * that ask for a board. Everything is settled from here. A task named in the address opens over it.
 */
export async function tasksPage(id) {
  openNamed(id);
  const inbox = await api("/inbox");
  const mine = (item) => !only || item.workspace_id === only;
  const lists = {
    decisions: inbox.decisions.filter(mine),
    approvals: inbox.approvals.filter(mine),
    jobs: inbox.jobs.filter(mine),
    requests: only ? [] : inbox.requests,
  };
  const waiting = Object.values(lists).flat().length;
  const given = inbox.given.decisions.filter(mine).length + inbox.given.jobs.filter(mine).length;
  const pick = (name) => () => {
    shown = name;
    app.render();
  };
  const chip = (name, label, count) =>
    h(
      "button.chip",
      { "aria-pressed": String(shown === name), onclick: pick(name) },
      label,
      h("span.mute", {}, String(count)),
    );
  return h(
    ".page.inbox",
    { "data-scroll": "inbox" },
    h("header.page-head", {}, h("h1", {}, "Tasks")),
    h(
      ".toolbar",
      {},
      chip("", "Waiting for you", waiting),
      KINDS.filter(([name]) => lists[name].length || shown === name).map(([name, label]) =>
        chip(name, label, lists[name].length),
      ),
      chip(GIVEN, "Settled", given),
      h("span.grow"),
      h(
        "label.pick",
        {},
        "Workspace",
        select([["", "All workspaces"], ...workspaces().map((area) => [area.id, area.name])], only, {
          "data-hold": true,
          onchange: (event) => ((only = event.target.value), event.target.blur(), app.render()),
        }),
      ),
    ),
    shown === GIVEN ? givenLists(inbox.given, mine) : waitingList(lists),
  );
}

/** Links to a task lead here. Closing it leaves the list, unless the user went on to another page. */
function openNamed(id = "") {
  if (id === opened) return;
  opened = id;
  if (!id) return;
  const back = () => {
    if (location.hash === `#/tasks/${id}`) go("#/tasks");
  };
  openTask(id, back).catch((error) => {
    toast(error.message);
    back();
  });
}

const CARDS = {
  decisions: (card) => decisionCard(card),
  approvals: (task) => approvalCard(task),
  jobs: (job) => jobCard(job),
  requests: (request) => requestCard(request),
};
const PRESSING = ["urgent", "high"];

/** One list of what is left to do; a decision that holds up other work comes first. */
function waitingList(lists) {
  const cards = KINDS.filter(([name]) => !shown || shown === name).flatMap(([name]) => lists[name].map(CARDS[name]));
  if (cards.length) return h(".inbox-cards", {}, cards);
  return h(
    ".inbox-empty",
    {},
    h("h2", {}, "Nothing waits for you"),
    h("p.mute", {}, "Questions, changes to approve and jobs for your hands show up here."),
  );
}

const section = (title, items, render, empty) =>
  h(
    "section.block",
    {},
    h(".block-head", {}, h("h2", {}, title, " ", h("span.mute", {}, String(items.length)))),
    items.length ? h(".inbox-cards", {}, items.map(render)) : h("p.mute", {}, empty),
  );

const place = (item) => {
  const thread = item.thread_id && threadOf(item.thread_id);
  return [wsOf(item.workspace_id).name, thread?.title].filter(Boolean).join(", ");
};
const chatLink = (item) => {
  const thread = item.thread_id && threadOf(item.thread_id);
  if (!thread) return null;
  const href = thread.kind === "telegram" ? `#/messaging/${thread.channel_id}` : `#/chat/${thread.id}`;
  return h("a.link", { href }, "Open the chat");
};

/** A question that only the user can answer, with the answer the asker would give. */
export function decisionCard(card) {
  const key = "decide-" + card.id;
  const field = draftArea(key, { rows: 2, placeholder: "Write another decision", "aria-label": "Another decision" });
  const decide = (text) =>
    act(async () => {
      await api(`/cards/${card.id}/decision`, { text: text() });
      app.drafts[key] = "";
      toast("Decided. It goes back to whoever asked.");
      await app.refresh();
    });
  return h(
    "article.card.item",
    { color: wsOf(card.workspace_id).color },
    h(
      "p.item-meta",
      {},
      h("strong", {}, "Decision"),
      PRESSING.includes(card.priority) && h("span.tag.strong", {}, "Blocks other work"),
      h("span", {}, place(card)),
    ),
    h("h3", {}, card.question || card.title),
    card.question && h("p.mute", {}, card.title),
    card.suggestion && h("p", {}, `Suggested: ${card.suggestion}`),
    field,
    h(
      ".actions",
      {},
      card.suggestion && h("button.main", { onclick: decide(() => card.suggestion) }, "Approve the suggestion"),
      h(`button${card.suggestion ? "" : ".main"}`, { onclick: decide(() => field.value) }, "Save what I wrote"),
      h("span.grow"),
      h("a.link", { href: `#/board/${card.workspace_id}/${card.id}` }, "Open the card"),
      chatLink(card),
    ),
  );
}

/** Work only a person can do with their hands, with the steps as they were given. */
export function jobCard(job) {
  const key = "job-" + job.id;
  const note = draftArea(key, { rows: 1, placeholder: "A note, if something differs", "aria-label": "Note" });
  const settle = (done) =>
    act(async () => {
      await api("/jobs/" + job.id, { done, note: note.value });
      app.drafts[key] = "";
      toast(done ? "Marked as done. Whoever asked is told." : "Noted that it cannot be done.");
      await app.refresh();
    });
  return h(
    "article.card.item",
    { color: wsOf(job.workspace_id).color },
    h(
      "p.item-meta",
      {},
      h("strong", {}, "To do by hand"),
      h("span", {}, [ASKED_BY[job.source], place(job)].filter(Boolean).join(", ")),
    ),
    h("h3", {}, job.title),
    job.why && h("p", {}, job.why),
    job.steps.length > 0 &&
      h(
        "ol.steps-list",
        {},
        job.steps.map((step) => h("li", {}, step)),
      ),
    note,
    h(
      ".actions",
      {},
      h("button.main", { onclick: settle(true) }, "Done"),
      h("button", { onclick: settle(false) }, "I cannot do this"),
      h("span.grow"),
      chatLink(job),
    ),
  );
}

/** Changes that are not in the project yet, with what the agent says about them. */
export function approvalCard(task) {
  const summary = task.report && summaryOf(task.report);
  const files = `${task.changed} ${task.changed === 1 ? "file" : "files"}`;
  return h(
    "article.card.item",
    { color: wsOf(task.workspace_id).color },
    h(
      "p.item-meta",
      {},
      h("strong", {}, "Changes to approve"),
      h("span", {}, [place(task), accOf(task.account_id).name, time(task.updated_at)].filter(Boolean).join(", ")),
    ),
    h("h3", {}, task.title),
    summary && h(".item-summary", {}, markdown(summary)),
    h(
      ".actions",
      {},
      h("button.main", { onclick: act(() => openTask(task.id)) }, `Review ${files}`),
      h("span.grow"),
      badge(task),
    ),
  );
}

/** An agent of someone else asks for a board. The user says which one, and how far. */
function requestCard(request) {
  const areas = workspaces();
  const board = select(
    areas.map((area) => [area.id, area.name]),
    areas[0]?.id,
    { "aria-label": "Which board", "data-hold": true },
  );
  const answer = (path, body, done) =>
    act(async () => {
      await api(`/guests/${request.id}/${path}`, body());
      toast(done);
      await app.refresh();
    });
  const grant = (access) =>
    answer("grant", () => ({ workspace_id: board.value, access }), `${request.name} can use the board now.`);
  return h(
    "article.card.item",
    {},
    h("p.item-meta", {}, h("strong", {}, "Access request")),
    h("h3", {}, `"${request.name}" asks for a board`),
    h(
      "p.mute",
      {},
      `Asked ${time(request.created_at)}. Code shown on their side: `,
      h("strong", {}, request.code),
      ". Check it with them before you allow anything.",
    ),
    h("label.pick", {}, "Board of", board),
    h(
      ".actions",
      {},
      h("button", { onclick: grant("read") }, "Allow reading"),
      h("button.main", { onclick: grant("write") }, "Allow reading and writing"),
      h("button.quiet.bad", { onclick: answer("refuse", () => ({}), "Refused.") }, "Refuse"),
    ),
  );
}

function givenLists({ decisions, jobs }, mine) {
  const row = (title, text, at, href) =>
    h("article.card.item", {}, h("h3", {}, title), h("p", {}, text), h("p.mute", {}, time(at), href && " ", href));
  return [
    section(
      "Decisions",
      decisions.filter(mine),
      (item) =>
        row(
          item.title,
          item.text,
          item.at,
          h("a.link", { href: `#/board/${item.workspace_id}/${item.card_id}` }, "Open the card"),
        ),
      "You have not decided anything yet.",
    ),
    section(
      "Done by hand",
      jobs.filter(mine),
      (job) =>
        row(
          job.title,
          `${job.status === "done" ? "Done" : "Not possible"}${job.note ? `: ${job.note}` : "."}`,
          job.settled_at,
          chatLink(job),
        ),
      "Nothing was settled yet.",
    ),
  ];
}
