// Each item is one schema version. Never edit a released item; append a new one.
// Composite foreign keys: a task cannot point to an account or project of another workspace.
export const migrations = [
  `
  CREATE TABLE workspaces(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, hints TEXT NOT NULL DEFAULT '',
    default_account_id TEXT, share_reports INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE engines(id TEXT PRIMARY KEY, name TEXT NOT NULL, spec TEXT NOT NULL);
  CREATE TABLE accounts(
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), name TEXT NOT NULL,
    engine TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', local_url TEXT NOT NULL DEFAULT '',
    good_at TEXT NOT NULL DEFAULT '', auth TEXT, quota TEXT, created_at INTEGER NOT NULL,
    UNIQUE(id, workspace_id));
  CREATE TABLE projects(
    id INTEGER PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE, UNIQUE(id, workspace_id));
  CREATE TABLE clients(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, engine TEXT NOT NULL, workspace_id TEXT REFERENCES workspaces(id),
    token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, last_seen_at INTEGER, revoked_at INTEGER);
  CREATE TABLE tasks(
    id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL, account_id TEXT NOT NULL, project_id INTEGER,
    title TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, client_id TEXT REFERENCES clients(id),
    skills TEXT NOT NULL DEFAULT '[]', session TEXT, status TEXT NOT NULL, changed INTEGER NOT NULL DEFAULT 0,
    applied_at INTEGER, closed_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    FOREIGN KEY(account_id, workspace_id) REFERENCES accounts(id, workspace_id),
    FOREIGN KEY(project_id, workspace_id) REFERENCES projects(id, workspace_id));
  CREATE TABLE turns(
    id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES tasks(id), account_id TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '', prompt TEXT NOT NULL, output TEXT NOT NULL DEFAULT '', report TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, started_at INTEGER, ended_at INTEGER);
  CREATE TABLE events(
    id INTEGER PRIMARY KEY AUTOINCREMENT, turn_id INTEGER NOT NULL REFERENCES turns(id), kind TEXT NOT NULL,
    text TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX events_by_turn ON events(turn_id);
  CREATE INDEX turns_by_account ON turns(account_id, created_at);
  CREATE TABLE chat(
    id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, text TEXT NOT NULL, task_id INTEGER, at INTEGER NOT NULL);
  CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  INSERT INTO workspaces(id, name, color, share_reports) VALUES('coordinator', 'Coordinator', '#8a90a6', 0);
  `,
  `
  ALTER TABLE workspaces ADD COLUMN network TEXT NOT NULL DEFAULT 'limited';
  ALTER TABLE workspaces ADD COLUMN allowed_hosts TEXT NOT NULL DEFAULT '';
  `,
  `
  ALTER TABLE projects ADD COLUMN setup_command TEXT NOT NULL DEFAULT '';
  ALTER TABLE projects ADD COLUMN check_command TEXT NOT NULL DEFAULT '';
  ALTER TABLE accounts ADD COLUMN auto_resume INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE accounts ADD COLUMN paused_until INTEGER;
  ALTER TABLE tasks ADD COLUMN verdict TEXT NOT NULL DEFAULT '';
  ALTER TABLE tasks ADD COLUMN reviews_task_id INTEGER REFERENCES tasks(id);
  ALTER TABLE turns ADD COLUMN check_status TEXT NOT NULL DEFAULT '';
  ALTER TABLE turns ADD COLUMN check_output TEXT NOT NULL DEFAULT '';
  `,
  // A folder may only be active once; removed projects keep their row for the task history.
  `
  CREATE TABLE new_projects(
    id INTEGER PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), name TEXT NOT NULL,
    path TEXT NOT NULL, setup_command TEXT NOT NULL DEFAULT '', check_command TEXT NOT NULL DEFAULT '',
    copy_history INTEGER NOT NULL DEFAULT 1, removed_at INTEGER, UNIQUE(id, workspace_id));
  INSERT INTO new_projects(id, workspace_id, name, path, setup_command, check_command)
    SELECT id, workspace_id, name, path, setup_command, check_command FROM projects;
  DROP TABLE projects;
  ALTER TABLE new_projects RENAME TO projects;
  CREATE UNIQUE INDEX active_project_paths ON projects(path) WHERE removed_at IS NULL;
  ALTER TABLE turns ADD COLUMN request_id INTEGER REFERENCES chat(id);
  CREATE INDEX turns_by_request ON turns(request_id);
  `,
  // A task can run under a predefined agent profile; a connection can use code mode instead of MCP.
  `
  ALTER TABLE tasks ADD COLUMN profile TEXT NOT NULL DEFAULT '';
  ALTER TABLE clients ADD COLUMN mode TEXT NOT NULL DEFAULT 'mcp';
  ALTER TABLE clients ADD COLUMN skill_path TEXT NOT NULL DEFAULT '';
  `,
  // A connection that runs scripts is stored as `script`; it was `code` before.
  `
  UPDATE clients SET mode = 'script' WHERE mode = 'code';
  `,
];
