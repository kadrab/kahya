import fs from "node:fs";
import path from "node:path";
import { UserError } from "../errors.js";
import { slugify } from "../text.js";
import { call, kahyaHome } from "./connection.js";

const FILE = "connection.json";
const ASK_EVERY_MS = 3000;
const GIVE_UP_AFTER_MS = 16 * 60_000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function options(args) {
  const at = args.indexOf("--name");
  const name = at < 0 ? "" : args[at + 1] || "";
  const [address] = at < 0 ? args : args.toSpliced(at, 2);
  if (!address || !name) throw new UserError('Use "kahya board join <address> --name <who>".');
  const url = (/^https?:\/\//.test(address) ? address : `http://${address}`).replace(/\/+$/, "");
  if (!URL.canParse(url)) throw new UserError(`"${address}" is not an address`);
  return { url, name };
}

/**
 * The guest's side of asking for a board: sends the request, shows the code the owner should see
 * too, and waits for their answer. Once allowed, it writes a connection that `kahya api` and
 * `kahya run` use like any other, so the agent works with the board by writing short scripts.
 */
export async function joinBoard(args, { env, out }) {
  const { url, name } = options(args);
  const pause = Number(env.KAHYA_ASK_EVERY_MS) || ASK_EVERY_MS;
  const asked = await answer(call({ url, token: "" }, { method: "POST", pathname: "/join", body: { name } }));
  out(`Asked for a board at ${url}.\nCode: ${asked.code}. Tell it to the owner; waiting for their answer...`);
  const connection = { url, token: asked.secret };
  for (const started = Date.now(); Date.now() - started < GIVE_UP_AFTER_MS; await wait(pause)) {
    const { status, access } = await answer(call(connection, { method: "GET", pathname: "/join" }));
    if (status === "pending") continue;
    if (status !== "granted") throw new UserError(`The owner did not allow it (${status}).`);
    const file = path.join(kahyaHome(env), "guest", slugify(new URL(url).host), FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(connection), { mode: 0o600 });
    out(
      `Allowed: ${access === "write" ? "reading and writing" : "reading"}.\nUse it with:\n  KAHYA_CONNECTION=${file} kahya api\n  KAHYA_CONNECTION=${file} kahya run script.js`,
    );
    return 0;
  }
  throw new UserError("Nobody answered in time. Ask again when the owner is there.");
}

async function answer(request) {
  const { status, text } = await request.catch((error) => {
    throw new UserError(`Could not reach that Kahya: ${error.message}`);
  });
  const body = JSON.parse(text || "{}");
  if (status >= 400) throw new UserError(body.error || `The request was refused (${status})`);
  return body;
}
