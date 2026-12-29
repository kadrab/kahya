const CHANNEL_FIELDS = ["name", "project_id", "default_level", "listening", "can_reply", "starts_per_day"];

/** SQL of the Telegram chats Kahya follows: their settings, who writes there and what was written. */
export class TelegramStore {
  #db;

  constructor(db) {
    this.#db = db;
  }

  // --- channels
  channels() {
    return this.#db.all("SELECT * FROM telegram_channels WHERE removed_at IS NULL ORDER BY created_at, rowid");
  }

  channel(id) {
    return this.#db.get("SELECT * FROM telegram_channels WHERE id=? AND removed_at IS NULL", id);
  }

  /** Also finds a disconnected one; its id stays taken because its messages are kept. */
  hasChannel(id) {
    return !!this.#db.get("SELECT 1 FROM telegram_channels WHERE id=?", id);
  }

  channelOfChat(botId, chatId) {
    return this.#db.get(
      "SELECT * FROM telegram_channels WHERE bot_id=? AND chat_id=? AND removed_at IS NULL",
      botId,
      chatId,
    );
  }

  addChannel(channel) {
    this.#db.run(
      `INSERT INTO telegram_channels(id,name,workspace_id,project_id,bot_id,bot_name,chat_id,chat_title,chat_type,
         default_level,listening,can_reply,starts_per_day,created_at)
       VALUES(@id,@name,@workspace_id,@project_id,@bot_id,@bot_name,@chat_id,@chat_title,@chat_type,
         @default_level,@listening,@can_reply,@starts_per_day,@created_at)`,
      { ...channel, created_at: Date.now() },
    );
  }

  updateChannel(id, channel) {
    const assignments = CHANNEL_FIELDS.map((field) => `${field}=@${field}`).join(", ");
    this.#db.run(`UPDATE telegram_channels SET ${assignments} WHERE id=@id`, {
      id,
      ...Object.fromEntries(CHANNEL_FIELDS.map((field) => [field, channel[field]])),
    });
  }

  removeChannel(id) {
    this.#db.run("UPDATE telegram_channels SET removed_at=? WHERE id=?", Date.now(), id);
  }

  // --- who writes there
  participants(channelId) {
    return this.#db.all(
      `SELECT p.*, (SELECT count(*) FROM telegram_messages m
                    WHERE m.channel_id = p.channel_id AND m.sender_key = p.sender_key) messages
       FROM telegram_participants p WHERE p.channel_id=? ORDER BY p.last_seen_at DESC`,
      channelId,
    );
  }

  participant(channelId, senderKey) {
    return this.#db.get(
      "SELECT * FROM telegram_participants WHERE channel_id=? AND sender_key=?",
      channelId,
      senderKey,
    );
  }

  /** Notes that this sender wrote, and adds them with `level` when they are new. Names change; the key does not. */
  seeParticipant(channelId, { key, name, username, kind }, level) {
    const now = Date.now();
    this.#db.run(
      `INSERT INTO telegram_participants(channel_id,sender_key,name,username,kind,level,first_seen_at,last_seen_at)
       VALUES(?,?,?,?,?,?,?,?)
       ON CONFLICT(channel_id, sender_key) DO UPDATE SET
         name=excluded.name, username=excluded.username, kind=excluded.kind, last_seen_at=excluded.last_seen_at`,
      ...[channelId, key, name, username, kind, level, now, now],
    );
    return this.participant(channelId, key);
  }

  setLevel(channelId, senderKey, level) {
    this.#db.run(
      "UPDATE telegram_participants SET level=? WHERE channel_id=? AND sender_key=?",
      ...[level, channelId, senderKey],
    );
  }

  // --- messages
  /** False when Telegram delivered this message before. */
  addMessage({ channelId, messageId, direction, senderKey, senderName, level = "", text, replyTo = null, at }) {
    const { changes } = this.#db.run(
      `INSERT OR IGNORE INTO telegram_messages(channel_id,message_id,direction,sender_key,sender_name,level,text,reply_to,at)
       VALUES(?,?,?,?,?,?,?,?,?)`,
      ...[channelId, messageId, direction, senderKey, senderName, level, text, replyTo, at],
    );
    return changes > 0;
  }

  /**
   * The latest of what was written in the chat, oldest first, together with what the owner
   * and the coordinator said to each other in that conversation.
   */
  timeline(channelId, conversation, limit) {
    return this.#db.all(
      `SELECT * FROM (
         SELECT 'message' kind, id, message_id, direction, sender_key, sender_name, level, text, reply_to, NULL task_id, at
         FROM telegram_messages WHERE channel_id=?
         UNION ALL
         SELECT 'note', id, NULL, role, '', '', '', text, NULL, task_id, at
         FROM chat WHERE conversation=? AND role IN ('user','coordinator','error','divider')
         ORDER BY at DESC, id DESC LIMIT ?)
       ORDER BY at, id`,
      ...[channelId, conversation, limit],
    );
  }
}
