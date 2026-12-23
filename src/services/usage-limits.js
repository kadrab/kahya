const UNKNOWN_RESET_MS = 30 * 60_000;
const MARGIN_MS = 60_000;
const EXHAUSTED_PERCENT = 98;

/** Pauses an account that reached its usage limit, so the tasks behind it wait instead of failing too. */
export class UsageLimits {
  #registry;
  #accounts;
  #bus;

  constructor({ registry, accounts, bus }) {
    this.#registry = registry;
    this.#accounts = accounts;
    this.#bus = bus;
  }

  isPaused(accountId) {
    return this.#registry.account(accountId).paused_until > Date.now();
  }

  /** Pauses for a guessed time at once and corrects it when the CLI can tell when the limit resets. */
  async pause(accountId) {
    this.#registry.setPause(accountId, Date.now() + UNKNOWN_RESET_MS);
    const { rows } = await this.#accounts.refreshQuota(accountId);
    const reset = nextReset(rows);
    if (reset && this.isPaused(accountId)) this.#registry.setPause(accountId, reset + MARGIN_MS);
  }

  resume(accountId) {
    this.#registry.setPause(accountId, null);
    this.#bus.emit("account-resumed", accountId);
  }
}

/** Rows that still hold: after its reset, a stored percentage says nothing about the new period. */
export const currentRows = (rows = [], now = Date.now()) => rows.filter((row) => !row.resets || row.resets > now);

/**
 * The earliest reset among the used-up limits. A later one may belong to another model; if it does
 * apply, the next attempt ends in a new pause.
 */
export function nextReset(rows, now = Date.now()) {
  const resets = rows.filter((row) => row.percent >= EXHAUSTED_PERCENT && row.resets > now).map((row) => row.resets);
  return resets.length ? Math.min(...resets) : null;
}
