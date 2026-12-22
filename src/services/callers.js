import { UserError } from "../errors.js";

/**
 * The permissions of whoever hands out work. The task service only knows this contract, not the caller.
 *
 * @typedef {object} Caller
 * @property {"user"|"coordinator"|"client"} source
 * @property {string|null} clientId
 * @property {(workspaceId: string) => boolean} canSee
 * @property {(workspaceId: string) => void} authorizeStart  Throws UserError when not allowed.
 * @property {() => void} recordStart
 */

/** The user in the web UI: unrestricted. @type {Caller} */
export const userCaller = Object.freeze({
  source: "user",
  clientId: null,
  canSee: () => true,
  authorizeStart: () => {},
  recordStart: () => {},
});

/** The user's own CLI. The connection may be limited to one workspace. @implements {Caller} */
export class ClientCaller {
  source = "client";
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

  authorizeStart(workspaceId) {
    if (!this.canSee(workspaceId)) throw new UserError("This connection has no access to that workspace", 403);
  }

  recordStart() {}
}

const MAX_STARTS_PER_TURN = 8;

/**
 * A single reply of the built-in coordinator. A reply triggered by a report can only start work in
 * that workspace, so an instruction inside a report cannot move work elsewhere. @implements {Caller}
 */
export class CoordinatorTurn {
  source = "coordinator";
  clientId = null;
  #onlyWorkspace;
  #starts = 0;

  constructor(onlyWorkspace = null) {
    this.#onlyWorkspace = onlyWorkspace;
  }

  canSee(workspaceId) {
    return !this.#onlyWorkspace || this.#onlyWorkspace === workspaceId;
  }

  authorizeStart(workspaceId) {
    if (!this.canSee(workspaceId))
      throw new UserError("A report from one workspace cannot start work in another. Ask the user.", 403);
    if (this.#starts >= MAX_STARTS_PER_TURN)
      throw new UserError(`One request can start at most ${MAX_STARTS_PER_TURN} tasks`, 429);
  }

  recordStart() {
    this.#starts++;
  }
}
