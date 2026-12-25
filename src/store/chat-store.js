/** What was said to and by the built-in coordinator. `conversation` is empty for the chat in the UI. */
export class ChatStore {
  #db;

  constructor(db) {
    this.#db = db;
  }

  add(role, text, taskId = null, conversation = "") {
    const { lastInsertRowid } = this.#db.run(
      "INSERT INTO chat(role,text,task_id,conversation,at) VALUES(?,?,?,?,?)",
      ...[role, text, taskId, conversation, Date.now()],
    );
    return Number(lastInsertRowid);
  }

  recent(limit = 200, conversation = "") {
    return this.#db.all(
      "SELECT * FROM (SELECT * FROM chat WHERE conversation=? ORDER BY id DESC LIMIT ?) ORDER BY id",
      conversation,
      limit,
    );
  }

  /** The conversation a message belongs to; empty for one from the UI or one that is not known. */
  conversationOf(id) {
    return this.#db.get("SELECT conversation FROM chat WHERE id=?", id)?.conversation || "";
  }
}
