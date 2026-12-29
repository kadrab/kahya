export const LIVE = ["queued", "running"];
export const isLive = (task) => LIVE.includes(task.status);

// Work that stopped early can have changes too; hiding them would lose them.
const PENDING_APPROVAL =
  "status NOT IN ('queued','running') AND changed>0 AND applied_at IS NULL AND closed_at IS NULL";
/** SQL condition for live tasks and those waiting for approval. */
export const IS_OPEN = `(status IN ('queued','running') OR (${PENDING_APPROVAL}))`;
const HOUR = 3_600_000;
const asTurn = (row) => row && { ...row, guardians: JSON.parse(row.guardians) };

/** The only access point for task, turn and event records. Contains no business rules. */
export class TaskStore {
  #db;

  constructor(db) {
    this.#db = db;
  }

  find(id) {
    const row = this.#db.get("SELECT * FROM tasks WHERE id=?", id);
    return row && { ...row, skills: JSON.parse(row.skills) };
  }

  list({ workspace = null, account = null, limit = 200 } = {}) {
    return this.#db
      .all(
        `SELECT * FROM tasks WHERE (?1 IS NULL OR workspace_id=?1) AND (?2 IS NULL OR account_id=?2)
         ORDER BY updated_at DESC, id DESC LIMIT ?3`,
        { 1: workspace, 2: account, 3: limit },
      )
      .map((row) => ({ ...row, skills: JSON.parse(row.skills) }));
  }

  open() {
    return this.#db.all(`SELECT * FROM tasks WHERE ${IS_OPEN} ORDER BY updated_at DESC`);
  }

  /** Queued and running tasks with the turn that is waiting or running, oldest first. */
  live() {
    return this.#db.all(
      `SELECT t.id, t.title, t.workspace_id, t.account_id, t.project_id, t.profile, t.source, t.status,
              n.id turn_id, n.created_at queued_at, n.started_at
       FROM tasks t JOIN turns n ON n.id = (SELECT max(id) FROM turns WHERE task_id = t.id)
       WHERE t.status IN ('queued','running') ORDER BY n.id`,
    );
  }

  /** Tasks that ended most recently. */
  settled(limit) {
    return this.#db.all(
      "SELECT * FROM tasks WHERE status NOT IN ('queued','running') ORDER BY updated_at DESC, id DESC LIMIT ?",
      limit,
    );
  }

  /** What ended by itself since then; a task the user stopped is no news. */
  endedSince(at) {
    return this.#db.get("SELECT count(*) n FROM tasks WHERE status IN ('done','failed','limit') AND updated_at>?", at)
      .n;
  }

  /** `model` is chosen for this task alone; without one its account decides. */
  create({
    workspaceId,
    account,
    projectId,
    title,
    reason,
    source,
    clientId,
    skills,
    prompt,
    reviews,
    requestId,
    threadId = null,
    profile = "",
    model = "",
  }) {
    return this.#db.transaction(() => {
      const now = Date.now();
      const { lastInsertRowid } = this.#db.run(
        `INSERT INTO tasks(workspace_id,account_id,project_id,title,reason,source,client_id,skills,reviews_task_id,profile,thread_id,model,status,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'queued',?,?)`,
        ...[
          workspaceId,
          account.id,
          projectId,
          title,
          reason,
          source,
          clientId,
          JSON.stringify(skills),
          reviews ?? null,
          profile,
          threadId,
          model,
          now,
          now,
        ],
      );
      const id = Number(lastInsertRowid);
      this.#addTurn(id, account, { prompt, requestId, model }, now);
      return id;
    });
  }

  /** Applied changes no longer count as pending. */
  requeue(id, { account, prompt, source, clientId, requestId, model = "" }) {
    this.#db.transaction(() => {
      const now = Date.now();
      this.#addTurn(id, account, { prompt, requestId, model }, now);
      this.#db.run(
        `UPDATE tasks SET status='queued', source=?, client_id=?, changed=iif(applied_at IS NULL, changed, 0),
           applied_at=NULL, closed_at=NULL, updated_at=? WHERE id=?`,
        ...[source, clientId, now, id],
      );
    });
  }

  /** How many tasks of this account are queued or running. */
  liveOn(accountId) {
    return this.#db.get("SELECT count(*) n FROM tasks WHERE account_id=? AND status IN ('queued','running')", accountId)
      .n;
  }

  ofAccount(accountId) {
    return this.#db.all("SELECT * FROM tasks WHERE account_id=? ORDER BY id", accountId);
  }

  /** Takes the account's tasks off the approval list, for when their changes no longer exist. */
  closePendingOf(accountId) {
    this.#db.run(`UPDATE tasks SET closed_at=? WHERE account_id=? AND ${PENDING_APPROVAL}`, Date.now(), accountId);
  }

  rename(id, title) {
    this.#db.run("UPDATE tasks SET title=? WHERE id=?", title, id);
  }

  /** Empty: the model of its account. */
  setModel(id, model) {
    this.#db.run("UPDATE tasks SET model=? WHERE id=?", model, id);
  }

  setSession(id, session) {
    this.#db.run("UPDATE tasks SET session=? WHERE id=?", session, id);
  }

  markApplied(id) {
    this.#db.run("UPDATE tasks SET applied_at=? WHERE id=?", Date.now(), id);
  }

  markUndone(id) {
    this.#db.run("UPDATE tasks SET applied_at=NULL WHERE id=?", id);
  }

  reviewsOf(id) {
    return this.#db.all("SELECT id, account_id, status FROM tasks WHERE reviews_task_id=? ORDER BY id", id);
  }

  markClosed(id) {
    this.#db.run("UPDATE tasks SET closed_at=? WHERE id=?", Date.now(), id);
  }

  // --- turns
  queuedTurns() {
    return this.#db.all("SELECT * FROM turns WHERE status='queued' ORDER BY id").map(asTurn);
  }

  turns(taskId) {
    return this.#db.all("SELECT * FROM turns WHERE task_id=? ORDER BY id", taskId).map(asTurn);
  }

  turnCount(taskId) {
    return this.#db.get("SELECT count(*) n FROM turns WHERE task_id=?", taskId).n;
  }

  /** How many turns one message to the coordinator has led to so far. */
  turnsForRequest(requestId) {
    return this.#db.get("SELECT count(*) n FROM turns WHERE request_id=?", requestId).n;
  }

  /** How many turns the people in a followed chat have led to since then. What the user asked for there is not theirs. */
  turnsForConversation(conversation, since) {
    return this.#db.get(
      "SELECT count(*) n FROM turns t JOIN chat c ON c.id = t.request_id WHERE c.conversation=? AND c.role<>'user' AND t.created_at>=?",
      conversation,
      since,
    ).n;
  }

  lastTurn(taskId) {
    return asTurn(this.#db.get("SELECT * FROM turns WHERE task_id=? ORDER BY id DESC LIMIT 1", taskId));
  }

  startTurn(turn) {
    this.#db.transaction(() => {
      const now = Date.now();
      this.#db.run("UPDATE turns SET status='running', started_at=? WHERE id=?", now, turn.id);
      this.#db.run("UPDATE tasks SET status='running', updated_at=? WHERE id=?", now, turn.task_id);
    });
  }

  finishTurn(turn, result) {
    const { status, output = "", report = "", error = "", tokensIn = 0, tokensOut = 0, changed = 0 } = result;
    const { check = { status: "", output: "" }, guardians = [], verdict = "" } = result;
    this.#db.transaction(() => {
      const now = Date.now();
      this.#db.run(
        `UPDATE turns SET status=?, output=?, report=?, error=?, tokens_in=?, tokens_out=?,
           check_status=?, check_output=?, guardians=?, ended_at=? WHERE id=?`,
        ...[status, output, report, error, tokensIn, tokensOut],
        ...[check.status, check.output, JSON.stringify(guardians), now, turn.id],
      );
      this.#db.run(
        "UPDATE tasks SET status=?, changed=?, verdict=?, updated_at=? WHERE id=?",
        ...[status, changed, verdict, now, turn.task_id],
      );
    });
  }

  /** Work interrupted by a shutdown is marked failed instead of vanishing silently. */
  failInterrupted(message) {
    this.#db.transaction(() => {
      this.#db.run("UPDATE turns SET status='failed', error=?, ended_at=? WHERE status='running'", message, Date.now());
      this.#db.run("UPDATE tasks SET status='failed' WHERE status='running'");
    });
  }

  addEvent(turnId, { kind, text }) {
    this.#db.run("INSERT INTO events(turn_id,kind,text,at) VALUES(?,?,?,?)", turnId, kind, text, Date.now());
  }

  /** The latest events: the end of a long run says more than its beginning. */
  events(turnId, limit = 2000) {
    return this.#db.all(
      "SELECT kind,text FROM (SELECT * FROM events WHERE turn_id=? ORDER BY id DESC LIMIT ?) ORDER BY id",
      ...[turnId, limit],
    );
  }

  eventCount(turnId) {
    return this.#db.get("SELECT count(*) n FROM events WHERE turn_id=?", turnId).n;
  }

  // --- summaries
  accountUsage(accountId) {
    const since = (ms) =>
      this.#db.get(
        `SELECT count(*) turns, coalesce(sum(tokens_in),0) tin, coalesce(sum(tokens_out),0) tout
         FROM turns WHERE account_id=? AND created_at>?`,
        ...[accountId, Date.now() - ms],
      );
    return { h5: since(5 * HOUR), d7: since(7 * 24 * HOUR) };
  }

  accountHistory(accountId) {
    return this.#db.get(
      `SELECT coalesce(sum(status='done'),0) done, coalesce(sum(status='failed'),0) failed,
              coalesce(sum(applied_at IS NOT NULL),0) applied FROM tasks WHERE account_id=?`,
      accountId,
    );
  }

  #addTurn(taskId, account, { prompt, requestId = null, model }, now) {
    this.#db.run(
      "INSERT INTO turns(task_id,account_id,model,prompt,request_id,status,created_at) VALUES(?,?,?,?,?,'queued',?)",
      ...[taskId, account.id, model || account.model, prompt, requestId, now],
    );
  }
}
