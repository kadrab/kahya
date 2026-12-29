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

  find(id) {
    return this.#db.get("SELECT * FROM chat WHERE id=?", id);
  }

  /** The latest messages, oldest first; with `role` only those of one side. */
  recent(limit = 200, conversation = "", role = null) {
    return this.#db.all(
      `SELECT * FROM (SELECT * FROM chat WHERE conversation=?1 AND (?2 IS NULL OR role=?2) ORDER BY id DESC LIMIT ?3)
       ORDER BY id`,
      { 1: conversation, 2: role, 3: limit },
    );
  }

  /** The conversation a message belongs to; empty for one from the UI or one that is not known. */
  conversationOf(id) {
    return this.#db.get("SELECT conversation FROM chat WHERE id=?", id)?.conversation || "";
  }
}
