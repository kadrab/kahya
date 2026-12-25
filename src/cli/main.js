import fs from "node:fs";
import { UserError } from "../errors.js";
import { joinBoard } from "./board-guest.js";
import { call, loadConnection } from "./connection.js";
import { desktopApp, openWindow } from "./desktop-app.js";

const HELP = `Usage: kahya <command>

  start                 Start the server in this terminal
  open                  Open the Kahya window, starting the server if needed
  install               Install Kahya as an app that starts with your computer
  uninstall             Remove the app; your data stays
  api                   Print the API a coordinator script can use
  run [--seconds N] [file]
                        Run a coordinator script, from a file or standard input
  board join <address> --name <who>
                        Ask the owner of another Kahya for one of its boards
`;

/** @returns {Promise<number>} The exit code. */
export async function main(args, { env = process.env, stdin = process.stdin, out = console.log } = {}) {
  const [name = "help", ...rest] = args;
  const command = COMMANDS[name];
  if (!command) {
    console.error(`Unknown command "${name}".\n\n${HELP}`);
    return 2;
  }
  try {
    return (await command(rest, { env, stdin, out })) ?? 0;
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    console.error(error.message);
    return 1;
  }
}

const COMMANDS = {
  help: (args, { out }) => out(HELP),
  start: async () => void (await import("../main.js")),
  open: (args, { env, out }) => openWindow(env, out),
  install: (args, { env, out }) => desktopApp(env).install(out),
  uninstall: (args, { env, out }) => desktopApp(env).uninstall(out),
  board: ([action, ...rest], { env, out }) => {
    if (action !== "join") throw new UserError('Use "kahya board join <address> --name <who>".');
    return joinBoard(rest, { env, out });
  },
  api: async (args, { env, out }) => {
    const { text } = await answerOf(loadConnection(env), { method: "GET", pathname: "/script/api" });
    out(text);
  },
  run: async (args, { env, stdin, out }) => {
    const { seconds, file } = runOptions(args);
    const code = file ? fs.readFileSync(file, "utf8") : await readAll(stdin);
    const { text } = await answerOf(loadConnection(env), {
      method: "POST",
      pathname: "/script",
      body: { code, seconds },
    });
    out(JSON.stringify(JSON.parse(text), null, 1));
    return JSON.parse(text).ok ? 0 : 1;
  },
};

function runOptions(args) {
  const at = args.indexOf("--seconds");
  const seconds = at < 0 ? undefined : Number(args[at + 1]);
  const [file] = at < 0 ? args : args.toSpliced(at, 2);
  return { seconds, file: file === "-" ? undefined : file };
}

async function answerOf(connection, request) {
  const answer = await call(connection, request);
  if (answer.status === 401) throw new UserError("Kahya refused this connection. It may have been disconnected.");
  if (answer.status >= 400) throw new UserError(JSON.parse(answer.text).error || answer.text);
  return answer;
}

async function readAll(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}
