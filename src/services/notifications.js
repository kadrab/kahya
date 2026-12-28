const SHOWN = 60;
const SEEN = "notifications-seen";
const ENDED = ["done", "failed", "limit"];

/**
 * What came in for the owner: tasks that ended by themselves, newest first. What was seen is kept
 * here and not in a browser, so the desktop app and a browser on the same computer agree.
 */
export class Notifications {
  #tasks;
  #settings;
  #bus;

  constructor({ tasks, settings, bus }) {
    this.#tasks = tasks;
    this.#settings = settings;
    this.#bus = bus;
    if (!settings.get(SEEN)) settings.set(SEEN, String(Date.now())); // what ended before this page existed is not news
  }

  list() {
    const seen = this.#seenAt();
    return this.#tasks
      .settled(SHOWN)
      .filter((task) => ENDED.includes(task.status))
      .map((task) => ({ ...task, unread: task.updated_at > seen }));
  }

  /** For the number in the menu. */
  unread() {
    return this.#tasks.endedSince(this.#seenAt());
  }

  /** Everything up to `at` was on screen; what came in since stays unread. */
  markSeen(at) {
    const until = Math.min(Number(at) || Date.now(), Date.now());
    if (until <= this.#seenAt()) return;
    this.#settings.set(SEEN, String(until));
    this.#bus.emit("change", { what: "notifications" });
  }

  #seenAt() {
    return Number(this.#settings.get(SEEN)) || 0;
  }
}
