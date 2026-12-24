import { COORDINATOR_WORKSPACE } from "./registry.js";

const TAIL = 14;
const RECENT = 12;

/** Everything that is going on right now, per agent: what it runs, what waits behind it, what it last wrote. */
export class FleetView {
  #tasks;
  #registry;

  constructor({ tasks, registry }) {
    this.#tasks = tasks;
    this.#registry = registry;
  }

  describe() {
    const live = this.#tasks.live();
    const of = (account, status) => live.filter((task) => task.account_id === account.id && task.status === status);
    return {
      agents: this.#registry
        .accounts()
        .filter((account) => account.workspace_id !== COORDINATOR_WORKSPACE)
        .map((account) => {
          const [running] = of(account, "running");
          return {
            ...{ id: account.id, name: account.name, workspace_id: account.workspace_id },
            ...{ engine: account.engine, model: account.model, paused_until: account.paused_until },
            running: running ? { ...running, events: this.#tasks.events(running.turn_id, TAIL) } : null,
            queued: of(account, "queued"),
          };
        }),
      recent: this.#tasks.settled(RECENT),
    };
  }
}
