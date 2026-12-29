const CARD_FIELDS = ["title", "body", "type", "priority", "project_id", "stage", "question", "suggestion"];
const TASK_FIELDS =
  "t.id, t.title, t.account_id, t.status, t.changed, t.verdict, t.applied_at, t.closed_at, t.updated_at";

/** SQL of the boards: cards, what was noted on them, the tasks that work on them and each workspace's standard. */
export class BoardStore {
  #db;

  constructor(db) {
    this.#db = db;
  }

  // --- cards
  /** The cards on the board; archived ones are left out. */
  cards(workspaceId) {
    return this.#db.all(
      "SELECT * FROM board_cards WHERE workspace_id=? AND archived_at IS NULL ORDER BY updated_at DESC, id DESC",
      workspaceId,
    );
  }

  /** Also finds an archived one. */
  card(id) {
    return this.#db.get("SELECT * FROM board_cards WHERE id=?", id);
  }

  addCard(card) {
    const now = Date.now();
    const { lastInsertRowid } = this.#db.run(
      `INSERT INTO board_cards(workspace_id,project_id,title,body,type,priority,stage,source,channel_id,thread_id,request_id,requested_by,created_at,updated_at)
       VALUES(@workspace_id,@project_id,@title,@body,@type,@priority,@stage,@source,@channel_id,@thread_id,@request_id,@requested_by,@now,@now)`,
      { ...card, now },
    );
    return Number(lastInsertRowid);
  }

  /** Changes the given fields and leaves the others. */
  updateCard(id, changes) {
    const fields = CARD_FIELDS.filter((field) => changes[field] !== undefined);
    const assignments = [...fields.map((field) => `${field}=@${field}`), "updated_at=@now"].join(", ");
    this.#db.run(`UPDATE board_cards SET ${assignments} WHERE id=@id`, {
      ...Object.fromEntries(fields.map((field) => [field, changes[field]])),
      ...{ id, now: Date.now() },
    });
  }

  archiveCard(id) {
    this.#db.run("UPDATE board_cards SET archived_at=?1, updated_at=?1 WHERE id=?2", { 1: Date.now(), 2: id });
  }

  /** How many cards wait for the owner's decision. */
  waiting() {
    return this.#db.get("SELECT count(*) n FROM board_cards WHERE stage='decision' AND archived_at IS NULL").n;
  }

  /** The cards of every workspace that wait for the owner, the most pressing first. */
  waitingCards() {
    return this.#db.all(
      `SELECT * FROM board_cards WHERE stage='decision' AND archived_at IS NULL
       ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, updated_at`,
    );
  }

  /** What the owner decided lately, newest first, with the card each decision is on. */
  decided(limit) {
    return this.#db.all(
      `SELECT n.id, n.text, n.at, c.id card_id, c.title, c.workspace_id FROM board_notes n
       JOIN board_cards c ON c.id = n.card_id WHERE n.kind='decision' ORDER BY n.id DESC LIMIT ?`,
      limit,
    );
  }

  // --- notes: rows are only added
  notes(cardId) {
    return this.#db.all("SELECT * FROM board_notes WHERE card_id=? ORDER BY id", cardId);
  }

  addNote(cardId, { author, kind, text }) {
    const now = Date.now();
    this.#db.run(
      "INSERT INTO board_notes(card_id,author,kind,text,at) VALUES(?,?,?,?,?)",
      cardId,
      author,
      kind,
      text,
      now,
    );
    this.#db.run("UPDATE board_cards SET updated_at=? WHERE id=?", now, cardId);
  }

  // --- the tasks that work on a card
  link(card, taskId) {
    this.#db.run(
      "INSERT OR IGNORE INTO board_card_tasks(card_id,task_id,workspace_id) VALUES(?,?,?)",
      ...[card.id, taskId, card.workspace_id],
    );
  }

  tasksOf(cardId) {
    return this.#db.all(
      `SELECT ${TASK_FIELDS} FROM board_card_tasks l JOIN tasks t ON t.id = l.task_id WHERE l.card_id=? ORDER BY t.id`,
      cardId,
    );
  }

  /** The tasks of every card on a board, each with the `card_id` it belongs to. */
  tasksOfBoard(workspaceId) {
    return this.#db.all(
      `SELECT l.card_id, ${TASK_FIELDS} FROM board_card_tasks l JOIN tasks t ON t.id = l.task_id
       JOIN board_cards c ON c.id = l.card_id WHERE c.workspace_id=? AND c.archived_at IS NULL ORDER BY t.id`,
      workspaceId,
    );
  }

  cardsOfTask(taskId) {
    return this.#db.all(
      `SELECT c.* FROM board_card_tasks l JOIN board_cards c ON c.id = l.card_id
       WHERE l.task_id=? AND c.archived_at IS NULL`,
      taskId,
    );
  }

  // --- the standard of a workspace's cards
  standard(workspaceId) {
    const row = this.#db.get("SELECT spec FROM board_standards WHERE workspace_id=?", workspaceId);
    return row ? JSON.parse(row.spec) : null;
  }

  saveStandard(workspaceId, spec) {
    this.#db.run(
      "INSERT INTO board_standards(workspace_id,spec) VALUES(?,?) ON CONFLICT(workspace_id) DO UPDATE SET spec=excluded.spec",
      ...[workspaceId, JSON.stringify(spec)],
    );
  }
}
