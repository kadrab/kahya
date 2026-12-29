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
  // A Telegram chat the coordinator follows. Its workspace is the only one its messages can start work in,
  // and the chat keeps a conversation of its own, apart from the one in the UI.
  `
  CREATE TABLE telegram_channels(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    bot_id TEXT NOT NULL, bot_name TEXT NOT NULL DEFAULT '', chat_id TEXT NOT NULL,
    chat_title TEXT NOT NULL DEFAULT '', chat_type TEXT NOT NULL DEFAULT '',
    default_level TEXT NOT NULL DEFAULT 'ignore', listening INTEGER NOT NULL DEFAULT 1,
    can_reply INTEGER NOT NULL DEFAULT 1, starts_per_day INTEGER NOT NULL DEFAULT 20,
    created_at INTEGER NOT NULL, removed_at INTEGER);
  CREATE UNIQUE INDEX active_telegram_chats ON telegram_channels(bot_id, chat_id) WHERE removed_at IS NULL;
  CREATE TABLE telegram_participants(
    channel_id TEXT NOT NULL REFERENCES telegram_channels(id), sender_key TEXT NOT NULL, name TEXT NOT NULL,
    username TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, level TEXT NOT NULL,
    first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, PRIMARY KEY(channel_id, sender_key));
  CREATE TABLE telegram_messages(
    id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT NOT NULL REFERENCES telegram_channels(id),
    message_id INTEGER NOT NULL, direction TEXT NOT NULL, sender_key TEXT NOT NULL, sender_name TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, reply_to INTEGER, at INTEGER NOT NULL,
    UNIQUE(channel_id, message_id));
  CREATE INDEX telegram_messages_by_channel ON telegram_messages(channel_id, id);
  ALTER TABLE chat ADD COLUMN conversation TEXT NOT NULL DEFAULT '';
  CREATE INDEX chat_by_conversation ON chat(conversation, id);
  `,
  // The board of a workspace: cards the user follows the work on. A card and the tasks that work on it
  // are held together by the workspace, so a card can never follow a task of another one.
  `
  CREATE UNIQUE INDEX tasks_in_workspace ON tasks(id, workspace_id);
  CREATE TABLE board_cards(
    id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL REFERENCES workspaces(id), project_id INTEGER,
    title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'normal', stage TEXT NOT NULL, question TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL, channel_id TEXT REFERENCES telegram_channels(id), requested_by TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER,
    UNIQUE(id, workspace_id),
    FOREIGN KEY(project_id, workspace_id) REFERENCES projects(id, workspace_id));
  CREATE INDEX board_cards_by_workspace ON board_cards(workspace_id, stage);
  CREATE TABLE board_notes(
    id INTEGER PRIMARY KEY AUTOINCREMENT, card_id INTEGER NOT NULL REFERENCES board_cards(id), author TEXT NOT NULL,
    kind TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX board_notes_by_card ON board_notes(card_id, id);
  CREATE TABLE board_card_tasks(
    card_id INTEGER NOT NULL, task_id INTEGER NOT NULL, workspace_id TEXT NOT NULL, PRIMARY KEY(card_id, task_id),
    FOREIGN KEY(card_id, workspace_id) REFERENCES board_cards(id, workspace_id),
    FOREIGN KEY(task_id, workspace_id) REFERENCES tasks(id, workspace_id));
  CREATE INDEX board_cards_by_task ON board_card_tasks(task_id);
  CREATE TABLE board_standards(workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id), spec TEXT NOT NULL);
  `,
  // A deleted account that has past tasks keeps its row for their history.
  `
  ALTER TABLE accounts ADD COLUMN removed_at INTEGER;
  `,
  // The user's own order in the menu. A pin can only sit in a folder of its own workspace.
  `
  CREATE TABLE pin_folders(
    id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL REFERENCES workspaces(id), name TEXT NOT NULL,
    created_at INTEGER NOT NULL, UNIQUE(id, workspace_id));
  CREATE TABLE pins(
    id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL REFERENCES workspaces(id), folder_id INTEGER,
    kind TEXT NOT NULL, ref TEXT NOT NULL, title TEXT NOT NULL, created_at INTEGER NOT NULL,
    UNIQUE(kind, ref),
    FOREIGN KEY(folder_id, workspace_id) REFERENCES pin_folders(id, workspace_id));
  `,
  // Every conversation is a chat of its own. It belongs to one workspace from its first task on, and the
  // tasks it led to are listed under it. Older tasks and the single chat there was before get a chat each.
  `
  CREATE TABLE threads(
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT NOT NULL,
    workspace_id TEXT REFERENCES workspaces(id), project_id INTEGER, folder_id INTEGER,
    channel_id TEXT REFERENCES telegram_channels(id), origin_task_id INTEGER, pinned_at INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER,
    FOREIGN KEY(project_id, workspace_id) REFERENCES projects(id, workspace_id),
    FOREIGN KEY(folder_id, workspace_id) REFERENCES pin_folders(id, workspace_id));
  CREATE INDEX threads_by_workspace ON threads(workspace_id, updated_at);
  ALTER TABLE tasks ADD COLUMN thread_id INTEGER REFERENCES threads(id);
  CREATE INDEX tasks_by_thread ON tasks(thread_id);
  ALTER TABLE pin_folders ADD COLUMN project_id INTEGER;
  ALTER TABLE board_cards ADD COLUMN thread_id INTEGER REFERENCES threads(id);
  ALTER TABLE board_cards ADD COLUMN suggestion TEXT NOT NULL DEFAULT '';

  INSERT INTO threads(kind,title,workspace_id,channel_id,created_at,updated_at)
    SELECT 'telegram', name, workspace_id, id, created_at, created_at FROM telegram_channels WHERE removed_at IS NULL;
  INSERT INTO threads(kind,title,created_at,updated_at)
    SELECT 'coordinator', 'Earlier chat', min(at), max(at) FROM chat WHERE conversation='' HAVING count(*) > 0;
  UPDATE chat SET conversation = 'thread:' || (SELECT id FROM threads WHERE kind='coordinator') WHERE conversation='';
  UPDATE settings SET key = key || ':thread:' || (SELECT id FROM threads WHERE kind='coordinator')
    WHERE key LIKE 'coord-session:%' AND instr(substr(key, 15), ':') = 0
      AND EXISTS (SELECT 1 FROM threads WHERE kind='coordinator');
  UPDATE tasks SET thread_id = (
    SELECT th.id FROM turns n JOIN chat c ON c.id = n.request_id
    JOIN threads th ON c.conversation = 'thread:' || th.id
      OR (th.channel_id IS NOT NULL AND c.conversation = 'telegram:' || th.channel_id)
    WHERE n.task_id = tasks.id LIMIT 1);
  INSERT INTO threads(kind,title,workspace_id,project_id,origin_task_id,created_at,updated_at)
    SELECT 'direct', title, workspace_id, project_id, id, created_at, updated_at FROM tasks WHERE thread_id IS NULL;
  UPDATE tasks SET thread_id = (SELECT id FROM threads WHERE origin_task_id = tasks.id) WHERE thread_id IS NULL;

  CREATE TRIGGER task_stays_in_the_workspace_of_its_chat BEFORE INSERT ON tasks WHEN NEW.thread_id IS NOT NULL
  BEGIN
    SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: a task belongs to the workspace of its chat')
    WHERE EXISTS (SELECT 1 FROM threads
                  WHERE id = NEW.thread_id AND workspace_id IS NOT NULL AND workspace_id <> NEW.workspace_id);
  END;
  CREATE TRIGGER task_moves_only_within_its_workspace BEFORE UPDATE OF thread_id ON tasks WHEN NEW.thread_id IS NOT NULL
  BEGIN
    SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: a task belongs to the workspace of its chat')
    WHERE EXISTS (SELECT 1 FROM threads
                  WHERE id = NEW.thread_id AND workspace_id IS NOT NULL AND workspace_id <> NEW.workspace_id);
  END;
  CREATE TRIGGER chat_keeps_its_workspace BEFORE UPDATE OF workspace_id ON threads WHEN OLD.workspace_id IS NOT NULL
  BEGIN
    SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: a chat stays in its workspace')
    WHERE NEW.workspace_id IS NOT OLD.workspace_id;
  END;

  CREATE TABLE owner_jobs(
    id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    thread_id INTEGER REFERENCES threads(id), title TEXT NOT NULL, why TEXT NOT NULL DEFAULT '',
    steps TEXT NOT NULL DEFAULT '[]', source TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'waiting',
    note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, settled_at INTEGER);
  CREATE TABLE board_guests(
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, code TEXT NOT NULL, secret_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending', workspace_id TEXT REFERENCES workspaces(id), access TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL, decided_at INTEGER, last_seen_at INTEGER);
  `,
  `
  CREATE TABLE themes(
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, source TEXT NOT NULL, created_at INTEGER NOT NULL);
  `,
  // A chat can be moved while nothing it led to belongs to another workspace, and remembers which
  // model answers and who works. A followed chat can belong to one project of its workspace.
  `
  ALTER TABLE threads ADD COLUMN model TEXT NOT NULL DEFAULT '';
  ALTER TABLE threads ADD COLUMN work_account_id TEXT REFERENCES accounts(id);
  ALTER TABLE threads ADD COLUMN work_model TEXT NOT NULL DEFAULT '';
  ALTER TABLE tasks ADD COLUMN model TEXT NOT NULL DEFAULT '';
  ALTER TABLE telegram_channels ADD COLUMN project_id INTEGER REFERENCES projects(id);

  DROP TRIGGER chat_keeps_its_workspace;
  CREATE TRIGGER chat_with_work_keeps_its_workspace BEFORE UPDATE OF workspace_id ON threads
  WHEN NEW.workspace_id IS NOT OLD.workspace_id
  BEGIN
    SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: a chat stays in its workspace')
    WHERE (OLD.workspace_id IS NOT NULL AND (NEW.workspace_id IS NULL OR OLD.channel_id IS NOT NULL))
       OR EXISTS (SELECT 1 FROM tasks WHERE thread_id = OLD.id AND workspace_id <> NEW.workspace_id);
  END;
  CREATE TRIGGER channel_project_is_in_its_workspace BEFORE UPDATE OF project_id ON telegram_channels
  WHEN NEW.project_id IS NOT NULL
  BEGIN
    SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: a followed chat works for a project of its workspace')
    WHERE NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.project_id AND workspace_id = NEW.workspace_id);
  END;
  CREATE TRIGGER new_channel_project_is_in_its_workspace BEFORE INSERT ON telegram_channels
  WHEN NEW.project_id IS NOT NULL
  BEGIN
    SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: a followed chat works for a project of its workspace')
    WHERE NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.project_id AND workspace_id = NEW.workspace_id);
  END;
  `,
  // What the guardians of a workspace found in the changes of a turn.
  "ALTER TABLE turns ADD COLUMN guardians TEXT NOT NULL DEFAULT '[]';",
  // The message in a chat that led to a card. Cards from before take it from their first task.
  `
  ALTER TABLE board_cards ADD COLUMN request_id INTEGER REFERENCES chat(id);
  UPDATE board_cards SET request_id = (
    SELECT n.request_id FROM board_card_tasks l JOIN turns n ON n.task_id = l.task_id
    WHERE l.card_id = board_cards.id AND n.request_id IN (SELECT id FROM chat) ORDER BY n.id LIMIT 1)
  WHERE thread_id IS NOT NULL;
  `,
  // Work from a followed chat or the board gets a chat of its own with the coordinator, under the chat
  // it came from. What the coordinator started before moves there, with what was noted about it.
  `
  ALTER TABLE threads ADD COLUMN card_id INTEGER REFERENCES board_cards(id);
  ALTER TABLE threads ADD COLUMN parent_id INTEGER REFERENCES threads(id);
  CREATE UNIQUE INDEX one_chat_per_card ON threads(card_id) WHERE card_id IS NOT NULL;
  CREATE TEMP TABLE moving AS
    SELECT min(l.card_id) card_id, t.id task_id, t.title, t.updated_at
    FROM board_card_tasks l JOIN tasks t ON t.id = l.task_id JOIN threads th ON th.id = t.thread_id
    WHERE t.source = 'coordinator' AND th.kind IN ('telegram','direct') GROUP BY t.id;
  INSERT INTO threads(kind,title,workspace_id,project_id,card_id,parent_id,created_at,updated_at)
    SELECT 'coordinator', (SELECT title FROM moving WHERE card_id = c.id ORDER BY task_id LIMIT 1),
      c.workspace_id, c.project_id, c.id,
      (SELECT id FROM threads WHERE id = c.thread_id AND kind = 'telegram'),
      c.created_at, (SELECT max(updated_at) FROM moving WHERE card_id = c.id)
    FROM board_cards c WHERE c.id IN (SELECT card_id FROM moving);
  UPDATE tasks SET thread_id = (
      SELECT th.id FROM moving m JOIN threads th ON th.card_id = m.card_id WHERE m.task_id = tasks.id)
    WHERE id IN (SELECT task_id FROM moving);
  UPDATE tasks SET thread_id = (SELECT r.thread_id FROM tasks r WHERE r.id = tasks.reviews_task_id)
    WHERE reviews_task_id IN (SELECT task_id FROM moving);
  UPDATE chat SET conversation = (SELECT 'card:' || card_id FROM moving WHERE task_id = chat.task_id)
    WHERE role IN ('coordinator','error') AND conversation LIKE 'telegram:%'
      AND task_id IN (SELECT task_id FROM moving);
  DELETE FROM threads WHERE kind = 'direct' AND origin_task_id IN (SELECT task_id FROM moving)
    AND id NOT IN (SELECT thread_id FROM tasks WHERE thread_id IS NOT NULL)
    AND id NOT IN (SELECT thread_id FROM board_cards WHERE thread_id IS NOT NULL)
    AND id NOT IN (SELECT thread_id FROM owner_jobs WHERE thread_id IS NOT NULL);
  DROP TABLE moving;
  `,
];
