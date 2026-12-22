import Sqlite from "better-sqlite3";
import { migrations } from "./migrations.js";

/** Thin layer over better-sqlite3: query shortcuts and versioned schema migrations. */
export class Database {
  #db;

  constructor(file) {
    this.#db = new Sqlite(file);
    this.#db.pragma("journal_mode = WAL");
    this.#db.pragma("foreign_keys = ON");
    this.#migrate();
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
    migrations.slice(current).forEach((sql, i) =>
      this.transaction(() => {
        this.#db.exec(sql);
        this.#db.pragma(`user_version = ${current + i + 1}`);
      }),
    );
  }
}
