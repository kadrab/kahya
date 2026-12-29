import { h, api, app, select, toast, icon, accountsIn, projectsIn, accOf, coordinator, go } from "./lib.js";
import { form, input } from "./dialogs.js";
import { PRIORITIES, STAGES } from "./board-terms.js";

const STAGE_USE = {
  inbox: "New and unsorted",
  decision: "Waits for you",
  ready: "Agreed, nobody works on it yet",
  doing: "A task is running",
  review: "A result waits for you",
  done: "Finished",
};
const priorityOptions = () => Object.entries(PRIORITIES).reverse();
const projectOptions = (area) => [["", "No project"], ...projectsIn(area.id).map((p) => [String(p.id), p.name])];
const typeOptions = (standard) => standard.types.map((type) => [type.id, type.name]);

/** A new card starts from the template of its type; choosing another type swaps a template nobody edited. */
export function newCard(area, standard, project = "") {
  const templateOf = (id) => standard.types.find((type) => type.id === id)?.template || "";
  const body = h("textarea", { rows: 9, value: templateOf(standard.types[0].id) });
  let offered = body.value;
  const type = select(typeOptions(standard), standard.types[0].id, {
    onchange: () => {
      if (body.value === offered) body.value = templateOf(type.value);
      offered = templateOf(type.value);
    },
  });
  form(
    `New card in ${area.name}`,
    [
      ["title", "Title", input({ required: true, maxlength: 160, placeholder: "What changes, in a few words" })],
      ["type", "Type", type, "The types and their templates are this board's standard."],
      ["project", "Project", select(projectOptions(area), String(project))],
      ["priority", "Priority", select(priorityOptions(), "normal")],
      [
        "stage",
        "Starts in",
        select([
          ["inbox", standard.stages.inbox],
          ["ready", standard.stages.ready],
        ]),
      ],
      ["body", "Details", body],
      ...(standard.auto && coordinator()
        ? [
            [
              "start",
              "Start the work now",
              input({ type: "checkbox", checked: true }),
              "The coordinator hands it to the right agents, or asks you when something has to be decided first.",
            ],
          ]
        : []),
    ],
    ({ start, ...values }) => api(`/board/${area.id}/cards`, { ...values, hold: start === false }),
    "Add card",
    ({ id }) => go(`#/board/${area.id}/${id}`),
  );
}

export function editCard(card, standard) {
  const area = { id: card.workspace_id };
  const known = standard.types.some((type) => type.id === card.type);
  const types = [["", "None"], ...typeOptions(standard), ...(card.type && !known ? [[card.type, card.type]] : [])];
  const projects = projectOptions(area);
  if (card.project_id && !projects.some(([id]) => id === String(card.project_id)))
    projects.push([String(card.project_id), "A project that was removed"]);
  const before = { type: card.type, project: String(card.project_id ?? "") };
  form(
    `Card #${card.id}`,
    [
      ["title", "Title", input({ required: true, maxlength: 160, value: card.title })],
      ["type", "Type", select(types, card.type)],
      ["project", "Project", select(projects, before.project)],
      ["priority", "Priority", select(priorityOptions(), card.priority)],
      ["body", "Details", h("textarea", { rows: 10, value: card.body })],
    ],
    // What was not touched is not sent, so a type or project that no longer exists can stay on the card.
    ({ type, project, ...values }) =>
      api(
        "/cards/" + card.id,
        { ...values, ...(type !== before.type && { type }), ...(project !== before.project && { project }) },
        "PATCH",
      ),
  );
}

/** Hands the card to an account of its workspace. The card then follows the task. */
export function assignCard(card) {
  const area = { id: card.workspace_id };
  const accounts = accountsIn(area.id);
  if (!accounts.length) return toast("This workspace has no accounts yet. Add one on its page first.");
  const projects = projectsIn(area.id);
  const profiles = [["", "An agent that works in the project"], ...app.state.profiles.map((p) => [p.id, p.name])];
  form(
    `Assign card #${card.id}`,
    [
      [
        "account",
        "Account",
        select([["", "Default account of the workspace"], ...accounts.map((a) => [a.id, a.name])]),
      ],
      ["profile", "Works as", select(profiles)],
      ...(!card.project_id && projects.length > 1
        ? [["project", "Project", select(projects.map((p) => [String(p.id), p.name]))]]
        : []),
      [
        "prompt",
        "Instructions",
        h("textarea", { rows: 6, placeholder: "Leave empty to send the card as it is, with your decisions on it." }),
        "The agent works on a copy; you review and apply its changes as with any task.",
      ],
    ],
    ({ project, ...values }) =>
      api(`/cards/${card.id}/tasks`, { ...values, ...(project && { project: Number(project) }) }),
    "Start the task",
    (task) => toast(`Task ${task.id} went to ${accOf(task.account_id).name}.`),
  );
}

/** A group of fields that `form` reads as one value. */
function group(legend, hint, content, value) {
  const set = h("fieldset", {}, h("legend", {}, legend), hint && h("small", {}, hint), content);
  Object.defineProperty(set, "value", { get: value });
  return set;
}

/** The standard of a workspace's cards: what its lanes are called, which types there are, and the rules a card follows. */
export function editStandard(area, standard) {
  const names = STAGES.map((id) =>
    h(
      "label",
      {},
      h("span", {}, STAGE_USE[id]),
      input({ value: standard.stages[id], maxlength: 40, "data-stage": id, required: true }),
    ),
  );
  const stages = group(
    "Lanes",
    "The order and meaning are fixed; the names are yours.",
    h(".lane-names", {}, names),
    () => Object.fromEntries(names.map((label) => [label.lastChild.dataset.stage, label.lastChild.value])),
  );

  const list = h(".type-list");
  const row = (type = { id: "", name: "", template: "" }) => {
    const item = h(
      ".type-row",
      { "data-id": type.id },
      input({ value: type.name, maxlength: 40, placeholder: "Name", "aria-label": "Type name", required: true }),
      h("textarea", { rows: 4, placeholder: "Template: what a card of this type says", value: type.template }),
      h(
        "button.quiet.square",
        { type: "button", "aria-label": "Remove this type", title: "Remove this type", onclick: () => item.remove() },
        icon("close"),
      ),
    );
    return item;
  };
  list.append(...standard.types.map(row));
  const types = group(
    "Card types",
    "A new card starts from the template of its type. The coordinator fills in the same template.",
    [list, h("button", { type: "button", onclick: () => list.append(row()) }, "Add a type")],
    () =>
      [...list.children].map((item) => ({
        id: item.dataset.id,
        name: item.children[0].value,
        template: item.children[1].value,
      })),
  );
  form(
    `Card standard of ${area.name}`,
    [
      ["stages", "", stages],
      ["types", "", types],
      [
        "rules",
        "Rules for every card",
        h("textarea", { rows: 5, value: standard.rules }),
        "The coordinator reads these before it adds or changes a card.",
      ],
      [
        "auto",
        "Start work on new cards by itself",
        input({ type: "checkbox", checked: standard.auto }),
        "The coordinator hands a new card to the agents of this workspace, and goes on after your decisions. Cards from other people's agents wait for your approval first. Needs a coordinator account.",
      ],
    ],
    (values) => api(`/board/${area.id}/standard`, values, "PUT"),
  );
  document.querySelector("#dlg").className = "wide";
}
