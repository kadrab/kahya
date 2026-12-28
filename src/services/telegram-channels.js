import fs from "node:fs";
import path from "node:path";
import { UserError } from "../errors.js";
import { TelegramError } from "../runtime/telegram-api.js";
import { slugify } from "../text.js";
import { CHANNEL_REPORT_HINT, channelBrief } from "./prompts.js";

/** What Kahya does with what someone writes: nothing, let the coordinator read it, or also let them ask for work. */
export const LEVELS = ["ignore", "listen", "command"];
const PREFIX = "telegram:";
const DAY_MS = 86_400_000;
const MAX_STARTS_PER_DAY = 500;
const TOKEN_SHAPE = /^\d+:[\w-]{20,}$/;
const NOT_ASKED = {
  left: 0,
  reason: "Nobody who may ask for work wrote this. Start nothing; answer or stay silent.",
};

export const conversationOf = (channelId) => PREFIX + channelId;

/**
 * The Telegram chats Kahya follows and the limits the user set for each: which workspace it works
 * for, who is heard there and how much they can ask for. The bot token is kept in a file of its
 * own, never in the database and never in an answer.
 */
export class TelegramChannels {
  #store;
  #tasks;
  #registry;
  #api;
  #bus;
  #dir;

  /** @param {object} options  `dir` is the folder of the token files. */
  constructor({ store, tasks, registry, api, bus, dir }) {
    this.#store = store;
    this.#tasks = tasks;
    this.#registry = registry;
    this.#api = api;
    this.#bus = bus;
    this.#dir = dir;
  }

  list() {
    return this.#store.channels().map(withConversation);
  }

  get(id) {
    const channel = this.find(id);
    if (!channel) throw new UserError("Telegram chat not found", 404);
    return channel;
  }

  /** Null when the chat was disconnected. */
  find(id) {
    const channel = this.#store.channel(id);
    return channel ? withConversation(channel) : null;
  }

  /** Checks the token and the chat with Telegram before anything is stored. */
  async add({ name, token, chat, workspace_id: workspaceId, project_id: projectId, ...settings }) {
    const workspace = this.#registry.requireWorkspace(workspaceId);
    const project = this.#projectIn(workspace.id, projectId);
    const secret = String(token ?? "").trim();
    if (!TOKEN_SHAPE.test(secret)) throw new UserError("Enter the bot token from BotFather. It looks like 123456:ABC…");
    const wanted = chatReference(chat);
    const [bot, found] = await this.#ask(() =>
      Promise.all([this.#api.getMe(secret), this.#api.getChat(secret, wanted)]),
    );
    const taken = this.#store.channelOfChat(String(bot.id), String(found.id));
    if (taken) throw new UserError(`This chat is already connected as "${taken.name}"`);
    const title = found.title || found.username || String(found.id);
    const channel = {
      ...checked({
        default_level: "ignore",
        listening: 1,
        can_reply: 1,
        starts_per_day: 20,
        ...settings,
        name: name?.trim() || title,
      }),
      ...{ workspace_id: workspace.id, project_id: project, bot_id: String(bot.id), bot_name: bot.username || "" },
      ...{ chat_id: String(found.id), chat_title: title, chat_type: found.type || "" },
    };
    const id = this.#freeId(slugify(channel.name) || "chat");
    fs.writeFileSync(this.#tokenFile(id), secret, { mode: 0o600 });
    this.#store.addChannel({ id, ...channel });
    this.#changed();
    return { id };
  }

  /** The workspace stays: the conversation remembers its reports, which must not reach another one. */
  update(id, changes) {
    const channel = this.get(id);
    const project =
      changes.project_id === undefined ? channel.project_id : this.#projectIn(channel.workspace_id, changes.project_id);
    this.#store.updateChannel(id, { ...checked({ ...channel, ...changes }), project_id: project });
    this.#changed();
  }

  /** Stops listening and deletes the token. What was written stays readable. */
  remove(id) {
    this.get(id);
    this.#store.removeChannel(id);
    fs.rmSync(this.#tokenFile(id), { force: true });
    this.#changed();
  }

  // --- who is heard
  participants(id) {
    return this.#store.participants(this.get(id).id);
  }

  setLevel(id, senderKey, level) {
    if (!LEVELS.includes(level)) throw new UserError("Unknown permission: " + level);
    if (!this.#store.participant(this.get(id).id, senderKey)) throw new UserError("Nobody by that key wrote here", 404);
    this.#store.setLevel(id, senderKey, level);
    this.#changed();
  }

  /**
   * Notes that `sender` wrote and returns what Kahya does with it. Someone new gets the level the
   * user chose for newcomers; while listening is off, nothing reaches the coordinator.
   */
  hear(channel, sender) {
    const { level } = this.#store.seeParticipant(channel.id, sender, channel.default_level);
    return channel.listening ? level : "ignore";
  }

  // --- for the listener
  /** One entry per bot, however many chats it is in: Telegram allows one listener per token. */
  bots() {
    const tokens = new Map();
    for (const channel of this.#store.channels())
      if (!tokens.has(channel.bot_id)) tokens.set(channel.bot_id, this.token(channel));
    return [...tokens].map(([id, token]) => ({ id, token }));
  }

  ofChat(botId, chatId) {
    const channel = this.#store.channelOfChat(String(botId), String(chatId));
    return channel && withConversation(channel);
  }

  token(channel) {
    return fs.readFileSync(this.#tokenFile(channel.id), "utf8").trim();
  }

  // --- for the coordinator
  /**
   * The limits of a conversation that reaches the coordinator from a chat, or null when the chat
   * was disconnected.
   * @returns {import("./coordinator.js").Outside|null}
   */
  conversation(conversationId) {
    const channel = conversationId.startsWith(PREFIX) && this.#store.channel(conversationId.slice(PREFIX.length));
    if (!channel) return null;
    const workspace = this.#registry.workspace(channel.workspace_id);
    // Also when the project was removed since: then nothing can start, rather than work elsewhere.
    const project = channel.project_id ? this.#registry.project(channel.project_id) : null;
    return {
      workspace: workspace.id,
      channelId: channel.id,
      project: project && { id: project.id, only: true },
      brief: channelBrief({
        ...{ name: channel.name, workspace: workspace.name, project: project?.name },
        canReply: !!channel.can_reply,
      }),
      onReport: CHANNEL_REPORT_HINT,
      budget: ({ asked }) => (asked ? this.#budget(channel) : NOT_ASKED),
    };
  }

  /** People outside spend the user's quota, so a chat has a number of task runs per 24 hours. */
  #budget(channel) {
    const used = this.#tasks.turnsForConversation(conversationOf(channel.id), Date.now() - DAY_MS);
    return {
      left: channel.starts_per_day - used,
      reason: `This chat has used its ${channel.starts_per_day} task runs of the last 24 hours. Start nothing more and say so in the chat.`,
    };
  }

  /** A chat works for a whole workspace or for one project of it. */
  #projectIn(workspaceId, projectId) {
    if (projectId == null || projectId === "") return null;
    const project = this.#registry.projects(workspaceId).find((item) => item.id === Number(projectId));
    if (!project)
      throw new UserError("That project belongs to another workspace, so this chat cannot work for it", 403);
    return project.id;
  }

  async #ask(call) {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof TelegramError)) throw error;
      if (error.code === 401) throw new UserError("Telegram does not know this bot token");
      if (/chat not found/i.test(error.message))
        throw new UserError(
          "The bot cannot see that chat. Add the bot to it first; in a channel, as an administrator.",
        );
      throw new UserError(`Telegram: ${error.message}`, 502);
    }
  }

  #tokenFile(id) {
    return path.join(this.#dir, `${id}.token`);
  }

  #freeId(base) {
    for (let n = 1; ; n++) {
      const id = n === 1 ? base : `${base}-${n}`;
      if (!this.#store.hasChannel(id)) return id;
    }
  }

  #changed() {
    this.#bus.emit("telegram-changed");
    this.#bus.emit("change", { what: "telegram" });
  }
}

const withConversation = (channel) => ({ ...channel, conversation: conversationOf(channel.id) });

/** A numeric id, an @name, or the address of a public chat. */
function chatReference(chat) {
  const text = String(chat ?? "")
    .trim()
    .replace(/^https?:\/\/t\.me\//, "");
  if (!text) throw new UserError("Enter the chat id or the @name of the chat");
  return /^-?\d+$/.test(text) || text.startsWith("@") ? text : "@" + text;
}

/** The settings the user can change, in the form they are stored. */
function checked({ name, default_level: level, listening, can_reply: canReply, starts_per_day: starts }) {
  if (!String(name ?? "").trim()) throw new UserError("Enter a name for the chat");
  if (!LEVELS.includes(level)) throw new UserError("Unknown permission: " + level);
  const perDay = Number(starts);
  if (!Number.isInteger(perDay) || perDay < 0 || perDay > MAX_STARTS_PER_DAY)
    throw new UserError(`Task runs per day must be a whole number from 0 to ${MAX_STARTS_PER_DAY}`);
  return {
    name: String(name).trim(),
    default_level: level,
    listening: listening ? 1 : 0,
    can_reply: canReply ? 1 : 0,
    starts_per_day: perDay,
  };
}
