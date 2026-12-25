import { UserError } from "../errors.js";
import { clip } from "../text.js";
import { chatBrief } from "./prompts.js";

const PREFIX = "thread:";
const TITLE_LENGTH = 120;

/** The name the coordinator's memory and the stored messages of a chat go by. */
export const conversationOf = (thread) =>
  thread.channel_id ? `telegram:${thread.channel_id}` : `${PREFIX}${thread.id}`;

/**
 * The chats: every conversation is one, with the tasks it led to under it. A chat takes the
 * workspace of its first task and keeps it, which the database also holds it to; from then on
 * nothing said in it can start work elsewhere.
 *
 * A chat is of one of three kinds: with the coordinator, with one account directly (it then stands
 * for a single task), or a Telegram chat the coordinator follows.
 */
export class ThreadService {
  #store;
  #registry;
  #tasks;
  #channels;
  #bus;

  constructor({ store, registry, tasks, channels, bus }) {
    this.#store = store;
    this.#registry = registry;
    this.#tasks = tasks;
    this.#channels = channels;
    this.#bus = bus;
    bus.on("task-queued", (id) => this.#guard(() => this.#place(this.#tasks.find(id))));
    bus.on("task-finished", ({ task }) => this.#guard(() => this.#settled(this.#tasks.find(task.id))));
    bus.on("telegram-changed", () => this.#guard(() => this.syncChannels()));
  }

  /** Every chat with its tasks, for the menu. */
  list() {
    const runs = Map.groupBy(this.#store.allRuns(), (run) => run.thread_id);
    return this.#store.list().map((thread) => ({ ...thread, runs: runs.get(thread.id) || [] }));
  }

  get(id) {
    const thread = this.#store.find(Number(id));
    if (!thread) throw new UserError("Chat not found", 404);
    return thread;
  }

  runs(id) {
    return this.#store.runs(this.get(id).id);
  }

  /** A new chat. With a workspace it is bound from the start; without one, its first task decides. */
  create({ kind, title, workspace = null, project = null }) {
    const area = workspace ? this.#registry.requireWorkspace(workspace) : null;
    const chosen = area && project ? this.#project(area, project) : null;
    const id = this.#store.add({
      ...{ kind, title: clip(String(title).trim() || "New chat", TITLE_LENGTH) },
      ...{ workspaceId: area?.id ?? null, projectId: chosen?.id ?? null },
    });
    this.#changed();
    return this.#store.find(id);
  }

  /** The user's own order: the name, the folder it is in and whether it is pinned. */
  update(id, { title, folder_id: folderId, pinned }) {
    const thread = this.get(id);
    const changes = {};
    if (title !== undefined) {
      if (!String(title).trim()) throw new UserError("Enter a name for the chat");
      changes.title = clip(String(title).trim(), TITLE_LENGTH);
    }
    if (folderId !== undefined) changes.folder_id = this.#folderIn(thread, folderId);
    if (pinned !== undefined) changes.pinned_at = pinned ? Date.now() : null;
    try {
      this.#store.update(thread.id, changes);
    } catch (error) {
      if (!/FOREIGN KEY/.test(error.message)) throw error;
      throw new UserError("That folder belongs to another workspace, so this chat cannot go into it", 403);
    }
    this.#changed();
  }

  /** Takes the chat out of the menu. Its tasks and what was said stay. */
  archive(id) {
    const thread = this.get(id);
    if (thread.kind === "telegram") throw new UserError("Disconnect the Telegram chat on its own page instead");
    if (this.#store.runs(thread.id).some((run) => ["queued", "running"].includes(run.status)))
      throw new UserError("A task of this chat is still running. Stop it first.", 409);
    this.#store.archive(thread.id);
    this.#changed();
  }

  setOrigin(id, taskId) {
    this.#store.update(id, { origin_task_id: taskId });
  }

  touch(id) {
    this.#store.touch(id);
    this.#changed();
  }

  /** One chat per Telegram chat that is followed; a disconnected one leaves the menu. */
  syncChannels() {
    const channels = this.#channels.list();
    for (const channel of channels) {
      const thread = this.#store.ofChannel(channel.id);
      if (!thread)
        this.#store.add({
          kind: "telegram",
          title: channel.name,
          workspaceId: channel.workspace_id,
          channelId: channel.id,
        });
      else if (thread.title !== channel.name) this.#store.update(thread.id, { title: channel.name });
    }
    const followed = new Set(channels.map((channel) => channel.id));
    for (const thread of this.#store.list())
      if (thread.kind === "telegram" && !followed.has(thread.channel_id)) this.#store.archive(thread.id);
    this.#changed();
  }

  ofChannel(channelId) {
    return this.#store.ofChannel(channelId) || null;
  }

  /**
   * The limits of the conversation of a chat with the coordinator, or null when the chat is gone.
   * @returns {import("./coordinator.js").Outside|null}
   */
  conversation(conversationId) {
    if (!conversationId.startsWith(PREFIX)) return null;
    const thread = this.#store.find(Number(conversationId.slice(PREFIX.length)));
    if (!thread || thread.archived_at) return null;
    const workspace = thread.workspace_id ? this.#registry.workspace(thread.workspace_id) : null;
    const project = thread.project_id ? this.#registry.project(thread.project_id) : null;
    return {
      workspace: workspace?.id ?? null,
      threadId: thread.id,
      binds: !workspace,
      brief: chatBrief({ workspace: workspace?.name, project: project?.removed_at ? null : project?.name }),
    };
  }

  /** A new task goes under its chat. One that came without a chat, from a board or a CLI, gets a chat of its own. */
  #place(task) {
    if (!task.thread_id) return this.#adopt(task);
    const thread = this.#store.find(task.thread_id);
    if (!thread.workspace_id) this.#store.bind(thread.id, task.workspace_id, task.project_id);
    this.#store.touch(thread.id);
    this.#changed();
  }

  /** A review belongs with the task it reviews. */
  #adopt(task) {
    const reviewed = task.reviews_task_id ? this.#tasks.find(task.reviews_task_id) : null;
    const threadId =
      reviewed?.thread_id ||
      this.#store.add({
        ...{ kind: "direct", title: task.title, workspaceId: task.workspace_id },
        ...{ projectId: task.project_id, originTaskId: task.id },
      });
    this.#store.setThread(task.id, threadId);
    this.#store.touch(threadId);
    this.#changed();
  }

  /** An agent names its task when it finishes; a chat that stands for that task takes the name. */
  #settled(task) {
    if (!task?.thread_id) return;
    const thread = this.#store.find(task.thread_id);
    if (thread.kind === "direct" && thread.origin_task_id === task.id && thread.title !== task.title)
      this.#store.update(thread.id, { title: task.title });
    this.#store.touch(thread.id);
    this.#changed();
  }

  #project(workspace, wanted) {
    const project = this.#registry
      .projects(workspace.id)
      .find((item) => item.id === Number(wanted) || item.name === wanted);
    if (!project) throw new UserError(`There is no project "${wanted}" in ${workspace.name}`, 403);
    return project;
  }

  /** A chat goes only into a folder of its own workspace; the database holds it to that as well. */
  #folderIn(thread, folderId) {
    if (folderId == null || folderId === "") return null;
    if (!thread.workspace_id) throw new UserError("This chat has no workspace yet, so it cannot go into a folder");
    return Number(folderId);
  }

  /** The menu must never be the reason a task fails. */
  #guard(act) {
    try {
      act();
    } catch (error) {
      console.error("Chats", error);
    }
  }

  #changed() {
    this.#bus.emit("change", { what: "threads" });
  }
}
