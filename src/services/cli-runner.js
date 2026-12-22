import { isLimitError, permanentLimit } from "../engines/limits.js";

const TAIL_LINES = 30;
const MAX_EVENT_LENGTH = 20_000;

/**
 * @typedef {object} RunOutcome
 * @property {"done"|"failed"|"limit"} status
 * @property {string} output   Everything the agent wrote.
 * @property {string} final    The final reply reported by the CLI.
 * @property {string} error
 * @property {number} tokensIn
 * @property {number} tokensOut
 */

/** Runs a CLI command and reduces its output to one outcome. Knows nothing about the database. */
export class CliRunner {
  #runtime;

  constructor(runtime) {
    this.#runtime = runtime;
  }

  /** @returns {Promise<RunOutcome>} */
  async run(account, engine, argv, { cwd, pidKey, minutes, onSession, onEvent = () => {} }) {
    const collector = new OutputCollector(onSession, onEvent);
    const result = await this.#runtime.run(account, argv, {
      cwd,
      pidKey,
      timeoutMs: minutes * 60_000,
      onLine: (line) => engine.parse(line).forEach((event) => collector.add(event)),
      onErrorLine: (line) => {
        const limit = permanentLimit(line);
        if (limit && !collector.limited) {
          collector.limitReached(limit);
          this.#runtime.kill(account, pidKey);
        }
        if (line.trim()) collector.add({ kind: "log", text: line });
      },
    });
    return collector.outcome(result, minutes);
  }

  stop(account, pidKey) {
    return this.#runtime.kill(account, pidKey);
  }
}

class OutputCollector {
  limited = false;
  #text = "";
  #session = "";
  #final = "";
  #error = "";
  #tail = [];
  #tokens = { in: 0, out: 0 };
  #onSession;
  #onEvent;

  constructor(onSession, onEvent) {
    this.#onSession = onSession;
    this.#onEvent = onEvent;
  }

  limitReached(message) {
    this.limited = true;
    this.#error = message;
  }

  add(event) {
    switch (event.kind) {
      case "session":
        if (event.text !== this.#session) this.#onSession((this.#session = event.text));
        return;
      case "usage":
        this.#tokens.in += event.in;
        this.#tokens.out += event.out;
        return;
      case "final":
        this.#final = event.text;
        return;
      case "limit":
        this.limited = true;
        return;
      case "text":
        this.#text += (this.#text && !event.continues ? "\n\n" : "") + event.text;
        break;
      case "error":
        this.#error = event.text;
        break;
      case "log":
        this.#tail = [...this.#tail, event.text].slice(-TAIL_LINES);
        break;
    }
    this.#onEvent({ kind: event.kind, text: event.text.slice(0, MAX_EVENT_LENGTH) });
  }

  outcome({ code, timedOut }, minutes) {
    const text = this.#text.trimEnd();
    const output = text || this.#final;
    const error = this.#failure({ code, timedOut, minutes, empty: !output });
    const status = !error ? "done" : this.limited || isLimitError(error) ? "limit" : "failed";
    return {
      ...{ status, output, error, final: this.#final || text },
      ...{ tokensIn: this.#tokens.in, tokensOut: this.#tokens.out },
    };
  }

  #failure({ code, timedOut, minutes, empty }) {
    if (timedOut) return `The ${minutes} minute limit was exceeded`;
    if (this.#error) return this.#error;
    const tail = this.#tail.slice(-8).join("\n");
    if (code !== 0) return tail || `The CLI exited with code ${code}`;
    return empty ? tail || "The CLI exited without output" : "";
  }
}
