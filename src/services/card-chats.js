import { conversationOf } from "./thread-service.js";

const COORDINATOR = "coordinator";
const TELEGRAM = "telegram";
const CLIENT = "client";

/**
 * Every piece of work that comes from a followed chat or from the board gets a chat of its own, in
 * which the user talks with the coordinator about that work alone. It stands under the chat the
 * request came from. Work the user asked for in one of their own chats stays in that chat.
 */
export class CardChats {
  #store;
  #registry;
  #bus;

  constructor({ store, registry, bus }) {
    this.#store = store;
    this.#registry = registry;
    this.#bus = bus;
  }

  /** The chat about a card, also an archived one; null before any work on it started. */
  of(cardId) {
    return this.#store.ofCard(cardId) || null;
  }

  /**
   * The chat a new task of this card belongs to, opened when there is none yet. Null leaves the task
   * to a chat with its account: nobody could answer without a coordinator, and a CLI of the user
   * follows its own work.
   * @param {import("./callers.js").Caller} caller
   */
  forWork(card, title, caller) {
    const current = this.#find(caller.threadId);
    if (current && current.kind !== TELEGRAM) return current.id;
    const known = this.of(card.id);
    if (known) return this.#reopened(known);
    const source = this.#find(card.thread_id);
    if (source?.kind === COORDINATOR && !source.archived_at) return source.id;
    if (!this.#registry.coordinatorAccount() || caller.source === CLIENT) return null;
    return this.#open(card, title, source ?? current);
  }

  #find(id) {
    return id ? this.#store.find(id) : null;
  }

  /** Work goes on in it, so it is back in the menu. */
  #reopened({ id, archived_at: archived }) {
    if (archived) this.#store.restore(id);
    return id;
  }

  #open(card, title, from) {
    const id = this.#store.add({
      ...{ kind: COORDINATOR, title, workspaceId: card.workspace_id, projectId: card.project_id, cardId: card.id },
      parentId: from?.kind === TELEGRAM ? from.id : null,
    });
    this.#bus.emit("change", { what: "threads" });
    return id;
  }

  /**
   * Where the user reads what the coordinator noted for them in a followed chat: in the chat of the
   * work it is about. A note about several pieces of work, or none, stays where it was written.
   */
  placeOfNote({ conversation, taskId, requestId }) {
    if (!conversation.startsWith(`${TELEGRAM}:`)) return conversation;
    const threads = taskId ? this.#store.cardChatsOfTask(taskId) : this.#store.cardChatsOfRequest(requestId);
    return threads.length === 1 ? conversationOf(threads[0]) : conversation;
  }
}
