import { spawn } from "node:child_process";
import os from "node:os";

// Git settings of the user and the agent are not executed: hooks, fsmonitor and filters are off.
const SAFE_OPTIONS = [
  "core.hooksPath=/dev/null",
  "core.fsmonitor=false",
  "protocol.ext.allow=never",
  "safe.directory=*",
  "core.quotepath=false",
].flatMap((option) => ["-c", option]);

const environment = (extra) => ({
  PATH: process.env.PATH,
  HOME: os.homedir(),
  LANG: "C.UTF-8",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  ...extra,
});

/** Runs git with isolated settings and returns stdout as a Buffer. Exit codes outside `okCodes` are errors. */
export function git(args, { cwd, input, env, okCodes = [0] } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("git", [...SAFE_OPTIONS, ...args], { cwd, env: environment(env) });
    const chunks = [];
    let errors = "";
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => (errors += chunk));
    child.on("error", reject);
    child.on("close", (code) =>
      okCodes.includes(code)
        ? resolve(Buffer.concat(chunks))
        : reject(new Error(errors.trim() || `git ${args[0]} exited with ${code}`)),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

export const gitText = async (args, options) => (await git(args, options)).toString().trim();
export const splitNul = (buffer) => buffer.toString().split("\0").filter(Boolean);
