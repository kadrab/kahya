/** SQL of the themes the user added, each kept as the design file it was read from. */
export class ThemeStore {
  #db;

  constructor(db) {
    this.#db = db;
  }

  all() {
    return this.#db.all("SELECT * FROM themes ORDER BY name COLLATE NOCASE, id");
  }

  add(name, source) {
    const { lastInsertRowid } = this.#db.run(
      "INSERT INTO themes(name,source,created_at) VALUES(?,?,?)",
      ...[name, source, Date.now()],
    );
    return Number(lastInsertRowid);
  }

  remove(id) {
    this.#db.run("DELETE FROM themes WHERE id=?", id);
  }
}
