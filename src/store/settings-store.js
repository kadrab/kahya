export class SettingsStore {
  #db;

  constructor(db) {
    this.#db = db;
  }

  get(key) {
    return this.#db.get("SELECT value FROM settings WHERE key=?", key)?.value;
  }

  set(key, value) {
    this.#db.run("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", key, value);
  }
}
