// The audit log has its own file, so that writing it never waits for the working database.
// It holds what was said, not what was done: no diffs, no tool output. Rows are only ever added.
export const auditMigrations = [
  `
  CREATE TABLE chats(
    id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, title TEXT NOT NULL,
    workspace_id TEXT, workspace_name TEXT NOT NULL DEFAULT '', task_id INTEGER,
    started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX chats_by_update ON chats(updated_at);
  CREATE TABLE messages(
    id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL REFERENCES chats(id), role TEXT NOT NULL,
    actor TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT '', text TEXT NOT NULL,
    at INTEGER NOT NULL, vector BLOB, vector_model TEXT NOT NULL DEFAULT '');
  CREATE INDEX messages_by_chat ON messages(chat_id);
  CREATE INDEX messages_by_model ON messages(vector_model);
  CREATE VIRTUAL TABLE messages_fts USING fts5(
    text, content='messages', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
  CREATE TRIGGER messages_indexed AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts(rowid, text) VALUES (new.id, new.text);
  END;
  `,
];
