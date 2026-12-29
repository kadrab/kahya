const RUN_FIELDS =
  "t.id, t.thread_id, t.title, t.account_id, t.project_id, t.profile, t.status, t.changed, t.verdict, t.applied_at, t.closed_at, t.reviews_task_id, t.created_at, t.updated_at";
const FIELDS = [
  "title",
  "project_id",
  "folder_id",
  "pinned_at",
  "origin_task_id",
  "model",
  "work_account_id",
  "work_model",
];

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

  /** The archived ones, without the followed chats that were disconnected: those cannot come back. */
  archived() {
    return this.#db.all(
      "SELECT * FROM threads WHERE archived_at IS NOT NULL AND kind<>'telegram' ORDER BY archived_at DESC, id DESC",
    );
  }

  /** Also finds an archived one. */
  find(id) {
    return this.#db.get("SELECT * FROM threads WHERE id=?", id);
  }

  ofChannel(channelId) {
    return this.#db.get("SELECT * FROM threads WHERE channel_id=? AND archived_at IS NULL", channelId);
  }

  ofCard(cardId) {
    return this.#db.get("SELECT * FROM threads WHERE card_id=?", cardId);
  }

  /** The chat about a card that a task belongs to, as a list of at most one. */
  cardChatsOfTask(taskId) {
    return this.#db.all(
      "SELECT th.* FROM threads th JOIN tasks t ON t.thread_id = th.id WHERE t.id=? AND th.card_id IS NOT NULL",
      taskId,
    );
  }

  /** The chats about cards that one message to the coordinator led to work in. */
  cardChatsOfRequest(requestId) {
    return this.#db.all(
      `SELECT DISTINCT th.* FROM threads th JOIN tasks t ON t.thread_id = th.id JOIN turns n ON n.task_id = t.id
       WHERE n.request_id=? AND th.card_id IS NOT NULL`,
      requestId,
    );
  }

  add({
    kind,
    title,
    workspaceId = null,
    projectId = null,
    channelId = null,
    originTaskId = null,
    cardId = null,
    parentId = null,
  }) {
    const now = Date.now();
    const { lastInsertRowid } = this.#db.run(
      `INSERT INTO threads(kind,title,workspace_id,project_id,channel_id,origin_task_id,card_id,parent_id,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
      ...[kind, title, workspaceId, projectId, channelId, originTaskId, cardId, parentId, now, now],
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

  restore(id) {
    this.#db.run("UPDATE threads SET archived_at=NULL WHERE id=?", id);
  }

  /** Whether a task, card or job that came out of the chat belongs to a workspace other than this one. */
  worksElsewhere(id, workspaceId) {
    return ["tasks", "board_cards", "owner_jobs"].some((table) =>
      this.#db.get(`SELECT 1 FROM ${table} WHERE thread_id=? AND workspace_id<>? LIMIT 1`, id, workspaceId),
    );
  }

  /** Puts the chat somewhere else, so no longer under the chat it came from. Who works is chosen among the accounts of a workspace, so it does not come along. */
  move(id, { workspaceId, projectId, folderId }) {
    this.#db.run(
      `UPDATE threads SET project_id=?2, folder_id=?3, parent_id=NULL,
         work_account_id=iif(workspace_id IS ?1, work_account_id, NULL), work_model=iif(workspace_id IS ?1, work_model, ''),
         workspace_id=?1 WHERE id=?4`,
      { 1: workspaceId, 2: projectId, 3: folderId, 4: id },
    );
  }

  /** Deletes the chat and what was said in it. Its tasks, cards and jobs stay without a chat. */
  remove(id, conversation) {
    this.#db.transaction(() => {
      this.#db.run(
        "UPDATE turns SET request_id=NULL WHERE request_id IN (SELECT id FROM chat WHERE conversation=?)",
        conversation,
      );
      this.#db.run(
        "UPDATE board_cards SET request_id=NULL WHERE request_id IN (SELECT id FROM chat WHERE conversation=?)",
        conversation,
      );
      this.#db.run("DELETE FROM chat WHERE conversation=?", conversation);
      for (const table of ["tasks", "board_cards", "owner_jobs"])
        this.#db.run(`UPDATE ${table} SET thread_id=NULL WHERE thread_id=?`, id);
      this.#db.run("DELETE FROM threads WHERE id=?", id);
    });
  }

  /** The chosen models belong to an account that is gone. */
  forgetAccount(accountId, wasCoordinator) {
    this.#db.run("UPDATE threads SET work_account_id=NULL, work_model='' WHERE work_account_id=?", accountId);
    if (wasCoordinator) this.#db.run("UPDATE threads SET model='' WHERE model<>''");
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
