import fs from "node:fs";
import path from "node:path";
import { UserError } from "../errors.js";
import { fieldOf, frontMatter, splitText } from "./front-matter.js";

export const SHARED_SCOPE = "shared";
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const isName = (name) => NAME.test(name || "");

/**
 * Instructions the user can edit, one folder each, shared by all workspaces or specific to one:
 * `<root>/<scope>/<name>/<file>`, with whatever scripts and references came with them next to it.
 * Knows the shape of the files and not what they are for.
 *
 * @typedef {{ scope: string, name: string, text: string, body: string, files: string[], field: (name: string) => string }} InstructionFile
 *   `files`: what lies next to the instructions, as paths inside the folder.
 * @typedef {{ text: string, files: import("../runtime/zip-archive.js").ArchivedFile[] }} Pack
 *   A folder of instructions from somewhere else: the text of its main file and all the others.
 */
export class InstructionFiles {
  #root;
  #file;

  constructor(root, file) {
    this.#root = root;
    this.#file = file;
  }

  /** @returns {InstructionFile[]} */
  all() {
    return fs.readdirSync(this.#root).flatMap((scope) => this.inScope(scope));
  }

  /** @returns {InstructionFile[]} */
  forWorkspace(workspaceId) {
    return [...this.inScope(SHARED_SCOPE), ...this.inScope(workspaceId)];
  }

  folder({ scope, name }) {
    return path.join(this.#root, scope, name);
  }

  /**
   * With a `pack`, the folder becomes that pack; without one, the files next to the text stay. Lines of
   * the front matter that Kahya does not know, such as `allowed-tools`, are kept either way.
   *
   * @param {object} item
   * @param {Pack|null} [pack]
   */
  write({ scope, name, description, metadata, body }, pack = null) {
    requireNames({ scope, name });
    const folder = this.folder({ scope, name });
    const main = path.join(folder, this.#file);
    const before = pack ? pack.text : fs.existsSync(main) ? fs.readFileSync(main, "utf8") : "";
    if (pack) fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
    for (const { path: file, data, executable } of pack?.files ?? []) {
      const target = path.join(folder, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data, { mode: executable ? 0o755 : 0o644 });
    }
    const head = frontMatter({ name, description, metadata }, splitText(before).head);
    fs.writeFileSync(main, `---\n${head}\n---\n\n${body}\n`);
  }

  remove({ scope, name }) {
    requireNames({ scope, name });
    fs.rmSync(this.folder({ scope, name }), { recursive: true, force: true });
  }

  /** @returns {InstructionFile[]} */
  inScope(scope) {
    const folder = path.join(this.#root, scope);
    if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) return [];
    return fs
      .readdirSync(folder)
      .filter((name) => fs.existsSync(path.join(folder, name, this.#file)))
      .map((name) => {
        const text = fs.readFileSync(path.join(folder, name, this.#file), "utf8");
        const { head, body } = splitText(text);
        const files = this.#filesNextTo(path.join(folder, name));
        return { scope, name, text, body, files, field: (key) => fieldOf(head, key) };
      });
  }

  #filesNextTo(folder) {
    return fs
      .readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
      .filter((file) => file !== this.#file)
      .sort();
  }
}

/** The names become folders, so nothing else may get through. */
function requireNames({ scope, name }) {
  if (!isName(name) || !isName(scope))
    throw new UserError("A name can only contain lowercase letters, digits and hyphens");
}
