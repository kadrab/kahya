import { UserError } from "../errors.js";
import { slugify } from "../text.js";

/**
 * The stages a card goes through. Their meaning is fixed, because Kahya moves cards by it: a card
 * with a running task is "doing", one whose result waits for the owner is "review". Their names
 * belong to the workspace.
 */
export const STAGES = ["inbox", "decision", "ready", "doing", "review", "done"];
export const PRIORITIES = ["low", "normal", "high", "urgent"];

const MAX_TYPES = 12;
const NAME_LENGTH = 40;
const TEXT_LENGTH = 2000;

const STAGE_NAMES = {
  inbox: "Inbox",
  decision: "Needs your decision",
  ready: "Ready",
  doing: "In progress",
  review: "To review",
  done: "Done",
};

const TYPES = [
  { id: "feature", name: "Feature", template: "Goal:\n\nDone when:\n- \n\nOut of scope:\n" },
  { id: "bug", name: "Bug", template: "What happens:\n\nExpected:\n\nHow to reproduce:\n\nSeen in:\n" },
  { id: "test", name: "Test result", template: "Failing check:\n\nWhat it reported:\n\nSuspected cause:\n" },
  { id: "analysis", name: "Analysis", template: "Question:\n\nFindings:\n\nRecommendation:\n" },
  { id: "chore", name: "Chore", template: "What to do:\n\nDone when:\n" },
];

const RULES = `One card is one outcome; split what can be finished separately.
The title says what changes, in a few words.
Before work starts, the card says when it is done.
What only the owner can settle goes to "Needs your decision" with one precise question.`;

/** What a workspace starts with; the owner changes it per workspace. `auto`: work on a new card starts by itself. */
export const defaultStandard = () => ({
  stages: { ...STAGE_NAMES },
  types: TYPES.map((type) => ({ ...type })),
  rules: RULES,
  auto: true,
});

/** A saved standard may be older than a stage or field that was added since. */
export const withDefaults = (saved) => {
  const base = defaultStandard();
  return saved ? { ...base, ...saved, stages: { ...base.stages, ...saved.stages } } : base;
};

/** The standard in the form it is stored, or a UserError that says what is wrong with it. */
export function checkStandard({ stages = {}, types = [], rules = "", auto = true } = {}) {
  if (!Array.isArray(types) || !types.length) throw new UserError("A board needs at least one card type");
  if (types.length > MAX_TYPES) throw new UserError(`A board can have ${MAX_TYPES} card types at most`);
  const checked = types.map(checkType);
  const twice = checked.find((type, i) => checked.findIndex((other) => other.id === type.id) !== i);
  if (twice) throw new UserError(`Two card types are named "${twice.name}"`);
  return {
    stages: Object.fromEntries(STAGES.map((id) => [id, short(stages[id]) || STAGE_NAMES[id]])),
    types: checked,
    rules: String(rules ?? "")
      .trim()
      .slice(0, TEXT_LENGTH),
    auto: !!auto,
  };
}

const short = (text) =>
  String(text ?? "")
    .trim()
    .slice(0, NAME_LENGTH);

/** A type keeps its id when it is renamed, so the cards that have it keep their type. */
function checkType({ id, name, template = "" }) {
  const label = short(name);
  const key = slugify(id) || slugify(label);
  if (!label || !key) throw new UserError("Every card type needs a name");
  return { id: key, name: label, template: String(template ?? "").slice(0, TEXT_LENGTH) };
}
