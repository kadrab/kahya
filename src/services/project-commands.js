const MAX_MINUTES = 15;
const MAX_OUTPUT = 20_000;

/**
 * Runs the commands the user stored with a project, such as `npm ci` and `npm test`. They run in the
 * account's container, inside the copy; unlike the agent's report, the result is Kahya's own.
 */
export class ProjectCommands {
  #runtime;

  constructor(runtime) {
    this.#runtime = runtime;
  }

  /** Prepares a new copy. The task fails when this fails, because the agent would work in a broken one. */
  async setup(command, place, onEvent) {
    onEvent({ kind: "tool", text: `Setup: ${command}` });
    const { ok, output } = await this.#run(command, place);
    if (!ok) throw new Error(`The setup command failed: ${command}\n${output}`);
  }

  /** @returns {Promise<{ status: "passed"|"failed", output: string }>} */
  async check(command, place) {
    const { ok, output } = await this.#run(command, place);
    return { status: ok ? "passed" : "failed", output };
  }

  async #run(command, { account, cwd, pidKey }) {
    const lines = [];
    const collect = (line) => lines.push(line);
    const { code, timedOut } = await this.#runtime.run(account, ["bash", "-c", command], {
      ...{ cwd, pidKey, timeoutMs: MAX_MINUTES * 60_000 },
      ...{ onLine: collect, onErrorLine: collect },
    });
    if (timedOut) lines.push(`Stopped after ${MAX_MINUTES} minutes`);
    return { ok: code === 0 && !timedOut, output: lines.join("\n").slice(-MAX_OUTPUT) };
  }
}
