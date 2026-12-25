import { z } from "zod";
import { UserError } from "../errors.js";
import { camelCase } from "../text.js";

const MAX_CODE = 100_000;
const MAX_OUTPUT = 24_000; // about 6,000 tokens: a result is for a model to read
const DEFAULT_SECONDS = 110; // below the two minutes most CLIs give a command
export const MAX_SECONDS = 590;

/**
 * Runs a script that a coordinator wrote against the tools it is allowed to use. One script can
 * send several tasks, wait for them and return only what matters, instead of one tool call per step
 * with every intermediate result passing through the model.
 *
 * The script decides nothing about permissions: each tool it calls is bound to its caller.
 */
export class ScriptRunner {
  #sandbox;

  /** @param {{ sandbox: import("../runtime/code-sandbox.js").CodeSandbox }} dependencies */
  constructor({ sandbox }) {
    this.#sandbox = sandbox;
  }

  /**
   * @param {{ code: string, tools: import("../tools/delegation.js").Tool[], seconds?: number }} request
   * @returns {Promise<{ ok: boolean, result?: unknown, error?: string, logs: string[], calls: string[], truncated?: true }>}
   */
  async run({ code, tools, seconds = DEFAULT_SECONDS }) {
    if (typeof code !== "string" || !code.trim()) throw new UserError("The script is empty");
    if (code.length > MAX_CODE) throw new UserError("The script is too long");
    if (!(seconds > 0 && seconds <= MAX_SECONDS))
      throw new UserError(`The time limit must be 1 to ${MAX_SECONDS} seconds`);
    const calls = [];
    const functions = Object.fromEntries(tools.map((tool) => [camelCase(tool.name), bind(tool, calls)]));
    const { result, error, logs } = await this.#sandbox.run(code, { functions, timeoutMs: seconds * 1000 });
    return limitSize({ ok: !error, ...(error ? { error } : { result }), logs, calls });
  }
}

/** Input from a script is checked like input from anywhere else. */
const bind = (tool, calls) => async (input) => {
  calls.push(tool.name);
  const checked = z.object(tool.input).safeParse(input);
  if (!checked.success) throw new UserError(`${camelCase(tool.name)}: ${z.prettifyError(checked.error)}`);
  return tool.run(checked.data);
};

/** Cuts the logs first, then the result, so that an answer never floods the model that reads it. */
function limitSize(outcome) {
  if (JSON.stringify(outcome).length <= MAX_OUTPUT) return outcome;
  const text = JSON.stringify(outcome.result ?? null);
  const logs = outcome.logs.join("\n").slice(0, MAX_OUTPUT / 4);
  return {
    ...outcome,
    ...(outcome.ok && {
      result: `${text.slice(0, MAX_OUTPUT / 2)} --- TRUNCATED; return less, for example only ids, statuses and counts ---`,
    }),
    logs: logs ? [logs] : [],
    truncated: true,
  };
}
