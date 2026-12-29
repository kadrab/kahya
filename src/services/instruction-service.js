import { UserError } from "../errors.js";
import { readZip } from "../runtime/zip-archive.js";
import { firstWords } from "./description-writer.js";
import { SHARED_SCOPE } from "./instruction-files.js";
import { readPack } from "./instruction-pack.js";

const keyOf = (kind, { scope, name }) => `${kind}/${scope}/${name}`;

/**
 * What the user does with skills and guardians: save, delete, have them described. Whatever is saved
 * can be used at once; a description that was left empty is written in the background.
 */
export class InstructionService {
  #libraries;
  #registry;
  #writer;
  #bus;
  #writing = new Map(); // by item, the run that writes its description

  constructor({ skills, guardians, registry, writer, bus }) {
    this.#libraries = { skill: skills, guardian: guardians };
    this.#registry = registry;
    this.#writer = writer;
    this.#bus = bus;
  }

  /** @param {"skill"|"guardian"} kind */
  list(kind) {
    return this.#libraries[kind].all().map((item) => ({ ...item, describing: this.#writing.has(keyOf(kind, item)) }));
  }

  /** `isNew` keeps a new item from replacing one that has the same name. */
  save(kind, item) {
    this.#save(kind, item, null);
  }

  /**
   * Adds one from a zip archive. What the user chose here counts, then what an earlier version of the same
   * item was set to, then what the archive says. `replace` allows it to take the place of that version.
   */
  add(kind, zip, { scope, replace = false, ...chosen }) {
    this.#requireScope(scope);
    const { item, field, pack } = readPack(readZip(zip));
    const earlier = this.#libraries[kind].find({ scope, name: item.name });
    if (earlier && !replace) throw new UserError(`There is already a ${kind} named "${item.name}" here`, 409);
    const setting = (key) => chosen[key] || earlier?.[key] || field(`kahya-${key}`);
    const settings = Object.fromEntries(["auto", "triggers", "area", "folders"].map((key) => [key, setting(key)]));
    this.#save(kind, { ...item, ...settings, scope, summary: field("kahya-summary") }, pack);
    return { name: item.name };
  }

  #save(kind, { isNew = false, ...item }, pack) {
    const library = this.#libraries[kind];
    this.#requireScope(item.scope);
    if (isNew && library.find(item)) throw new UserError(`There is already a ${kind} named "${item.name}" here`);
    const isDescribed = (key) => !!item[key]?.trim();
    const needed = kind === "skill" ? ["summary", "description"] : ["summary"];
    const missing = needed.filter((key) => !isDescribed(key));
    const instead = firstWords(item.description || item.body);
    if (missing.length && !instead)
      throw new UserError("Write the instructions first; the description comes from them");
    library.save({ ...item, ...Object.fromEntries(missing.map((key) => [key, instead])) }, pack);
    this.#changed();
    if (missing.length) this.#describe(kind, library.find(item), isDescribed);
  }

  /** Says what an item does, for one that came without a summary. Its other fields stay. */
  describe(kind, id) {
    this.#describe(kind, this.#require(kind, id), (key) => key !== "summary");
  }

  remove(kind, id) {
    this.#libraries[kind].remove(this.#require(kind, id));
    this.#changed();
  }

  /** Resolves when no description is being written any more. */
  async settled() {
    await Promise.all(this.#writing.values());
  }

  /** `keeps`: the fields the user wrote. */
  #describe(kind, item, keeps) {
    const key = keyOf(kind, item);
    if (this.#writing.has(key)) return;
    const run = this.#writer
      .write(kind, item)
      .then((written) => this.#fillIn(kind, item, written, keeps))
      .catch((error) => console.error(`Could not describe ${key}:`, error.message))
      .finally(() => {
        this.#writing.delete(key);
        this.#changed();
      });
    this.#writing.set(key, run);
    this.#changed();
  }

  /** The user may have changed or deleted the item in the meantime; theirs wins. */
  #fillIn(kind, item, written, keeps) {
    const library = this.#libraries[kind];
    const now = library.find(item);
    if (!now || JSON.stringify(now) !== JSON.stringify(item)) return;
    const wanted = Object.entries(written).filter(([key, value]) => value && !(keeps(key) && item[key]));
    library.save({ ...item, ...Object.fromEntries(wanted) });
  }

  #require(kind, id) {
    this.#requireScope(id.scope);
    const item = this.#libraries[kind].find(id);
    if (!item) throw new UserError(`There is no ${kind} named "${id.name}" here`, 404);
    return item;
  }

  #requireScope(scope) {
    if (scope !== SHARED_SCOPE) this.#registry.requireWorkspace(scope);
  }

  #changed() {
    this.#bus.emit("change", { what: "skills" });
  }
}
