/** SQL of what only the owner can do: jobs done by hand, and the guests that ask for a board. */
export class OwnerStore {
  #db;

  constructor(db) {
    this.#db = db;
  }

  // --- jobs done by hand
  job(id) {
    const row = this.#db.get("SELECT * FROM owner_jobs WHERE id=?", id);
    return row && { ...row, steps: JSON.parse(row.steps) };
  }

  jobs(status, limit = 100) {
    return this.#db
      .all(
        "SELECT * FROM owner_jobs WHERE status IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT ?",
        JSON.stringify(status),
        limit,
      )
      .map((row) => ({ ...row, steps: JSON.parse(row.steps) }));
  }

  addJob({ workspaceId, threadId, title, why, steps, source }) {
    const { lastInsertRowid } = this.#db.run(
      "INSERT INTO owner_jobs(workspace_id,thread_id,title,why,steps,source,created_at) VALUES(?,?,?,?,?,?,?)",
      ...[workspaceId, threadId, title, why, JSON.stringify(steps), source, Date.now()],
    );
    return Number(lastInsertRowid);
  }

  settleJob(id, status, note) {
    this.#db.run("UPDATE owner_jobs SET status=?, note=?, settled_at=? WHERE id=?", status, note, Date.now(), id);
  }

  // --- guests of the boards
  guest(id) {
    return this.#db.get("SELECT * FROM board_guests WHERE id=?", id);
  }

  guestBySecret(hash) {
    return this.#db.get("SELECT * FROM board_guests WHERE secret_hash=?", hash);
  }

  guests(status) {
    return this.#db.all(
      "SELECT id,name,code,status,workspace_id,access,created_at,decided_at,last_seen_at FROM board_guests WHERE status=? ORDER BY id DESC",
      status,
    );
  }

  addGuest({ name, code, secretHash }) {
    const { lastInsertRowid } = this.#db.run(
      "INSERT INTO board_guests(name,code,secret_hash,created_at) VALUES(?,?,?,?)",
      ...[name, code, secretHash, Date.now()],
    );
    return Number(lastInsertRowid);
  }

  decideGuest(id, { status, workspaceId = null, access = "" }) {
    this.#db.run(
      "UPDATE board_guests SET status=?, workspace_id=?, access=?, decided_at=? WHERE id=?",
      ...[status, workspaceId, access, Date.now(), id],
    );
  }

  seenGuest(id) {
    this.#db.run("UPDATE board_guests SET last_seen_at=? WHERE id=?", Date.now(), id);
  }

  /** A request nobody answered in time is no longer open. */
  expireGuests(before) {
    this.#db.run(
      "UPDATE board_guests SET status='expired', decided_at=? WHERE status='pending' AND created_at<?",
      Date.now(),
      before,
    );
  }
}
