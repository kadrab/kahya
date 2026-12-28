import { h, api, app, act, go, toast, time, select, draftArea, workspaces, wsOf, accOf, threadOf } from "./lib.js";

let tab = "waiting";
let only = ""; // a workspace id, or all of them
const ASKED_BY = {
  coordinator: "Coordinator",
  client: "A connected CLI",
  guest: "A guest of the board",
  user: "You",
  kahya: "Kahya",
};

/**
 * What waits for the user, in one place: decisions, jobs to do by hand, changes to approve and
 * agents that ask for a board. With a task id it leads on to that task, next to its chat.
 */
export async function tasksPage(id) {
  if (id) return leadTo(id);
  const inbox = await api("/inbox");
  const mine = (item) => !only || item.workspace_id === only;
  const lists = {
    decisions: inbox.decisions.filter(mine),
    jobs: inbox.jobs.filter(mine),
    approvals: inbox.approvals.filter(mine),
    requests: only ? [] : inbox.requests,
  };
  const waiting = Object.values(lists).flat().length;
  const given = inbox.given.decisions.filter(mine).length + inbox.given.jobs.filter(mine).length;
  const pick = (name) => () => {
    tab = name;
    app.render();
  };
  const tabButton = (name, label) =>
    h("button.tab-pick", { "aria-pressed": String(tab === name), onclick: pick(name) }, label);
  return h(
    ".page.inbox",
    { "data-scroll": "inbox" },
    h("header.page-head", {}, h("h1", {}, "Tasks")),
    h("p.lead", {}, "What waits for you. Each item also shows in the chat it came from."),
    h(
      ".toolbar",
      {},
      tabButton("waiting", `Waiting (${waiting})`),
      tabButton("given", `Given (${given})`),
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
    tab === "waiting" ? waitingLists(lists) : givenLists(inbox.given, mine),
  );
}

/** Old links name a task; it is shown next to its chat now. */
async function leadTo(id) {
  const task = await api("/tasks/" + id).catch(() => null);
  if (task?.thread_id) go(`#/chat/${task.thread_id}/${task.id}`);
  return h(".page", {}, h("p.mute", {}, task ? "Opening the task…" : "Task not found."));
}

const section = (title, items, render, empty) =>
  h(
    "section.block",
    {},
    h(".block-head", {}, h("h2", {}, title, " ", h("span.mute", {}, String(items.length)))),
    items.length ? items.map(render) : h("p.mute", {}, empty),
  );

function waitingLists({ decisions, jobs, approvals, requests }) {
  const pressing = decisions.filter((card) => ["urgent", "high"].includes(card.priority));
  const rest = decisions.filter((card) => !pressing.includes(card));
  return h(
    ".inbox-columns",
    {},
    h(
      ".inbox-main",
      {},
      h(
        "section.block",
        {},
        h(".block-head", {}, h("h2", {}, "Decisions ", h("span.mute", {}, String(decisions.length)))),
        pressing.length > 0 && [h("h3.group", {}, "Blocks other work"), pressing.map(decisionCard)],
        rest.length > 0 && [pressing.length > 0 && h("h3.group", {}, "Can wait"), rest.map(decisionCard)],
        !decisions.length && h("p.mute", {}, "Nothing waits for a decision."),
      ),
    ),
    h(
      ".inbox-side",
      {},
      section("To do by hand", jobs, jobCard, "No job waits for your hands."),
      section("Changes to approve", approvals, approvalCard, "No changes wait for approval."),
      section("Access requests", requests, requestCard, "No agent asks for a board."),
    ),
  );
}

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
    h("p.item-meta", {}, h("strong", {}, `D${card.id}`), h("span", {}, place(card))),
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
      h("strong", {}, `H${job.id}`),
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

const approvalCard = (task) =>
  h(
    "article.card.item",
    { color: wsOf(task.workspace_id).color },
    h("h3", {}, task.title),
    h(
      "p.mute",
      {},
      `${accOf(task.account_id).name} changed ${task.changed} ${task.changed === 1 ? "file" : "files"}. Nothing is in your project yet.`,
    ),
    h(".actions", {}, h("button.main", { onclick: () => go(`#/tasks/${task.id}`) }, "Look at the changes")),
  );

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
