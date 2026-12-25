import { cosine } from "../runtime/embedder.js";
import { clip, foldText } from "../text.js";
import { nameFromPrompt } from "./chat-namer.js";

const MAX_TEXT = 20_000;
const BATCH = 16;
const CANDIDATES = 200;
const RANK_OFFSET = 60; // the usual constant of reciprocal rank fusion
const SNIPPET = 240;
const STEM_LENGTH = 5;
const SENDERS = { user: "You", coordinator: "Coordinator" };
const NEW_CONVERSATION = "divider";
const TELEGRAM = "telegram:";

/** Code is the work, not the conversation; the audit log keeps only what was said. */
export const withoutCode = (text) =>
  String(text ?? "")
    .replace(/<REPORT>[\s\S]*?<\/REPORT>/g, "")
    .replace(/```[\s\S]*?(?:```|$)/g, "[code omitted]")
    .trim();

/**
 * Keeps every request that reaches Kahya and every answer an agent wrote, as chats, and finds them
 * again by meaning. It listens to what the other services announce; none of them know it exists.
 */
export class AuditLog {
  #store;
  #embedder;
  #registry;
  #tasks;
  #clients;
  #bus;
  #coordinatorChat = null;
  #startNewChat = false;
  #indexing = Promise.resolve();

  constructor({ store, embedder, registry, tasks, clients, bus }) {
    this.#store = store;
    this.#embedder = embedder;
    this.#registry = registry;
    this.#tasks = tasks;
    this.#clients = clients;
    this.#bus = bus;
    bus.on("task-queued", (id) => this.#guard(() => this.#recordRequest(id)));
    bus.on("task-finished", ({ task, turn }) => this.#guard(() => this.#recordAnswer(task, turn)));
    bus.on("chat-message", (message) => this.#guard(() => this.#recordChat(message)));
    bus.on("channel-message", (message) => this.#guard(() => this.#recordChannel(message)));
  }

  /** @param {import("./callers.js").Caller} caller */
  chats(caller, limit) {
    const workspaces = this.#registry.workspaces().filter((workspace) => caller.canReadChats(workspace));
    const scope = { workspaces: workspaces.map((workspace) => workspace.id), coordinator: caller.canReadChats(null) };
    return this.#store.chats(scope, limit);
  }

  /** A chat without what was said in it, for showing its name. */
  summary(id, caller) {
    const chat = this.#store.chat(id);
    return chat && this.#canRead(caller, chat) ? chat : null;
  }

  chat(id, caller) {
    const chat = this.#store.chat(id);
    return chat && this.#canRead(caller, chat) ? { ...chat, messages: this.#store.messages(chat.id) } : null;
  }

  /**
   * Chats that are about `query`, best first: who was asked, who answered and when. Combines
   * matching words with closeness in meaning, so a search in one language finds a chat in another.
   */
  async search(query, caller, limit = 20) {
    const byWords = this.#store.keywordMatches(terms(query), CANDIDATES);
    const byMeaning = await this.#closest(query);
    const score = new Map();
    for (const ranking of [byWords, byMeaning])
      ranking.forEach((id, rank) => score.set(id, (score.get(id) || 0) + 1 / (RANK_OFFSET + rank)));
    const hits = this.#store
      .hits([...score.keys()])
      .filter((hit) => this.#canRead(caller, hit))
      .sort((a, b) => score.get(b.id) - score.get(a.id));
    return groupByChat(hits).slice(0, limit);
  }

  /** Resolves when everything recorded so far can be found by meaning. */
  indexed() {
    return this.#indexing;
  }

  #canRead(caller, { workspace_id: workspaceId }) {
    return caller.canReadChats(workspaceId ? this.#registry.workspace(workspaceId) : null);
  }

  async #closest(query) {
    await this.#upToDate(); // after a change of model, the first search brings the vectors up to date
    const { model, floor, vectors } = await this.#embedder.embed([query]);
    return this.#store
      .vectors(model)
      .map(({ id, vector }) => ({ id, similarity: cosine(vector, vectors[0]) }))
      .filter((item) => item.similarity >= floor)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, CANDIDATES)
      .map((item) => item.id);
  }

  #recordRequest(taskId) {
    const task = this.#tasks.find(taskId);
    const turn = this.#tasks.lastTurn(taskId);
    const workspace = this.#registry.workspace(task.workspace_id);
    const chat = this.#store.openChat({
      ...{ ref: taskRef(taskId), kind: "task", title: task.title, taskId },
      ...{ workspaceId: workspace.id, workspaceName: workspace.name },
    });
    this.#add(chat, { role: task.source, actor: this.#sender(task), kind: "request", text: turn.prompt });
  }

  #recordAnswer(task, turn) {
    const ref = taskRef(task.id);
    const workspace = this.#registry.workspace(task.workspace_id);
    const chat = this.#store.openChat({
      ...{ ref, kind: "task", title: task.title, taskId: task.id },
      ...{ workspaceId: workspace.id, workspaceName: workspace.name },
    });
    this.#store.renameChat(ref, task.title);
    const from = { role: "agent", actor: this.#registry.account(turn.account_id).name, status: turn.status };
    const parts = { reply: withoutCode(turn.output), report: withoutCode(turn.report), error: turn.error };
    for (const [kind, text] of Object.entries(parts)) if (text?.trim()) this.#add(chat, { ...from, kind, text });
  }

  /**
   * What was written in a chat outside Kahya, by whom. Such a chat belongs to no workspace here, so
   * only the user reads it.
   */
  #recordChannel({ ref, title, role, actor, kind, text }) {
    this.#add(this.#store.openChat({ ref, kind: "telegram", title }), { role, actor, kind, text });
  }

  /**
   * What the user and the coordinator say to each other. Each of the user's chats is one chat here;
   * what the coordinator notes about a Telegram chat is kept with that chat.
   */
  #recordChat({ role, text, conversation }) {
    if (conversation.startsWith(TELEGRAM)) return this.#recordNote(conversation, role, text);
    if (conversation)
      return this.#recordIn(
        this.#store.openChat({ ref: conversation, kind: "coordinator", title: nameFromPrompt(text) }),
        role,
        text,
      );
    if (role === NEW_CONVERSATION) return void (this.#startNewChat = true);
    if (this.#startNewChat || !this.#coordinatorChat) {
      const latest = !this.#startNewChat && this.#store.latestChat("coordinator");
      const ref = `coordinator:${Date.now()}`;
      this.#coordinatorChat =
        latest?.id ?? this.#store.openChat({ ref, kind: "coordinator", title: nameFromPrompt(text) });
      this.#startNewChat = false;
    }
    this.#recordIn(this.#coordinatorChat, role, text);
  }

  #recordIn(chat, role, text) {
    if (role === NEW_CONVERSATION || role === "outside") return; // an answer of the owner is recorded where it was given
    const kind = role === "error" ? "error" : role === "user" ? "request" : "reply";
    const speaker = role === "user" ? "user" : "coordinator";
    this.#add(chat, { role: speaker, actor: SENDERS[speaker], kind, text });
  }

  /** What the coordinator told the user about a chat outside Kahya; it is kept with that chat. */
  #recordNote(conversation, role, text) {
    if (role === NEW_CONVERSATION) return;
    const chat = this.#store.openChat({ ref: conversation, kind: "telegram", title: conversation });
    const kind = role === "error" ? "error" : "reply";
    this.#add(chat, { role: "coordinator", actor: `${SENDERS.coordinator}, to you`, kind, text });
  }

  #sender({ source, client_id: clientId }) {
    return SENDERS[source] || this.#clients.name(clientId) || clientId || source;
  }

  #add(chatId, message) {
    this.#store.addMessage(chatId, { ...message, text: message.text.slice(0, MAX_TEXT) });
    this.#bus.emit("change", { what: "history" });
    this.#upToDate();
  }

  /** Gives every message a vector of the current model, one batch after another. */
  #upToDate() {
    this.#indexing = this.#indexing.then(() => this.#index()).catch((error) => console.error("Audit index", error));
    return this.#indexing;
  }

  async #index() {
    const { model } = await this.#embedder.embed([]);
    for (;;) {
      const batch = this.#store.withoutVector(model, BATCH);
      if (!batch.length) return;
      const texts = batch.map((message) => message.text);
      const { vectors } = await this.#embedder.embed(texts);
      batch.forEach((message, i) => this.#store.saveVector(message.id, model, vectors[i]));
    }
  }

  /** The audit log must never be the reason a task fails. */
  #guard(record) {
    try {
      record();
    } catch (error) {
      console.error("Audit log", error);
    }
  }
}

const taskRef = (taskId) => `task:${taskId}`;

/**
 * Long words are searched by how they start, so that "payments" finds "payment" and "ödemeler" finds
 * "ödeme". Short ones must match whole, or "ne" would find "new".
 */
const terms = (query) =>
  foldText(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 2)
    .map((word) => ({ text: word.slice(0, STEM_LENGTH), prefix: word.length >= STEM_LENGTH }));

/** One entry per chat, carrying its best message and everyone who wrote a matching one. */
function groupByChat(hits) {
  const chats = new Map();
  for (const hit of hits) {
    const entry = chats.get(hit.chat_id) || {
      ...{ chat_id: hit.chat_id, title: hit.title, kind: hit.chat_kind, ref: hit.ref, task_id: hit.task_id },
      ...{ workspace_id: hit.workspace_id, workspace: hit.workspace_name, at: hit.at },
      ...{ actors: [], matches: 0, snippet: clip(hit.text.replace(/\s+/g, " "), SNIPPET) },
    };
    if (hit.actor && !entry.actors.includes(hit.actor)) entry.actors.push(hit.actor);
    entry.matches++;
    chats.set(hit.chat_id, entry);
  }
  return [...chats.values()];
}
