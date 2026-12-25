const CHAT_COLUMNS =
  "c.id, c.kind, c.ref, c.title, c.workspace_id, c.workspace_name, c.task_id, c.started_at, c.updated_at";

/** SQL of the audit log: chats, their messages, and the two indexes a search reads. */
export class AuditStore {
  #db;

  /** @param {import("./database.js").Database} db  Opened with `auditMigrations`. */
  constructor(db) {
    this.#db = db;
  }

  /** Returns the chat with this reference, creating it on first use. */
  openChat({ ref, kind, title, workspaceId = null, workspaceName = "", taskId = null }) {
    const existing = this.#db.get("SELECT id FROM chats WHERE ref=?", ref);
    if (existing) return existing.id;
    const now = Date.now();
    const { lastInsertRowid } = this.#db.run(
      "INSERT INTO chats(ref,kind,title,workspace_id,workspace_name,task_id,started_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
      ...[ref, kind, title, workspaceId, workspaceName, taskId, now, now],
    );
    return Number(lastInsertRowid);
  }

  renameChat(ref, title) {
    this.#db.run("UPDATE chats SET title=? WHERE ref=?", title, ref);
  }

  latestChat(kind) {
    return this.#db.get("SELECT * FROM chats WHERE kind=? ORDER BY id DESC LIMIT 1", kind);
  }

  addMessage(chatId, { role, actor = "", kind, status = "", text }) {
    return this.#db.transaction(() => {
      const now = Date.now();
      const { lastInsertRowid } = this.#db.run(
        "INSERT INTO messages(chat_id,role,actor,kind,status,text,at) VALUES(?,?,?,?,?,?,?)",
        ...[chatId, role, actor, kind, status, text, now],
      );
      this.#db.run("UPDATE chats SET updated_at=? WHERE id=?", now, chatId);
      return Number(lastInsertRowid);
    });
  }

  /**
   * Newest first, with the actors that wrote in each chat.
   * @param {{ workspaces: string[], coordinator: boolean }} scope  Whose chats to list; the chat with
   *   the built-in coordinator belongs to no workspace.
   */
  chats({ workspaces, coordinator }, limit = 200) {
    return this.#db.all(
      `SELECT ${CHAT_COLUMNS},
              (SELECT count(*) FROM messages m WHERE m.chat_id = c.id) messages,
              (SELECT group_concat(DISTINCT nullif(m.actor, '')) FROM messages m WHERE m.chat_id = c.id) actors
       FROM chats c
       WHERE c.workspace_id IN (SELECT value FROM json_each(?)) OR (c.workspace_id IS NULL AND ?)
       ORDER BY c.updated_at DESC, c.id DESC LIMIT ?`,
      ...[JSON.stringify(workspaces), coordinator ? 1 : 0, limit],
    );
  }

  chat(id) {
    return this.#db.get(`SELECT ${CHAT_COLUMNS} FROM chats c WHERE c.id=?`, id);
  }

  messages(chatId) {
    return this.#db.all(
      "SELECT id, role, actor, kind, status, text, at FROM messages WHERE chat_id=? ORDER BY id",
      chatId,
    );
  }

  // --- search
  /** Messages that have no vector of this model yet. */
  withoutVector(model, limit) {
    return this.#db.all("SELECT id, text FROM messages WHERE vector_model<>? ORDER BY id LIMIT ?", model, limit);
  }

  saveVector(id, model, vector) {
    const bytes = Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
    this.#db.run("UPDATE messages SET vector=?, vector_model=? WHERE id=?", bytes, model, id);
  }

  /** @returns {{ id: number, vector: Float32Array }[]} */
  vectors(model) {
    return this.#db
      .all("SELECT id, vector FROM messages WHERE vector_model=?", model)
      .map(({ id, vector }) => ({ id, vector: new Float32Array(vector.buffer, vector.byteOffset, vector.length / 4) }));
  }

  /**
   * Ids of messages that contain one of the terms, best match first.
   * @param {{ text: string, prefix: boolean }[]} terms  `prefix`: also words that only start with it.
   */
  keywordMatches(terms, limit) {
    if (!terms.length) return [];
    const query = terms.map(({ text, prefix }) => `"${text.replaceAll('"', "")}"${prefix ? "*" : ""}`).join(" OR ");
    return this.#db
      .all("SELECT rowid id FROM messages_fts WHERE messages_fts MATCH ? ORDER BY rank LIMIT ?", query, limit)
      .map((row) => row.id);
  }

  /** The messages with these ids, each with its chat. */
  hits(ids) {
    if (!ids.length) return [];
    return this.#db.all(
      `SELECT m.id, m.chat_id, m.role, m.actor, m.kind, m.text, m.at,
              c.title, c.kind chat_kind, c.ref, c.workspace_id, c.workspace_name, c.task_id
       FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.id IN (${ids.map(() => "?").join(",")})`,
      ...ids,
    );
  }
}
