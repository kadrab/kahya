export class ChatStore {
  #db;

  constructor(db) {
    this.#db = db;
  }

  add(role, text, taskId = null) {
    const { lastInsertRowid } = this.#db.run(
      "INSERT INTO chat(role,text,task_id,at) VALUES(?,?,?,?)",
      role,
      text,
      taskId,
      Date.now(),
    );
    return Number(lastInsertRowid);
  }

  recent(limit = 200) {
    return this.#db.all("SELECT * FROM (SELECT * FROM chat ORDER BY id DESC LIMIT ?) ORDER BY id", limit);
  }
}
