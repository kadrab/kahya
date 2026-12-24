import fs from "node:fs";
import path from "node:path";
import { UserError } from "../errors.js";
import { defaultSkills } from "./default-skills.js";

export const SHARED_SCOPE = "shared";
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FILE = "SKILL.md";
const SEEDED = ".seeded.json"; // default skills this installation already received
const field = (text, name) => new RegExp(`^\\s*${name}:\\s*(.+)$`, "m").exec(text)?.[1]?.trim() || "";
const oneLine = (text) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();

/** What Kahya needs beyond name and description goes under `metadata`, which CLIs pass over. */
function frontMatter({ name, description, auto, triggers }) {
  const metadata = [
    ["kahya-auto", oneLine(auto)],
    ["kahya-triggers", oneLine(triggers)],
  ].filter(([, value]) => value);
  return [
    `name: ${name}`,
    `description: ${oneLine(description)}`,
    ...(metadata.length ? ["metadata:", ...metadata.map(([key, value]) => `  ${key}: ${value}`)] : []),
  ].join("\n");
}

/**
 * Skill files: shared by all workspaces or specific to one.
 *
 * @typedef {object} Skill
 * @property {string} scope
 * @property {string} name
 * @property {string} description
 * @property {string} auto      A kind of task that always gets this skill, or "".
 * @property {string} triggers  Extra words for the automatic choice.
 * @property {string} text      The whole file.
 */
export class SkillLibrary {
  #root;

  constructor(root) {
    this.#root = root;
  }

  /** @returns {Skill[]} */
  all() {
    return fs.readdirSync(this.#root).flatMap((scope) => this.#inScope(scope));
  }

  /** @returns {Skill[]} */
  forWorkspace(workspaceId) {
    return [...this.#inScope(SHARED_SCOPE), ...this.#inScope(workspaceId)];
  }

  folder(skill) {
    return path.join(this.#root, skill.scope, skill.name);
  }

  /** What is left out keeps its value, so editing the text in the UI does not drop `auto`. */
  save({ scope, name, description, body = "", auto, triggers }) {
    if (!NAME.test(name || "") || !NAME.test(scope || ""))
      throw new UserError("A name can only contain lowercase letters, digits and hyphens");
    if (!description?.trim()) throw new UserError("A description is required; automatic selection uses it");
    const folder = this.folder({ scope, name });
    const previous = this.#inScope(scope).find((skill) => skill.name === name) || { auto: "", triggers: "" };
    const head = frontMatter({
      ...{ name, description },
      ...{ auto: auto ?? previous.auto, triggers: triggers ?? previous.triggers },
    });
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, FILE), `---\n${head}\n---\n\n${body}\n`);
  }

  /** Adds default skills that are new to this installation. Existing files are never overwritten. */
  seed() {
    const list = path.join(this.#root, SHARED_SCOPE, SEEDED);
    const known = new Set(fs.existsSync(list) ? JSON.parse(fs.readFileSync(list, "utf8")) : []);
    for (const skill of defaultSkills) {
      if (!known.has(skill.name) && !fs.existsSync(this.folder({ scope: SHARED_SCOPE, name: skill.name })))
        this.save({ scope: SHARED_SCOPE, ...skill });
      known.add(skill.name);
    }
    fs.mkdirSync(path.dirname(list), { recursive: true });
    fs.writeFileSync(list, JSON.stringify([...known]));
  }

  #inScope(scope) {
    const folder = path.join(this.#root, scope);
    if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) return [];
    return fs
      .readdirSync(folder)
      .filter((name) => fs.existsSync(path.join(folder, name, FILE)))
      .map((name) => {
        const text = fs.readFileSync(path.join(folder, name, FILE), "utf8");
        const head = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] || "";
        return {
          ...{ scope, name, text, description: field(head, "description") },
          ...{ auto: field(head, "kahya-auto"), triggers: field(head, "kahya-triggers") },
        };
      });
  }
}
