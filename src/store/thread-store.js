const RUN_FIELDS =
  "t.id, t.thread_id, t.title, t.account_id, t.project_id, t.profile, t.status, t.changed, t.verdict, t.applied_at, t.closed_at, t.reviews_task_id, t.created_at, t.updated_at";
const FIELDS = ["title", "project_id", "folder_id", "pinned_at", "origin_task_id"];

/** SQL of the chats: one row per conversation, and the tasks each of them led to. */
export class ThreadStore {
  #db;

  constructor(db) {
    this.#db = db;
  }

  /** The chats that were not archived, the one used last first. */
  list() {
    return this.#db.all("SELECT * FROM threads WHERE archived_at IS NULL ORDER BY updated_at DESC, id DESC");
  }

  /** Also finds an archived one. */
  find(id) {
    return this.#db.get("SELECT * FROM threads WHERE id=?", id);
  }

  ofChannel(channelId) {
    return this.#db.get("SELECT * FROM threads WHERE channel_id=? AND archived_at IS NULL", channelId);
  }

  add({ kind, title, workspaceId = null, projectId = null, channelId = null, originTaskId = null }) {
    const now = Date.now();
    const { lastInsertRowid } = this.#db.run(
      `INSERT INTO threads(kind,title,workspace_id,project_id,channel_id,origin_task_id,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?)`,
      ...[kind, title, workspaceId, projectId, channelId, originTaskId, now, now],
    );
    return Number(lastInsertRowid);
  }

  /** Gives a chat its workspace. One that has a workspace keeps it; the database refuses anything else. */
  bind(id, workspaceId, projectId) {
    this.#db.run(
      "UPDATE threads SET workspace_id=?, project_id=coalesce(project_id, ?) WHERE id=? AND workspace_id IS NULL",
      ...[workspaceId, projectId, id],
    );
  }

  /** Changes the given fields and leaves the others. */
  update(id, changes) {
    const fields = FIELDS.filter((field) => changes[field] !== undefined);
    if (!fields.length) return;
    this.#db.run(`UPDATE threads SET ${fields.map((field) => `${field}=@${field}`).join(", ")} WHERE id=@id`, {
      ...Object.fromEntries(fields.map((field) => [field, changes[field]])),
      id,
    });
  }

  /** Something was said or done in the chat; it moves to the top of its list. */
  touch(id) {
    this.#db.run("UPDATE threads SET updated_at=? WHERE id=?", Date.now(), id);
  }

  archive(id) {
    this.#db.run("UPDATE threads SET archived_at=? WHERE id=?", Date.now(), id);
  }

  // --- the tasks of a chat
  setThread(taskId, threadId) {
    this.#db.run("UPDATE tasks SET thread_id=? WHERE id=?", threadId, taskId);
  }

  /** The tasks a chat led to, oldest first. */
  runs(threadId) {
    return this.#db.all(`SELECT ${RUN_FIELDS} FROM tasks t WHERE t.thread_id=? ORDER BY t.id`, threadId);
  }

  /** The tasks of every chat that is not archived, each with its `thread_id`. */
  allRuns() {
    return this.#db.all(
      `SELECT ${RUN_FIELDS} FROM tasks t JOIN threads th ON th.id = t.thread_id
       WHERE th.archived_at IS NULL ORDER BY t.id`,
    );
  }
}
