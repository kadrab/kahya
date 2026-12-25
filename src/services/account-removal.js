import { UserError } from "../errors.js";
import { COORDINATOR_WORKSPACE } from "./registry.js";

/**
 * Deletes an account with everything that only exists for it: its container, the volume with its
 * login, and the copies its tasks worked in. With the last account of a workspace, the proxy and
 * networks of that workspace go too. What its tasks asked and reported stays in the history,
 * so such an account keeps its row and is marked as removed.
 */
export class AccountRemoval {
  #registry;
  #tasks;
  #taskService;
  #runtime;
  #coordinator;
  #bus;

  constructor({ registry, tasks, taskService, runtime, coordinator, bus }) {
    this.#registry = registry;
    this.#tasks = tasks;
    this.#taskService = taskService;
    this.#runtime = runtime;
    this.#coordinator = coordinator;
    this.#bus = bus;
  }

  /**
   * Nothing is deleted while work is in progress. The container goes first: if Docker refuses, the
   * account is still complete and the user can try again.
   */
  async remove(id) {
    const account = this.#registry.account(id);
    if (this.#tasks.liveOn(account.id))
      throw new UserError("A task is running or queued on this account. Stop it first.", 409);
    if (account.workspace_id === COORDINATOR_WORKSPACE && this.#coordinator.currentTurn)
      throw new UserError("The coordinator is replying. Wait or stop it first.", 409);
    const tasks = this.#tasks.ofAccount(account.id);
    await this.#runtime.remove(account);
    const alone = this.#registry.accounts(account.workspace_id).length === 1;
    if (alone) await this.#runtime.closeNetwork(account.workspace_id);
    for (const task of tasks) this.#taskService.copyOf(task).discard();
    // Changes that waited for approval went with the copies; nothing is left to approve.
    this.#tasks.closePendingOf(account.id);
    this.#registry.removeAccount(account.id);
    this.#bus.emit("account-removed", account);
    this.#bus.emit("change", { what: "tasks" });
  }
}
