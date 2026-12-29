import fs from "node:fs";
import path from "node:path";
import { UserError } from "../errors.js";
import { defaultSkills } from "./default-skills.js";
import { InstructionFiles, SHARED_SCOPE } from "./instruction-files.js";

const FILE = "SKILL.md";
const SEEDED = ".seeded.json"; // default skills this installation already received

/**
 * Skill files: shared by all workspaces or specific to one.
 *
 * @typedef {object} Skill
 * @property {string} scope
 * @property {string} name
 * @property {string} summary      What it does, for the person who looks at the list.
 * @property {string} description  When to use it, for the automatic choice and the CLI.
 * @property {string} auto         A kind of task that always gets this skill, or "".
 * @property {string} triggers     Extra words for the automatic choice.
 * @property {string} body         The instructions.
 * @property {string} text         The whole file.
 * @property {string[]} files      Scripts, references and assets that came with it.
 */
export class SkillLibrary {
  #root;
  #files;

  constructor(root) {
    this.#root = root;
    this.#files = new InstructionFiles(root, FILE);
  }

  /** @returns {Skill[]} */
  all() {
    return this.#files.all().map(asSkill);
  }

  /** @returns {Skill[]} */
  forWorkspace(workspaceId) {
    return this.#files.forWorkspace(workspaceId).map(asSkill);
  }

  /** @returns {Skill|undefined} */
  find({ scope, name }) {
    return this.#files
      .inScope(scope)
      .map(asSkill)
      .find((skill) => skill.name === name);
  }

  folder(skill) {
    return this.#files.folder(skill);
  }

  /** What is left out keeps its value, so a caller that only knows the text does not drop `auto`. */
  save({ scope, name, description, body = "", ...given }, pack = null) {
    if (!description?.trim()) throw new UserError("A description is required; automatic selection uses it");
    const previous = this.find({ scope: String(scope), name });
    const kept = (key) => given[key] ?? previous?.[key];
    const metadata = {
      "kahya-summary": kept("summary"),
      "kahya-auto": kept("auto"),
      "kahya-triggers": kept("triggers"),
    };
    this.#files.write({ scope, name, description, metadata, body }, pack);
  }

  remove(skill) {
    this.#files.remove(skill);
  }

  /**
   * Adds default skills that are new to this installation. Existing files are never overwritten; one
   * from before summaries existed only gets that line, and only while it still is the default skill.
   */
  seed() {
    const list = path.join(this.#root, SHARED_SCOPE, SEEDED);
    const known = new Set(fs.existsSync(list) ? JSON.parse(fs.readFileSync(list, "utf8")) : []);
    for (const skill of defaultSkills) {
      const installed = this.find({ scope: SHARED_SCOPE, name: skill.name });
      if (!known.has(skill.name) && !installed) this.save({ scope: SHARED_SCOPE, ...skill });
      else if (installed && !installed.summary && installed.body === skill.body)
        this.save({ ...installed, summary: skill.summary });
      known.add(skill.name);
    }
    fs.mkdirSync(path.dirname(list), { recursive: true });
    fs.writeFileSync(list, JSON.stringify([...known]));
  }
}

const asSkill = ({ scope, name, text, body, files, field }) => ({
  ...{ scope, name, text, body, files },
  summary: field("kahya-summary"),
  description: field("description"),
  auto: field("kahya-auto"),
  triggers: field("kahya-triggers"),
});
