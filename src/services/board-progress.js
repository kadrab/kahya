import { isLive } from "../store/task-store.js";

const DECISION = "decision";
const OUTCOMES = {
  failed: "failed",
  limit: "stopped at a usage limit",
  cancelled: "was stopped",
};

const waitsForApproval = (task) => task.changed > 0 && !task.applied_at && !task.closed_at;

/**
 * Moves a card along as the tasks that work on it change, so the board shows where the work is
 * without anyone keeping it up to date. It only notes that a task ended and how; what the agent
 * wrote stays with the task, where the workspace's sharing setting applies.
 */
export class BoardProgress {
  #store;
  #tasks;
  #bus;

  constructor({ store, tasks, bus }) {
    this.#store = store;
    this.#tasks = tasks;
    this.#bus = bus;
    bus.on("task-queued", (id) => this.#guard(() => this.#follow(id)));
    bus.on("task-finished", ({ task }) => this.#guard(() => this.#finished(task)));
    // Applying, undoing and dismissing changes are announced this way.
    bus.on("change", ({ what, id }) => what === "tasks" && id && this.#guard(() => this.#follow(id)));
  }

  #finished(task) {
    const text = `Task #${task.id} ${outcomeOf(this.#tasks.find(task.id))}.`;
    for (const card of this.#store.cardsOfTask(task.id))
      this.#store.addNote(card.id, { author: "kahya", kind: "task", text });
    this.#follow(task.id);
  }

  #follow(taskId) {
    const cards = this.#store.cardsOfTask(Number(taskId));
    for (const card of cards) this.#place(card, this.#store.tasksOf(card.id));
    if (cards.length) this.#bus.emit("change", { what: "board" });
  }

  #place(card, tasks) {
    const next = stageFor(tasks);
    // What waits for the owner stays in front of them until they answer, whatever its tasks do.
    if (!next || next.stage === card.stage || card.stage === DECISION) return;
    this.#store.updateCard(card.id, { stage: next.stage, question: next.question || "", suggestion: "" });
    if (next.question) this.#store.addNote(card.id, { author: "kahya", kind: "question", text: next.question });
  }

  /** The board must never be the reason a task fails. */
  #guard(move) {
    try {
      move();
    } catch (error) {
      console.error("Board", error);
    }
  }
}

function outcomeOf(task) {
  if (OUTCOMES[task.status]) return OUTCOMES[task.status];
  return waitsForApproval(task) ? "finished; its changes wait for your approval" : "finished without changes to apply";
}

/** Where the tasks of a card put it, or null when they say nothing new. */
function stageFor(tasks) {
  const latest = tasks.at(-1);
  if (!latest) return null;
  if (tasks.some(isLive)) return { stage: "doing" };
  if (tasks.some(waitsForApproval)) return { stage: "review" };
  if (latest.status === "failed")
    return { stage: DECISION, question: `Task #${latest.id} failed. Try again, change the request or drop the card?` };
  // A dismissed result, a stop and a usage limit leave the next step to whoever caused them.
  if (latest.closed_at || latest.status !== "done") return null;
  return { stage: latest.applied_at ? "done" : "review" };
}
