// How the app gets a running Kahya server: it uses the one that answers on the port, or starts one
// and waits for it. Nothing of Electron is used here, so this part runs in the tests as well.
import { spawn } from "node:child_process";
import fs from "node:fs";

const PROBE_TIMEOUT_MS = 1500;
const LOG_LIMIT_BYTES = 2_000_000;
const TAIL_LINES = 15;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A start that failed for a reason the user should read. `detail` holds the server's last lines. */
export class StartError extends Error {
  constructor(message, detail = "") {
    super(message);
    this.detail = detail;
  }
}

/**
 * What answers on the port: null when nothing does, otherwise the version it reports. A Kahya from
 * before it reported one, and any other program, count as version "".
 */
export const probe = (port) =>
  fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).then(
    (response) => ({ version: response.headers.get("x-kahya-version") || "" }),
    () => null,
  );

/** The server's output goes to a file, because an app opened from the Dock has no terminal to show it. */
function openLog(file) {
  const large = fs.existsSync(file) && fs.statSync(file).size > LOG_LIMIT_BYTES;
  return fs.createWriteStream(file, { flags: large ? "w" : "a", mode: 0o600 });
}

/**
 * Returns `{ server, version }`: `server` is the process started here, or null when a Kahya was
 * already running, and `version` is what the one on the port reports.
 *
 * @param {{ port: number, command: string, args: string[], env: NodeJS.ProcessEnv, logFile: string,
 *   echo?: (chunk: Buffer) => void, timeoutMs?: number }} options  `echo` also gets the server's output.
 */
export async function ensureServer({ port, command, args, env, logFile, echo, timeoutMs = 40_000 }) {
  const running = await probe(port);
  if (running) return { server: null, version: running.version };

  const log = openLog(logFile);
  const tail = [];
  const server = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  const keep = (chunk) => {
    log.write(chunk);
    echo?.(chunk);
    tail.push(...String(chunk).split("\n").filter(Boolean));
    tail.splice(0, Math.max(0, tail.length - TAIL_LINES));
  };
  server.stdout.on("data", keep);
  server.stderr.on("data", keep);
  let ended = null; // why the process is gone, once it is
  server.once("error", (error) => (ended = `It could not be started: ${error.message}`));
  server.once("exit", (code) => (ended ??= `It stopped with code ${code ?? 1}.`));

  for (const started = Date.now(); Date.now() - started < timeoutMs; await wait(200)) {
    if (ended) throw new StartError(`The Kahya server did not start. ${ended}`, tail.join("\n"));
    const answer = await probe(port);
    if (answer) return { server, version: answer.version };
  }
  server.kill("SIGKILL");
  throw new StartError("The Kahya server did not answer in time.", tail.join("\n"));
}
