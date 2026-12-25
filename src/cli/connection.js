import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { UserError } from "../errors.js";

const FILE = "connection.json";
export const kahyaHome = (env) => env.KAHYA_HOME || path.join(os.homedir(), ".kahya");

/** The connection named by KAHYA_CONNECTION, or the only one there is. */
export function loadConnection(env) {
  const file = env.KAHYA_CONNECTION || onlyConnection(path.join(kahyaHome(env), "connections"));
  if (!fs.existsSync(file))
    throw new UserError(`There is no connection at ${file}. Create one on the Connections page.`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function onlyConnection(root) {
  const found = fs.existsSync(root)
    ? fs.readdirSync(root).filter((name) => fs.existsSync(path.join(root, name, FILE)))
    : [];
  if (found.length === 1) return path.join(root, found[0], FILE);
  const hint = found.length
    ? `There are several connections (${found.join(", ")}). Run the "kahya" file inside the folder of one of them`
    : 'No scripting connection yet. Open Kahya, go to Connections and choose "Connect a CLI"';
  throw new UserError(`${hint}.`);
}

/**
 * One request to the server. Uses `node:http` because a script may wait for minutes, which the
 * built-in `fetch` gives up on.
 * @returns {Promise<{ status: number, text: string }>}
 */
export function call({ url, token }, { method, pathname, body }) {
  const payload = body && JSON.stringify(body);
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(payload && { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }),
  };
  return new Promise((resolve, reject) => {
    const request = http.request(new URL(pathname, url), { method, headers }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString() }));
    });
    request.on("error", (error) =>
      reject(error.code === "ECONNREFUSED" ? new UserError(`Kahya is not running at ${url}. Start it first.`) : error),
    );
    request.end(payload);
  });
}
