import {
  h,
  api,
  app,
  act,
  go,
  toast,
  time,
  badge,
  select,
  menu,
  icon,
  markdown,
  draftArea,
  fold,
  accOf,
  coordinator,
} from "./lib.js";
import { assignCard, editCard } from "./board-dialogs.js";
import { PRIORITIES, STAGES, projectOf, typeName } from "./board-terms.js";
import { pinAction } from "./pins.js";
import { openTask } from "./task-dialog.js";

const AUTHORS = { user: "You", coordinator: "Coordinator", client: "A connected CLI", kahya: "Kahya" };
const SAID = { comment: "", question: "asked", decision: "decided" };

/** One card next to its board: what it is about, what waits for the owner, the work on it and what was noted. */
export function cardPane(card, standard, area) {
  const back = () => go("#/board/" + area.id);
  const close = h("button.quiet.square", { "aria-label": "Close the card", onclick: back }, icon("close"));
  if (card.error) return h("aside.card-pane", {}, h(".detail-title", {}, h("p.bad.grow", {}, card.error), close));
  const archived = !!card.archived_at;
  const archive = act(async () => {
    if (!confirm(`Archive "${card.title}"? It leaves the board; its notes are kept.`)) return;
    await api(`/cards/${card.id}/archive`, {});
    back();
  });
  return h(
    "aside.card-pane",
    { "aria-label": "Card", "data-scroll": "card-" + card.id },
    h(
      ".detail-title",
      {},
      h("h1", {}, card.title),
      !archived && h("button", { onclick: () => editCard(card, standard) }, "Edit"),
      !archived && menu("card-" + card.id, "More", [pinAction("card", card.id), ["Archive", archive]]),
      close,
    ),
    facts(card, standard),
    archived && h("p.mute", {}, "This card was archived."),
    card.stage === "decision" && !archived && decision(card, area, standard),
    card.body.trim() && h("section", {}, markdown(card.body)),
    origin(card),
    work(card, archived),
    activity(card, archived),
  );
}

const fact = (label, value) => h("div", {}, h("dt", {}, label), h("dd", {}, value));

function facts(card, standard) {
  const move = act(async (event) => {
    event.target.blur(); // the choice is made, so the page may be redrawn again
    await api("/cards/" + card.id, { stage: event.target.value }, "PATCH");
  });
  const stages = STAGES.map((id) => [id, standard.stages[id]]);
  return h(
    "dl.facts",
    {},
    fact(
      "Stage",
      card.archived_at
        ? standard.stages[card.stage]
        : select(stages, card.stage, { "aria-label": "Stage", "data-hold": true, onchange: move }),
    ),
    fact("Type", card.type ? typeName(standard, card.type) : "None"),
    fact("Project", projectOf(card)?.name || "None"),
    fact("Priority", PRIORITIES[card.priority]),
    fact("Added by", [AUTHORS[card.source], `, ${time(card.created_at)}`]),
    card.requested_by && fact("Asked for by", card.requested_by),
  );
}

/** What only the owner can settle. The answer is noted on the card and goes back to whoever asked. */
function decision(card, area, standard) {
  const key = "decision-" + card.id;
  const chat = card.channel_id || card.thread_id;
  const heard = (chat || standard.auto) && coordinator();
  const where = heard
    ? chat
      ? " The coordinator hears it in the chat this card came from."
      : " The coordinator goes on from there."
    : card.channel_id
      ? " There is no coordinator account, so nobody passes it on to the chat this card came from."
      : "";
  const field = draftArea(key, { rows: 3, placeholder: "Your decision", "aria-label": "Your decision" });
  const send = async (next, assign = false) => {
    await api(`/cards/${card.id}/decision`, { text: field.value, next, assign });
    app.drafts[key] = field.value = "";
  };
  const decide = act(async () => {
    await send("ready");
    toast(heard ? "Decided. The coordinator goes on from here." : "Decided. The card is ready for work.");
  });
  const approve = act(async () => {
    field.value = card.suggestion;
    await send("ready");
    toast("Decided as suggested.");
  });
  const decideAndAssign = act(async () => {
    await send("ready", true);
    assignCard({ ...card, stage: "ready" });
  });
  const drop = act(async () => {
    if (!confirm(`Drop "${card.title}"? It leaves the board with your note.`)) return;
    await send("drop");
    go("#/board/" + area.id);
  });
  return h(
    "section.approve.decide",
    {},
    h("h2", {}, "Waits for your decision"),
    h("p.asked", {}, card.question || "Nobody wrote a question. Say what should happen with it."),
    card.suggestion && h("p", {}, `Suggested: ${card.suggestion}`),
    field,
    h("p.mute", {}, `Your answer is noted on the card and it moves on.${where}`),
    h(
      ".actions",
      {},
      h("button.quiet", { onclick: drop }, "Drop the card"),
      card.suggestion && h("button", { onclick: approve }, "Approve the suggestion"),
      h("button", { onclick: decideAndAssign }, "Decide and assign"),
      h("button.main", { onclick: decide }, "Decide"),
    ),
  );
}

/** The chat and the request a card came from, to read here. What the agents got is the coordinator's brief. */
function origin({ id, origin: from }) {
  if (!from) return null;
  const { chat, at, said } = from;
  const where = [chat.kind === "telegram" ? "Telegram" : "Chat", `"${chat.title}"`, at && time(at)];
  return h(
    "section.origin",
    {},
    h("h2", {}, "Where it came from"),
    h("p.mute", {}, where.filter(Boolean).join(", ").replace(", ", " ")),
    said.length > 0 &&
      fold(
        "origin-" + id,
        "The original request",
        said.map((message) => h("blockquote", {}, h("strong", {}, message.from), h("p.asked", {}, message.text))),
      ),
  );
}

function work(card, archived) {
  const row = (task) =>
    h(
      "button.row",
      { onclick: act(() => openTask(task.id)) },
      h("strong", {}, task.title),
      h("span.mute", {}, `Task ${task.id}, ${accOf(task.account_id).name}`),
      badge(task),
    );
  const waits = card.stage === "decision";
  return h(
    "section",
    {},
    h(
      ".block-head",
      {},
      h("h2", {}, "Work"),
      !archived && !waits && h("button", { onclick: () => assignCard(card) }, "Assign to an agent"),
    ),
    card.tasks.length
      ? card.tasks.map(row)
      : h("p.mute", {}, waits ? "Nothing starts before you decide." : "No agent has worked on this card yet."),
  );
}

function activity(card, archived) {
  const key = "note-" + card.id;
  const field = draftArea(key, { rows: 2, placeholder: "Add a comment", "aria-label": "Comment" });
  const add = act(async () => {
    await api(`/cards/${card.id}/notes`, { text: field.value });
    app.drafts[key] = field.value = "";
  });
  return h(
    "section",
    {},
    h("h2", {}, "Activity"),
    h(".remarks", {}, card.notes.length ? card.notes.map(remark) : h("p.mute", {}, "Nothing was noted yet.")),
    !archived && h(".follow", {}, field, h("button", { onclick: add }, "Comment")),
  );
}

/** A comment, a question or a decision is something said; the rest is what happened to the card. */
function remark(note) {
  const who = `${AUTHORS[note.author] || note.author}, ${time(note.at)}`;
  if (!(note.kind in SAID)) return h("p.remark.mute", {}, `${who}: ${note.text}`);
  return h(
    `.remark.${note.kind}`,
    {},
    h("span.who", {}, [who, SAID[note.kind] && `, ${SAID[note.kind]}`]),
    h("p", {}, note.text),
  );
}
