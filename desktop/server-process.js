// How the app gets a running Kahya server: it uses the one that answers on the port, or starts one
// and waits for it. Nothing of Electron is used here, so this part runs in the tests as well.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { runningKahya } from "../src/running.js";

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
  const running = await runningKahya(port);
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
    const answer = await runningKahya(port);
    if (answer) return { server, version: answer.version };
  }
  server.kill("SIGKILL");
  throw new StartError("The Kahya server did not answer in time.", tail.join("\n"));
}

/**
 * Calls `onGone` once when the Kahya on the port stops answering, whoever started it. Several
 * misses in a row are needed, because a computer that wakes up or is busy answers late.
 * @returns {() => void} Ends the watch.
 */
export function watchServer({ port, everyMs = 3000, misses = 3, onGone }) {
  let missed = 0;
  let ended = false;
  const look = async () => {
    const answer = await runningKahya(port);
    if (ended) return;
    missed = answer ? 0 : missed + 1;
    if (missed < misses) return void (timer = setTimeout(look, everyMs));
    ended = true;
    onGone();
  };
  let timer = setTimeout(look, everyMs);
  return () => {
    ended = true;
    clearTimeout(timer);
  };
}

/** Whether something may be started again: at most `limit` times within `withinMs`, so a fault that stays does not loop. */
export function restartLimit({ limit = 3, withinMs = 60_000, now = Date.now } = {}) {
  let times = [];
  return () => {
    times = times.filter((at) => now() - at < withinMs);
    if (times.length >= limit) return false;
    times.push(now());
    return true;
  };
}
