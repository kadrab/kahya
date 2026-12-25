import { h, api, app, act, go, badge, workspaces, projectsIn, COORD } from "./lib.js";
import { newProject } from "./dialogs.js";
import { editStandard, newCard } from "./board-dialogs.js";
import { PRIORITIES, STAGES, projectOf, typeName } from "./board-terms.js";
import { cardPane } from "./card.js";

const ORDER = Object.keys(PRIORITIES);
const NO_PROJECT = "none";

let lastArea = ""; // "Board" in the menu comes back to the workspace that was open
const shownProject = {}; // per workspace: "" for all, NO_PROJECT, or a project id
let dragged = null; // kept here, so a redraw in the middle of a drag does not lose it

/** The cards of one workspace, a lane per stage. Each workspace has a board of its own. */
export async function boardPage(workspaceId, cardId) {
  const areas = workspaces();
  if (!areas.length)
    return h(
      ".page",
      {},
      h("header.page-head", {}, h("h1", {}, "Board")),
      h("p.lead", {}, "Add a workspace first. Each workspace has a board of its own, for the projects in it."),
    );
  const wanted = workspaceId || lastArea;
  const area = areas.find((item) => item.id === wanted && item.id !== COORD) || areas[0];
  lastArea = area.id;
  const [board, card] = await Promise.all([
    api("/board/" + area.id),
    cardId ? api("/cards/" + cardId).catch((error) => ({ error: error.message })) : null,
  ]);
  const shown = shownProject[area.id] || "";
  const cards = board.cards.filter((item) => matches(item, shown));
  return h(
    ".board-page" + (card ? ".has-card" : ""),
    { color: area.color },
    h(
      "section.board",
      {},
      head(area, areas, board, shown),
      h(
        ".lanes",
        { "data-scroll": "lanes-" + area.id },
        STAGES.map((stage) =>
          lane(
            area,
            board.standard,
            stage,
            cards.filter((item) => item.stage === stage),
            cardId,
          ),
        ),
      ),
    ),
    card && cardPane(card, board.standard, area),
  );
}

const matches = (card, shown) =>
  !shown || (shown === NO_PROJECT ? !card.project_id : String(card.project_id) === shown);

function head(area, areas, board, shown) {
  const projects = projectsIn(area.id);
  const show = (value) => () => {
    shownProject[area.id] = value;
    app.render();
  };
  const filter = (value, label) =>
    h("button.chip", { "aria-pressed": String(shown === value), onclick: show(value) }, label);
  const preset = shown && shown !== NO_PROJECT ? Number(shown) : "";
  return h(
    "header.board-head",
    {},
    h(
      ".page-head",
      {},
      h("h1", {}, "Board"),
      h(
        ".actions",
        {},
        h("button", { onclick: () => editStandard(area, board.standard) }, "Card standard"),
        h("button.main", { onclick: () => newCard(area, board.standard, preset) }, "Add card"),
      ),
    ),
    h(
      ".chips",
      { role: "group", "aria-label": "Workspace" },
      areas.map((item) =>
        h(
          "button.chip",
          { color: item.color, "aria-pressed": String(item.id === area.id), onclick: () => go("#/board/" + item.id) },
          h("i.swatch"),
          item.name,
        ),
      ),
    ),
    h(
      ".chips",
      { role: "group", "aria-label": "Project" },
      filter("", "All projects"),
      projects.map((project) => filter(String(project.id), project.name)),
      board.cards.some((card) => !card.project_id) && projects.length > 0 && filter(NO_PROJECT, "No project"),
      h("button.quiet", { onclick: () => newProject(area) }, "Add project"),
    ),
  );
}

function lane(area, standard, stage, cards, current) {
  const drop = act(async (event) => {
    event.preventDefault();
    event.currentTarget.classList.remove("over");
    const id = dragged;
    dragged = null;
    if (!id || cards.some((card) => card.id === id)) return;
    await api("/cards/" + id, { stage }, "PATCH");
  });
  const byPriority = (a, b) => ORDER.indexOf(a.priority) - ORDER.indexOf(b.priority) || b.updated_at - a.updated_at;
  return h(
    `section.lane${stage === "decision" && cards.length ? ".asks" : ""}`,
    {
      "aria-label": standard.stages[stage],
      ondragover: (event) => {
        event.preventDefault();
        event.currentTarget.classList.add("over");
      },
      ondragleave: (event) => event.currentTarget.classList.remove("over"),
      ondrop: drop,
    },
    h("header", {}, h("h2", {}, standard.stages[stage]), h("span.mute", {}, String(cards.length))),
    h(
      ".lane-cards",
      {},
      [...cards].sort(byPriority).map((card) => tile(area, standard, card, current)),
    ),
  );
}

function tile(area, standard, card, current) {
  const task = card.tasks.at(-1);
  const from = [card.channel_id && "Telegram", card.requested_by].filter(Boolean).join(", ");
  return h(
    "a.tile",
    {
      href: `#/board/${area.id}/${card.id}`,
      draggable: "true",
      "aria-current": String(card.id) === current && "true",
      ondragstart: (event) => {
        dragged = card.id;
        event.dataTransfer.effectAllowed = "move";
        event.currentTarget.classList.add("dragging");
      },
      ondragend: (event) => event.currentTarget.classList.remove("dragging"),
    },
    h("strong", {}, card.title),
    card.stage === "decision" && card.question && h("p.asked", {}, card.question),
    h(
      ".tile-meta",
      {},
      card.priority !== "normal" &&
        h(`span.tag${card.priority === "low" ? "" : ".strong"}`, {}, PRIORITIES[card.priority]),
      card.type && h("span.tag", {}, typeName(standard, card.type)),
      projectOf(card) && h("span", {}, projectOf(card).name),
      from && h("span", {}, from),
    ),
    task && badge(task),
  );
}
