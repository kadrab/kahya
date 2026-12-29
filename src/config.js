import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Reads settings from the environment; prepares folders and secrets. */
const { version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));

export function loadConfig(env = process.env) {
  const home = env.KAHYA_HOME || path.join(os.homedir(), ".kahya");
  const dirs = {
    work: path.join(home, "work"), // copies mounted into containers
    git: path.join(home, "git"), // host only: trusted git data
    skills: path.join(home, "skills"),
    guardians: path.join(home, "guardians"),
    clients: path.join(home, "connections"),
    network: path.join(home, "network"), // rules read by the proxy containers
    models: path.join(home, "models"), // the search model, downloaded once
    telegram: path.join(home, "telegram"), // bot tokens of the chats Kahya follows
  };
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
  return {
    home,
    dirs,
    version,
    database: path.join(home, "kahya.db"),
    auditDatabase: path.join(home, "audit.db"),
    searchModel: env.KAHYA_SEARCH_MODEL ?? "Xenova/paraphrase-multilingual-MiniLM-L12-v2", // "off": match by letters only
    userHome: os.homedir(), // where the user's own CLIs keep their skills
    telegramApi: env.KAHYA_TELEGRAM_API || "https://api.telegram.org", // or a Bot API server of your own
    cli: fileURLToPath(new URL("../bin/kahya.js", import.meta.url)),
    imageDir: fileURLToPath(new URL("../image", import.meta.url)), // what the agent image is built from
    port: Number(env.KAHYA_PORT || 4700),
    guestAddress: guestAddress(env.KAHYA_GUEST_ADDRESS), // where other people's agents ask for a board; off when empty
    image: env.KAHYA_IMAGE || "kahya-agent:latest",
    prefix: env.KAHYA_PREFIX || "kahya",
    uiToken: persistentSecret(path.join(home, "ui-token")),
    coordinatorToken: persistentSecret(path.join(home, "mcp-token")),
    /** The folder mounted as /work in the account's container. */
    accountWorkDir: (account) => path.join(dirs.work, account.workspace_id, account.id),
  };
}

/** "host:port", as the owner chose it. Without it the guest server is not started. */
function guestAddress(text) {
  const found = /^(.+):(\d{2,5})$/.exec(String(text ?? "").trim());
  return found ? { host: found[1], port: Number(found[2]) } : null;
}

export const newSecret = () => crypto.randomBytes(24).toString("hex");
export const hashSecret = (secret) => crypto.createHash("sha256").update(String(secret)).digest("hex");
export function secretsEqual(a, b) {
  const x = Buffer.from(String(a ?? ""));
  const y = Buffer.from(String(b ?? ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function persistentSecret(file) {
  if (!fs.existsSync(file)) fs.writeFileSync(file, newSecret(), { mode: 0o600 });
  return fs.readFileSync(file, "utf8").trim();
}
