const GIVEN = 40;
const pending = (task) => !["queued", "running"].includes(task.status) && task.changed > 0;

/**
 * Everything that waits for the owner, in one place: decisions on cards, jobs to do by hand,
 * changes to approve and agents that ask for a board. It only gathers; each kind is settled by the
 * service it belongs to.
 */
export class OwnerInbox {
  #board;
  #jobs;
  #guests;
  #tasks;

  constructor({ board, jobs, guests, tasks }) {
    this.#board = board;
    this.#jobs = jobs;
    this.#guests = guests;
    this.#tasks = tasks;
  }

  list() {
    const { waiting, given } = this.#board.decisions(GIVEN);
    return {
      decisions: waiting,
      jobs: this.#jobs.waiting(),
      approvals: this.#tasks.open().filter(pending),
      requests: this.#guests.pending(),
      given: { decisions: given, jobs: this.#jobs.settled(GIVEN) },
    };
  }

  /** How many things wait, for the number in the menu. */
  count() {
    const { decisions, jobs, approvals, requests } = this.list();
    return decisions.length + jobs.length + approvals.length + requests.length;
  }
}
