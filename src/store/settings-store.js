export class SettingsStore {
  #db;

  constructor(db) {
    this.#db = db;
  }

  get(key) {
    return this.#db.get("SELECT value FROM settings WHERE key=?", key)?.value;
  }

  delete(key) {
    this.#db.run("DELETE FROM settings WHERE key=?", key);
  }

  /** Deletes every key that starts with `prefix`. */
  deleteAll(prefix) {
    this.#db.run("DELETE FROM settings WHERE substr(key, 1, ?)=?", prefix.length, prefix);
  }

  set(key, value) {
    this.#db.run("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", key, value);
  }
}
