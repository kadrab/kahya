/** SQL of what the user pinned under a workspace in the menu, and the folders they sorted it into. */
export class PinStore {
  #db;

  constructor(db) {
    this.#db = db;
  }

  // --- folders
  folders() {
    return this.#db.all("SELECT * FROM pin_folders ORDER BY name COLLATE NOCASE, id");
  }

  folder(id) {
    return this.#db.get("SELECT * FROM pin_folders WHERE id=?", id);
  }

  addFolder(workspaceId, name, projectId = null) {
    const { lastInsertRowid } = this.#db.run(
      "INSERT INTO pin_folders(workspace_id,name,project_id,created_at) VALUES(?,?,?,?)",
      ...[workspaceId, name, projectId, Date.now()],
    );
    return Number(lastInsertRowid);
  }

  updateFolder(id, { name, projectId }) {
    this.#db.run("UPDATE pin_folders SET name=?, project_id=? WHERE id=?", name, projectId, id);
  }

  /** What was in the folder stays pinned, directly under the workspace. */
  removeFolder(id) {
    this.#db.transaction(() => {
      this.#db.run("UPDATE pins SET folder_id=NULL WHERE folder_id=?", id);
      this.#db.run("UPDATE threads SET folder_id=NULL WHERE folder_id=?", id);
      this.#db.run("DELETE FROM pin_folders WHERE id=?", id);
    });
  }

  // --- pins, in the order they were pinned
  pins() {
    return this.#db.all("SELECT * FROM pins ORDER BY id");
  }

  pin(id) {
    return this.#db.get("SELECT * FROM pins WHERE id=?", id);
  }

  pinOf(kind, ref) {
    return this.#db.get("SELECT * FROM pins WHERE kind=? AND ref=?", kind, ref);
  }

  addPin({ workspaceId, folderId, kind, ref, title }) {
    const { lastInsertRowid } = this.#db.run(
      "INSERT INTO pins(workspace_id,folder_id,kind,ref,title,created_at) VALUES(?,?,?,?,?,?)",
      ...[workspaceId, folderId, kind, ref, title, Date.now()],
    );
    return Number(lastInsertRowid);
  }

  movePin(id, folderId) {
    this.#db.run("UPDATE pins SET folder_id=? WHERE id=?", folderId, id);
  }

  removePin(id) {
    this.#db.run("DELETE FROM pins WHERE id=?", id);
  }
}
