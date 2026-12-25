import { UserError } from "../errors.js";
import { clip } from "../text.js";
import { userCaller } from "./callers.js";

const TITLE_LENGTH = 160;
const TEXT_LENGTH = 2000;
const MAX_STEPS = 12;

/**
 * Work only the owner can do with their own hands: a secret on a server, an account to create. A
 * coordinator leaves it here with exact steps; the owner says when it is done, and that goes back
 * to the chat it came from.
 */
export class OwnerJobs {
  #store;
  #registry;
  #bus;

  constructor({ store, registry, bus }) {
    this.#store = store;
    this.#registry = registry;
    this.#bus = bus;
  }

  waiting() {
    return this.#store.jobs(["waiting"]);
  }

  settled(limit) {
    return this.#store.jobs(["done", "refused"], limit);
  }

  /** @param {import("./callers.js").Caller} caller  Whoever may write on the board of the workspace may ask. */
  add({ workspace: workspaceId, title, why = "", steps = [] }, caller = userCaller) {
    const workspace = this.#registry.requireWorkspace(workspaceId);
    caller.authorizeCard(workspace.id);
    const name = String(title ?? "").trim();
    if (!name) throw new UserError("Say what has to be done");
    if (!Array.isArray(steps) || steps.length > MAX_STEPS)
      throw new UserError(`Give the steps as a list of at most ${MAX_STEPS}`);
    const id = this.#store.addJob({
      ...{ workspaceId: workspace.id, threadId: caller.threadId ?? null, source: caller.source },
      ...{ title: clip(name, TITLE_LENGTH), why: String(why).slice(0, TEXT_LENGTH) },
      steps: steps.map((step) => String(step).slice(0, TEXT_LENGTH)).filter((step) => step.trim()),
    });
    caller.recordCard();
    this.#changed();
    return this.#store.job(id);
  }

  /** The owner's word on a job: done, or not possible. Whoever asked hears it through `job-settled`. */
  settle(id, { done, note = "" }, caller = userCaller) {
    if (!caller.decides) throw new UserError("Only the owner can settle this, in Kahya", 403);
    const job = this.#store.job(Number(id));
    if (!job) throw new UserError("Job not found", 404);
    if (job.status !== "waiting") throw new UserError("This was already settled");
    const words = String(note).trim().slice(0, TEXT_LENGTH);
    this.#store.settleJob(job.id, done ? "done" : "refused", words);
    this.#bus.emit("job-settled", { job, done: !!done, note: words });
    this.#changed();
  }

  #changed() {
    this.#bus.emit("change", { what: "inbox" });
  }
}
