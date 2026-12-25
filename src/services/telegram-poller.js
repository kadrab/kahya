const POLL_SECONDS = 50;
const FIRST_RETRY_MS = 3000;
const MAX_RETRY_MS = 60_000;
const offsetKey = (botId) => `telegram-offset:${botId}`;

/**
 * Listens to Telegram: one open request per bot that returns the moment something is written.
 * The place it has read up to is stored after every message, so nothing is fetched twice and a
 * restart continues where it stopped.
 */
export class TelegramPoller {
  #channels;
  #bridge;
  #api;
  #settings;
  #bus;
  #loops = new Map(); // bot id -> { token, stop }
  #status = new Map(); // bot id -> { ok, error, at }
  #running = false;

  constructor({ channels, bridge, api, settings, bus }) {
    this.#channels = channels;
    this.#bridge = bridge;
    this.#api = api;
    this.#settings = settings;
    this.#bus = bus;
    bus.on("telegram-changed", () => this.#sync());
  }

  start() {
    this.#running = true;
    this.#sync();
  }

  stop() {
    this.#running = false;
    this.#sync();
  }

  /** Whether the bot's connection works: `{ ok, error, at }`, or null before the first answer. */
  status(botId) {
    return this.#status.get(botId) || null;
  }

  /** One loop for every bot that has a chat, none for the others. A changed token starts a new one. */
  #sync() {
    const wanted = new Map(this.#running ? this.#channels.bots().map((bot) => [bot.id, bot.token]) : []);
    for (const [id, loop] of this.#loops)
      if (wanted.get(id) !== loop.token) {
        loop.stop.abort();
        this.#loops.delete(id);
        this.#status.delete(id);
      }
    for (const [id, token] of wanted)
      if (!this.#loops.has(id)) {
        const stop = new AbortController();
        this.#loops.set(id, { token, stop });
        this.#listen(id, token, stop.signal);
      }
  }

  async #listen(botId, token, signal) {
    let retry = FIRST_RETRY_MS;
    let seconds = 0; // the first request returns at once, so the user sees whether the connection works
    while (!signal.aborted) {
      try {
        const offset = Number(this.#settings.get(offsetKey(botId))) || undefined;
        const updates = await this.#api.getUpdates(token, { offset, seconds }, signal);
        for (const update of updates) this.#take(botId, update);
        this.#report(botId, { ok: true, error: "" });
        retry = FIRST_RETRY_MS;
        seconds = POLL_SECONDS;
      } catch (error) {
        if (signal.aborted) return;
        this.#report(botId, { ok: false, error: error.message });
        seconds = 0;
        await pause(retry, signal);
        retry = Math.min(retry * 2, MAX_RETRY_MS);
      }
    }
  }

  /** A message that cannot be stored must not hold up the ones after it. */
  #take(botId, update) {
    try {
      this.#bridge.receive(botId, update);
    } catch (error) {
      console.error("Telegram update", update.update_id, error);
    }
    this.#settings.set(offsetKey(botId), String(update.update_id + 1));
  }

  #report(botId, status) {
    const before = this.#status.get(botId);
    this.#status.set(botId, { ...status, at: Date.now() });
    if (before?.ok !== status.ok || before?.error !== status.error) this.#bus.emit("change", { what: "telegram" });
  }
}

const pause = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => resolve(clearTimeout(timer)), { once: true });
  });
