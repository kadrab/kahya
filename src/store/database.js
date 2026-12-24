import Sqlite from "better-sqlite3";
import { migrations } from "./migrations.js";

/** Thin layer over better-sqlite3: query shortcuts and versioned schema migrations. */
export class Database {
  #db;
  #schema;

  /** `schema` is the list of versions of this file's tables; the audit log has its own. */
  constructor(file, schema = migrations) {
    this.#schema = schema;
    this.#db = new Sqlite(file);
    this.#db.pragma("journal_mode = WAL");
    this.#db.pragma("foreign_keys = OFF"); // a migration may rebuild a table that others refer to
    this.#migrate();
    this.#db.pragma("foreign_keys = ON");
  }

  get(sql, ...params) {
    return this.#db.prepare(sql).get(...params);
  }

  all(sql, ...params) {
    return this.#db.prepare(sql).all(...params);
  }

  run(sql, ...params) {
    return this.#db.prepare(sql).run(...params);
  }

  transaction(fn) {
    return this.#db.transaction(fn)();
  }

  close() {
    this.#db.close();
  }

  #migrate() {
    const current = this.#db.pragma("user_version", { simple: true });
    this.#schema.slice(current).forEach((sql, i) =>
      this.transaction(() => {
        this.#db.exec(sql);
        if (this.#db.pragma("foreign_key_check").length) throw new Error("The database update left broken references");
        this.#db.pragma(`user_version = ${current + i + 1}`);
      }),
    );
  }
}
