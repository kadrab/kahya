import { UserError } from "../errors.js";

/**
 * The permissions of whoever hands out work. The task service only knows this contract, not the caller.
 *
 * @typedef {object} Caller
 * @property {"user"|"coordinator"|"client"} source
 * @property {string|null} clientId
 * @property {number|null} requestId  The chat message to the coordinator that this work goes back to.
 * @property {(workspaceId: string) => boolean} canSee
 * @property {(workspace: object|null) => boolean} canReadChats  What was said there; null is the chat with the built-in coordinator.
 * @property {(workspaceId: string) => void} authorizeStart  Throws UserError when not allowed.
 * @property {(workspaceId: string) => void} recordStart  A task was started in that workspace.
 * @property {number|null} threadId  The chat this work belongs to, if the caller speaks in one.
 * @property {string|null} channelId  The chat outside Kahya that this caller is answering, if any.
 * @property {(channel: object) => void} authorizePost  Writing in that chat; throws UserError when not allowed.
 * @property {() => void} recordPost
 * @property {boolean} decides  Whether it settles what waits for the owner's decision on a board.
 * @property {(workspaceId: string) => void} authorizeCard  Writing on that workspace's board; throws UserError when not allowed.
 * @property {() => void} recordCard
 * @property {number|null} [cardId]  The card this caller works on; a task it starts without naming one belongs to it.
 * @property {{ account: string, model: string }|null} [work]  Who the user chose for the work of this chat; it outranks what the coordinator asks for.
 * @property {{ id: number, only: boolean }|null} [project]  The project this chat belongs to: used when none is named, and with `only` no other.
 */

/** The user in the web UI: unrestricted. @type {Caller} */
export const userCaller = Object.freeze({
  source: "user",
  clientId: null,
  requestId: null,
  canSee: () => true,
  canReadChats: () => true,
  authorizeStart: () => {},
  recordStart: () => {},
  threadId: null,
  channelId: null,
  authorizePost: () => {},
  recordPost: () => {},
  decides: true,
  authorizeCard: () => {},
  recordCard: () => {},
});

/** The user's own CLI. The connection may be limited to one workspace. @implements {Caller} */
export class ClientCaller {
  source = "client";
  requestId = null;
  threadId = null;
  channelId = null;
  decides = false;
  #client;

  constructor(client) {
    this.#client = client;
  }

  get clientId() {
    return this.#client.id;
  }

  canSee(workspaceId) {
    return !this.#client.workspace_id || this.#client.workspace_id === workspaceId;
  }

  canReadChats(workspace) {
    return sharesWith(this, workspace);
  }

  authorizeStart(workspaceId) {
    if (!this.canSee(workspaceId)) throw new UserError("This connection has no access to that workspace", 403);
  }

  recordStart() {}

  authorizePost() {
    throw new UserError("A connection cannot write in a chat", 403);
  }

  recordPost() {}

  authorizeCard(workspaceId) {
    if (!this.canSee(workspaceId)) throw new UserError("This connection has no access to that workspace", 403);
  }

  recordCard() {}
}

/**
 * The agent of someone else, let in by the owner for the board of one workspace. It never starts
 * work, never sees a task, a report or a chat, and never settles a decision. @implements {Caller}
 */
export class GuestCaller {
  source = "guest";
  clientId = null;
  requestId = null;
  threadId = null;
  channelId = null;
  decides = false;
  #guest;

  /** @param {{ id: number, name: string, workspace_id: string, access: "read"|"write" }} guest */
  constructor(guest) {
    this.#guest = guest;
  }

  /** The only workspace it was let into. */
  get workspaceId() {
    return this.#guest.workspace_id;
  }

  /** What its notes on a card are signed with. */
  get author() {
    return `guest:${this.#guest.name}`;
  }

  canSee(workspaceId) {
    return workspaceId === this.#guest.workspace_id;
  }

  canReadChats() {
    return false;
  }

  authorizeStart() {
    throw new UserError("A guest of the board cannot start work", 403);
  }

  recordStart() {}

  authorizePost() {
    throw new UserError("A guest of the board cannot write in a chat", 403);
  }

  recordPost() {}

  authorizeCard(workspaceId) {
    if (!this.canSee(workspaceId)) throw new UserError("This board is not open to you", 403);
    if (this.#guest.access !== "write")
      throw new UserError("The owner allowed you to read this board, not to write on it", 403);
  }

  recordCard() {}
}

/** A coordinator reads what was said in a workspace only if it can see it and reports are shared there. */
const sharesWith = (caller, workspace) => !!workspace && caller.canSee(workspace.id) && !!workspace.share_reports;

const MAX_STARTS_PER_TURN = 8;
export const MAX_STARTS_PER_REQUEST = 20;
export const MAX_POSTS_PER_TURN = 3;
export const MAX_CARD_CHANGES_PER_TURN = 12;

/**
 * A single reply of the built-in coordinator. A reply triggered by a report can only start work in
 * that workspace, so an instruction inside a report cannot move work elsewhere. Reports lead to new
 * replies, so all of them together share the limit of the user's message.
 *
 * A reply to a chat outside Kahya is bound to that chat: it starts work only in the chat's
 * workspace and within `budget`, and it writes nowhere else.
 *
 * A reply in a chat that has no workspace yet takes the workspace of the first task it starts and
 * stays there (`binds`), so one chat never mixes the work of two workspaces.
 *
 * On a board it writes within the same workspaces, a limited number of times, and never settles
 * what waits for the owner. @implements {Caller}
 */
export class CoordinatorTurn {
  source = "coordinator";
  clientId = null;
  decides = false;
  #onlyWorkspace;
  #startsLeft;
  #budget;
  #binds;
  #starts = 0;
  #posts = 0;
  #cardChanges = 0;

  /** @param {object} options  `budget`: `{ left, reason }`, a further limit on starts set by where the message came from. */
  constructor({
    onlyWorkspace = null,
    requestId = null,
    startedBefore = 0,
    channelId = null,
    budget = null,
    threadId = null,
    binds = false,
    work = null,
    project = null,
    cardId = null,
  } = {}) {
    this.#onlyWorkspace = onlyWorkspace;
    this.#binds = binds;
    this.requestId = requestId;
    this.channelId = channelId;
    this.threadId = threadId;
    this.work = work;
    this.project = project;
    this.cardId = cardId;
    this.#startsLeft = MAX_STARTS_PER_REQUEST - startedBefore;
    this.#budget = budget;
  }

  canSee(workspaceId) {
    return !this.#onlyWorkspace || this.#onlyWorkspace === workspaceId;
  }

  canReadChats(workspace) {
    return sharesWith(this, workspace);
  }

  authorizeStart(workspaceId) {
    if (!this.canSee(workspaceId))
      throw new UserError("A report from one workspace cannot start work in another. Ask the user.", 403);
    if (this.#budget && this.#starts >= this.#budget.left) throw new UserError(this.#budget.reason, 429);
    if (this.#starts >= this.#startsLeft)
      throw new UserError(
        `The user's message has led to ${MAX_STARTS_PER_REQUEST} task runs, which is the limit. Tell the user what is left and ask whether to go on.`,
        429,
      );
    if (this.#starts >= MAX_STARTS_PER_TURN)
      throw new UserError(`One reply can start at most ${MAX_STARTS_PER_TURN} tasks`, 429);
  }

  recordStart(workspaceId) {
    this.#starts++;
    if (this.#binds) this.#onlyWorkspace ??= workspaceId ?? null;
  }

  authorizePost(channel) {
    if (!this.channelId || channel.id !== this.channelId)
      throw new UserError("This reply does not belong to that chat, so it cannot write there", 403);
    if (!channel.can_reply) throw new UserError("The owner turned replies off for this chat", 403);
    if (this.#posts >= MAX_POSTS_PER_TURN)
      throw new UserError(`One reply can post at most ${MAX_POSTS_PER_TURN} messages in the chat`, 429);
  }

  recordPost() {
    this.#posts++;
  }

  authorizeCard(workspaceId) {
    if (!this.canSee(workspaceId))
      throw new UserError("This reply belongs to one workspace and cannot write on the board of another", 403);
    if (this.#cardChanges >= MAX_CARD_CHANGES_PER_TURN)
      throw new UserError(`One reply can change the board at most ${MAX_CARD_CHANGES_PER_TURN} times`, 429);
  }

  recordCard() {
    this.#cardChanges++;
  }
}
