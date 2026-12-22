import fs from "node:fs";
import path from "node:path";
import { UserError } from "../errors.js";
import { defaultSkills } from "./default-skills.js";

export const SHARED_SCOPE = "shared";
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FILE = "SKILL.md";
const STOP_WORDS = new Set("the and for with that this when from into use add make".split(" "));
const STEM_LENGTH = 5; // roughly evens out word endings: testing, tests -> testi, tests

/** Skill files: shared by all workspaces or specific to one. */
export class SkillLibrary {
  #root;

  constructor(root) {
    this.#root = root;
  }

  all() {
    return fs.readdirSync(this.#root).flatMap((scope) => this.#inScope(scope));
  }

  forWorkspace(workspaceId) {
    return [...this.#inScope(SHARED_SCOPE), ...this.#inScope(workspaceId)];
  }

  folder(skill) {
    return path.join(this.#root, skill.scope, skill.name);
  }

  save({ scope, name, description, body = "" }) {
    if (!NAME.test(name || "") || !NAME.test(scope || ""))
      throw new UserError("A name can only contain lowercase letters, digits and hyphens");
    if (!description?.trim()) throw new UserError("A description is required; automatic selection uses it");
    const folder = this.folder({ scope, name });
    fs.mkdirSync(folder, { recursive: true });
    const summary = description.replace(/\s+/g, " ").trim();
    fs.writeFileSync(path.join(folder, FILE), `---\nname: ${name}\ndescription: ${summary}\n---\n\n${body}\n`);
  }

  /** Skill names that match the task text by words, for when none were selected. */
  suggest(prompt, workspaceId, max = 3) {
    const wanted = keywords(prompt);
    return this.forWorkspace(workspaceId)
      .map((skill) => ({
        name: skill.name,
        score: [...keywords(`${skill.name} ${skill.description}`)].filter((word) => wanted.has(word)).length,
      }))
      .filter((match) => match.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, max)
      .map((match) => match.name);
  }

  seed() {
    if (fs.existsSync(path.join(this.#root, SHARED_SCOPE))) return;
    for (const skill of defaultSkills) this.save({ scope: SHARED_SCOPE, ...skill });
  }

  #inScope(scope) {
    const folder = path.join(this.#root, scope);
    if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) return [];
    return fs
      .readdirSync(folder)
      .filter((name) => fs.existsSync(path.join(folder, name, FILE)))
      .map((name) => {
        const text = fs.readFileSync(path.join(folder, name, FILE), "utf8");
        return { scope, name, description: /^description:\s*(.+)$/m.exec(text)?.[1]?.trim() || "", text };
      });
  }
}

const keywords = (text) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
      .map((word) => word.slice(0, STEM_LENGTH)),
  );
