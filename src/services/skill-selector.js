import { foldText } from "../text.js";

const STOP_WORDS = new Set(
  "the and for with that this when from into use add make bir ve ile icin bunu sunu".split(" "),
);
const STEM_LENGTH = 5; // roughly evens out word endings: testing, tests -> testi, tests
const MAX_MATCHED = 3;
const MAX_SKILLS = 6;

/**
 * Chooses the skills of a task, so nobody has to name them. Three sources, in this order: what the
 * sender asked for, skills that belong to every task of this kind (`auto`), and skills whose
 * description or trigger words appear in the request.
 */
export class SkillSelector {
  #library;

  /** @param {import("./skill-library.js").SkillLibrary} library */
  constructor(library) {
    this.#library = library;
  }

  /**
   * @param {{ workspaceId: string, prompt: string, kind: string, wanted?: string[]|null, byWords?: boolean }} task
   *   `kind`: what the task is, for example "code" or "research". `byWords`: also match the request.
   * @returns {string[]} Skill names.
   */
  select({ workspaceId, prompt, kind, wanted, byWords = true }) {
    const available = this.#library.forWorkspace(workspaceId);
    const named = (wanted || []).filter((name) => available.some((skill) => skill.name === name));
    const always = available.filter((skill) => skill.auto && skill.auto === kind).map((skill) => skill.name);
    const matched = byWords ? this.#match(prompt, available) : [];
    return [...new Set([...named, ...always, ...matched])].slice(0, MAX_SKILLS);
  }

  #match(prompt, skills) {
    const asked = keywords(prompt);
    return skills
      .map((skill) => ({ name: skill.name, score: overlap(asked, skill) }))
      .filter((match) => match.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_MATCHED)
      .map((match) => match.name);
  }
}

const overlap = (asked, skill) =>
  [...keywords(`${skill.name} ${skill.description} ${skill.triggers}`)].filter((word) => asked.has(word)).length;

const keywords = (text) =>
  new Set(
    foldText(text)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
      .map((word) => word.slice(0, STEM_LENGTH)),
  );
