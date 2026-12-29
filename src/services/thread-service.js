import { UserError } from "../errors.js";
import { clip } from "../text.js";
import { chatBrief } from "./prompts.js";
import { COORDINATOR_WORKSPACE } from "./registry.js";
import { checkModel } from "./task-service.js";

const PREFIX = "thread:";
const TITLE_LENGTH = 120;

/**
 * The name the coordinator's memory and the stored messages of a chat go by. A chat about a card
 * shares it with what the coordinator does for that card, so it knows the work it is asked about.
 */
export const conversationOf = ({ id, channel_id: channel, card_id: card }) => {
  if (channel) return `telegram:${channel}`;
  return card ? `card:${card}` : `${PREFIX}${id}`;
};

export const workOf = ({ work_account_id: account, work_model: model }) => (account ? { account, model } : null);

/** Who the user chose, in the words of the coordinator's rules. */
export function workerOf({ work_account_id: id, work_model: model }) {
  if (!id) return "";
  return `account "${id}"${model ? `, model "${model}"` : ""}`;
}

/**
 * The chats: every conversation is one, with the tasks it led to under it. A chat takes the
 * workspace of its first task, or the one the user moves it to, and once it led to work it stays
 * there, which the database also holds it to; nothing said in it can start work elsewhere.
 *
 * A chat is of one of three kinds: with the coordinator, with one account directly (it then stands
 * for a single task), or a Telegram chat the coordinator follows. One with the coordinator can be about
 * a single card (`card_id`, see `CardChats`).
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
    bus.on("account-removed", ({ id, workspace_id: area }) =>
      this.#guard(() => this.#store.forgetAccount(id, area === COORDINATOR_WORKSPACE)),
    );
    bus.on("telegram-changed", () => this.#guard(() => this.syncChannels()));
  }

  /** Every chat with its tasks, for the menu. */
  list() {
    const runs = Map.groupBy(this.#store.allRuns(), (run) => run.thread_id);
    return this.#store.list().map((thread) => ({ ...thread, runs: runs.get(thread.id) || [] }));
  }

  /** The chats that were taken out of the menu. */
  archived() {
    return this.#store.archived();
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
    this.#inOwnWorkspace(() => this.#store.update(thread.id, changes));
    this.#changed();
  }

  /**
   * Puts the chat under a workspace, and there under a project or in a folder. One that led to work
   * stays with the workspace of that work: its reports and cards must not reach another one.
   * @returns {{ from: string|null, to: object }}
   */
  move(id, { workspace: wanted, project = null, folder_id: folderId = null }) {
    const thread = this.get(id);
    const area = this.#registry.requireWorkspace(wanted);
    const projectId = project ? this.#project(area, project).id : null;
    const leaves = thread.workspace_id !== area.id;
    if (leaves && (thread.kind === "telegram" || this.#store.worksElsewhere(thread.id, area.id)))
      throw new UserError(
        `This chat has work in another workspace, so it cannot move to ${area.name}. Start a new chat there.`,
        409,
      );
    // The project of a followed chat is one of its limits, so it is kept with those.
    if (thread.kind === "telegram") this.#channels.update(thread.channel_id, { project_id: projectId });
    this.#inOwnWorkspace(() =>
      this.#store.move(thread.id, { workspaceId: area.id, projectId, folderId: folderId ? Number(folderId) : null }),
    );
    this.#changed();
    return { from: thread.workspace_id, to: area };
  }

  /**
   * Which model answers in this chat (`model`) and, with the coordinator, who does the work
   * (`work_account`, `work_model`). Empty leaves the choice to the account and the coordinator.
   */
  choose(id, { model, work_account: account, work_model: workModel }) {
    const thread = this.get(id);
    if (thread.kind === "direct") throw new UserError("Choose the model on the task of this chat");
    const changes = {};
    if (model !== undefined) changes.model = checkModel(model);
    if (account !== undefined) {
      const known = !account || this.#registry.accounts(thread.workspace_id ?? "").some((item) => item.id === account);
      if (!known) throw new UserError("That account does not belong to the workspace of this chat", 403);
      changes.work_account_id = account || null;
      changes.work_model = account ? checkModel(workModel) : "";
    }
    this.#store.update(thread.id, changes);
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

  restore(id) {
    const thread = this.get(id);
    if (thread.kind === "telegram") throw new UserError("Connect the chat again instead");
    this.#store.restore(thread.id);
    this.#changed();
  }

  /** Deletes the chat with what was said in it. The tasks it led to stay on the board and in the history. */
  remove(id) {
    const thread = this.get(id);
    if (thread.kind === "telegram") throw new UserError("Disconnect the Telegram chat on its own page instead");
    const runs = this.#store.runs(thread.id);
    if (runs.some((run) => ["queued", "running"].includes(run.status)))
      throw new UserError("A task of this chat is still running. Stop it first.", 409);
    if (runs.some((run) => run.changed > 0 && !run.applied_at && !run.closed_at))
      throw new UserError("Changes of this chat wait for your approval. Apply or dismiss them first.", 409);
    this.#store.remove(thread.id, conversationOf(thread));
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
          projectId: channel.project_id,
          channelId: channel.id,
        });
      else this.#store.update(thread.id, { title: channel.name, project_id: channel.project_id });
    }
    const followed = new Set(channels.map((channel) => channel.id));
    for (const thread of this.#store.list())
      if (thread.kind === "telegram" && !followed.has(thread.channel_id)) this.#store.archive(thread.id);
    this.#changed();
  }

  ofChannel(channelId) {
    return this.#store.ofChannel(channelId) || null;
  }

  /** What a followed chat adds to its limits: where its tasks go, and what the user chose for it. */
  ofFollowed(channelId) {
    const thread = this.#store.ofChannel(channelId);
    return thread ? { threadId: thread.id, model: thread.model, work: workOf(thread) } : { threadId: null };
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
    const project = this.#projectOf(thread);
    return {
      workspace: workspace?.id ?? null,
      threadId: thread.id,
      binds: !workspace,
      model: thread.model,
      work: workOf(thread),
      project: project && { id: project.id, only: false },
      brief: chatBrief({ workspace: workspace?.name, project: project?.name, worker: workerOf(thread) }),
    };
  }

  /** Null as well when the project was removed from the workspace. */
  #projectOf({ project_id: id }) {
    const project = id ? this.#registry.project(id) : null;
    return project?.removed_at ? null : project;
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

  /** The database refuses a folder of another workspace. */
  #inOwnWorkspace(change) {
    try {
      change();
    } catch (error) {
      if (!/FOREIGN KEY/.test(error.message)) throw error;
      throw new UserError("That folder belongs to another workspace, so this chat cannot go into it", 403);
    }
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
