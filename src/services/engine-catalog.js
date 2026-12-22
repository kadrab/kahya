import { UserError } from "../errors.js";
import { slugify } from "../text.js";
import { customEngine, validateCustomSpec } from "../engines/custom.js";

/** Single source for built-in and user-defined CLI adapters. */
export class EngineCatalog {
  #db;
  #builtin;

  constructor(db, builtin) {
    this.#db = db;
    this.#builtin = new Map(builtin.map((engine) => [engine.id, engine]));
  }

  /** @returns {import("../engines/engine.js").Engine} */
  get(id) {
    if (this.#builtin.has(id)) return this.#builtin.get(id);
    const row = this.#db.get("SELECT * FROM engines WHERE id=?", id);
    if (!row) throw new UserError("Unknown CLI: " + id);
    return customEngine(row.id, row.name, JSON.parse(row.spec));
  }

  list() {
    const custom = this.#db.all("SELECT id FROM engines ORDER BY name").map((row) => this.get(row.id));
    return [...this.#builtin.values(), ...custom];
  }

  addCustom({ name, ...spec }) {
    const id = slugify(name);
    if (!id || this.list().some((engine) => engine.id === id))
      throw new UserError("Enter a valid name that is not in use");
    this.#db.run("INSERT INTO engines VALUES(?,?,?)", id, name.trim(), JSON.stringify(validateCustomSpec(spec)));
    return { id };
  }
}
