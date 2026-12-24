import { Worker } from "node:worker_threads";

const WORKER = new URL("./code-sandbox-worker.js", import.meta.url);
const CPU_MS = 5000; // a script only hands out work and sorts results; real computing means a mistake
const HEAP_MB = 192; // for the thread as a whole; the interpreter inside has its own, lower limit
const MAX_LOG_LINES = 200;

/**
 * Runs JavaScript that a model wrote, in a QuickJS interpreter compiled to WebAssembly. The code has
 * no file system, network, timers or Node.js objects: all it can reach are the functions passed in.
 * So what a script may do is decided by those functions, on the host, and not by the script.
 *
 * Each script gets a thread of its own. A script that never stops therefore keeps only itself busy,
 * and ending the thread ends it for certain.
 */
export class CodeSandbox {
  /**
   * @param {string} code  An async arrow function, or the body of one.
   * @param {object} options
   * @param {Record<string, (input: object) => unknown>} options.functions  They exchange JSON with the script.
   * @param {number} options.timeoutMs  How long the script may take, waiting included.
   * @param {number} [options.cpuMs]    How long it may compute itself.
   * @returns {Promise<{ result?: unknown, logs: string[], error?: string }>}
   */
  run(code, { functions, timeoutMs, cpuMs = CPU_MS }) {
    const worker = new Worker(WORKER, {
      workerData: { code, names: Object.keys(functions), cpuMs },
      resourceLimits: { maxOldGenerationSizeMb: HEAP_MB },
    });
    const logs = [];
    return new Promise((resolve) => {
      let open = true;
      const finish = (outcome) => {
        if (!open) return;
        open = false;
        clearTimeout(timer);
        worker.terminate();
        resolve({ logs, ...outcome });
      };
      const answer = (reply) => open && worker.postMessage(reply);
      const handlers = {
        log: ({ text }) => void (logs.length < MAX_LOG_LINES && logs.push(text)),
        done: ({ outcome }) => finish(outcome),
        call: ({ id, name, input }) =>
          call(functions, name, input).then(
            (value) => answer({ id, value: JSON.stringify(value ?? null) }),
            (error) => answer({ id, error: String(error?.message || error) }),
          ),
      };
      const timer = setTimeout(
        () => finish({ error: `The script ran longer than ${Math.round(timeoutMs / 1000)} seconds` }),
        timeoutMs,
      );
      worker.on("message", (message) => handlers[message.type](message));
      worker.on("error", (error) => finish({ error: `The script could not run: ${error.message}` }));
      worker.on("exit", () => finish({ error: "The script stopped without a result" }));
    });
  }
}

/**
 * The script names the function it wants. Only the ones passed in exist: a name such as
 * "constructor" must not reach what every object inherits.
 */
async function call(functions, name, input) {
  if (!Object.hasOwn(functions, name)) throw new Error(`kahya.${name} is not a function`);
  return functions[name](JSON.parse(input));
}
