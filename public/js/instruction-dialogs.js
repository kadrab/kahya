import { h, api, app, select, toast, COORD } from "./lib.js";
import { form, input, resizable } from "./dialogs.js";

/** The work a guardian can watch, with the words for the list and for the choice. */
export const AREAS = {
  ui: { label: "Interface", when: "After every interface change" },
  backend: { label: "Backend", when: "After every backend change" },
  database: { label: "Database", when: "After every database change" },
  tests: { label: "Tests", when: "After every change to tests" },
  docs: { label: "Documentation", when: "After every documentation change" },
  any: { label: "Every change", when: "After every change" },
};
/** Kinds of task that can always get a skill; without one the request decides. */
export const KINDS = {
  "": "When the request fits",
  code: "On every task in a project",
  research: "On every research task",
  review: "On every review",
};

const WRITTEN_FOR_YOU = "Leave empty and Kahya writes it from the instructions.";

const scopeField = (item) => [
  "scope",
  "Where does it apply?",
  select(
    [
      ["shared", "All workspaces"],
      ...app.state.workspaces.filter((w) => w.id !== COORD).map((w) => [w.id, "Only " + w.name]),
    ],
    item.scope,
    { disabled: !item.isNew },
  ),
];
const nameField = (item, placeholder) => [
  "name",
  "Name",
  input({ value: item.name || "", readonly: !item.isNew, required: true, placeholder }),
  item.isNew && "Lowercase letters, digits and hyphens.",
];
const summaryField = (item) => [
  "summary",
  "What does it do?",
  h("input", { value: item.summary || "" }),
  WRITTEN_FOR_YOU,
];

const areaField = (guardian) => [
  "area",
  "Which work does it watch?",
  select(
    Object.entries(AREAS).map(([id, { label }]) => [id, label]),
    guardian.area || "ui",
  ),
  "Kahya tells by the files that changed.",
];

/** Without a summary, saving starts an account that writes one; say so, because it takes a moment. */
const save = (folder, isNew) => async (values) => {
  await api("/" + folder, { ...values, isNew });
  if (!values.summary.trim()) toast("Saved. Kahya is writing the description.");
};

export function editSkill(skill = { isNew: true }) {
  form(
    skill.isNew ? "New skill" : skill.name,
    [
      scopeField(skill),
      nameField(skill, "database-migration"),
      ["body", "Instructions", h("textarea", { rows: 9, value: skill.body || "" }), "What the agent has to follow."],
      ["auto", "When is it added?", select(Object.entries(KINDS), skill.auto || "")],
      summaryField(skill),
      [
        "description",
        "What work is it for?",
        input({ value: skill.description || "", placeholder: "Use to write a database migration" }),
        `The automatic choice compares this with the request. ${WRITTEN_FOR_YOU}`,
      ],
      [
        "triggers",
        "Words that call for it",
        input({ value: skill.triggers || "", placeholder: "migration schema göç şema" }),
        "More words the automatic choice looks for in a request, in any language.",
      ],
    ],
    save("skills", !!skill.isNew),
  );
  resizable("skillDialog");
}

/** `guardian` can be an example that is not saved yet. */
export function editGuardian(guardian = { isNew: true }) {
  form(
    guardian.isNew ? "New guardian" : guardian.name,
    [
      scopeField(guardian),
      nameField(guardian, "ui-layout-guardian"),
      areaField(guardian),
      [
        "folders",
        "More folders to watch",
        input({ value: guardian.folders || "", placeholder: "apps/web, packages/design" }),
        "Optional. For files Kahya would not recognise by itself. Separate with commas.",
      ],
      [
        "body",
        "Rules",
        h("textarea", {
          rows: 9,
          required: true,
          value: guardian.body || "",
          placeholder: "- Nothing overflows on a narrow screen\n- Spacing comes from the design scale",
        }),
        "What must hold after the change. One rule per line works best.",
      ],
      summaryField(guardian),
    ],
    save("guardians", !!guardian.isNew),
  );
  resizable("skillDialog");
}

/** A folder with a SKILL.md, as skills are handed around, with its scripts and references. */
export function addFromZip(kind) {
  const isGuardian = kind === "guardians";
  const file = input({ type: "file", accept: ".zip,.skill", required: true });
  form(
    isGuardian ? "Add a guardian from a zip" : "Add a skill from a zip",
    [
      ["file", "Zip file", file, "A folder with a SKILL.md, and any scripts, references and assets it uses."],
      scopeField({ isNew: true }),
      isGuardian
        ? areaField({})
        : ["auto", "When is it added?", select(Object.entries(KINDS), ""), "By its description, or always."],
    ],
    ({ scope, area = "", auto = "" }) => upload(kind, file.files[0], { scope, area, auto }),
    "Add",
    (added) => added && toast(`Added ${added.name}. Its scripts run in the container of the account that works.`),
  );
}

async function upload(kind, file, choices) {
  const send = async (more = {}) => {
    const query = new URLSearchParams({ ...choices, ...more });
    const response = await fetch(`/api/${kind}/import?${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/zip" },
      body: file,
    });
    return { status: response.status, answer: await response.json().catch(() => ({})) };
  };
  let { status, answer } = await send();
  if (status === 409) {
    if (!confirm(`${answer.error}. Replace it with this one?`)) throw new Error("Nothing was changed.");
    ({ status, answer } = await send({ replace: "yes" }));
  }
  if (status !== 200) throw new Error(answer.error || "The file could not be added");
  return answer;
}
