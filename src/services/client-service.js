import fs from "node:fs";
import path from "node:path";
import { hashSecret, newSecret } from "../config.js";
import { json } from "../engines/engine.js";
import { UserError } from "../errors.js";
import { shellQuote, slugify } from "../text.js";
import { ClientCaller } from "./callers.js";
import { coordinatorSkill } from "./coordinator-skill.js";
import { CLIENT_INSTRUCTIONS } from "./prompts.js";

const SEEN_INTERVAL_MS = 30_000;
const SKILL_NAME = "kahya";
const SKILL_FILE = "SKILL.md";
const CONNECTION_FILE = "connection.json";
const LAUNCHER = "kahya";
export const MODES = ["script", "mcp"];

/**
 * Connects the user's own CLI as a coordinator. Each connection has its own token, of which only a
 * hash is stored, and a folder with what that CLI needs.
 *
 * - `mcp`: the CLI is started in the connection folder, where it has the MCP server and little else.
 * - `script`: a skill in the CLI's own skill folder, so it can delegate from any folder by running the
 *   launcher of the connection.
 */
export class ClientService {
  #db;
  #engines;
  #registry;
  #bus;
  #root;
  #url;
  #home;
  #cli;

  /**
   * @param {object} options
   * @param {string} options.root  Folder of the connections.
   * @param {string} options.url   Address of the server.
   * @param {string} options.home  The user's home folder, where their CLIs look for skills.
   * @param {string[]} options.cli Command that starts the Kahya command line.
   */
  constructor({ db, engines, registry, bus, root, url, home, cli }) {
    this.#db = db;
    this.#engines = engines;
    this.#registry = registry;
    this.#bus = bus;
    this.#root = root;
    this.#url = url;
    this.#home = home;
    this.#cli = cli;
  }

  list() {
    return this.#db.all("SELECT * FROM clients WHERE revoked_at IS NULL ORDER BY created_at").map((client) => ({
      id: client.id,
      name: client.name,
      engine: client.engine,
      mode: client.mode,
      workspace_id: client.workspace_id,
      created_at: client.created_at,
      last_seen_at: client.last_seen_at,
      skill_path: client.skill_path,
      command: this.#command(client),
    }));
  }

  /** The name a connection was given; also for one that was disconnected since. */
  name(id) {
    return this.#db.get("SELECT name FROM clients WHERE id=?", id)?.name;
  }

  create({ engine: engineId, name, workspace_id: workspaceId, mode = "mcp" }) {
    const engine = this.#engines.get(engineId);
    if (!MODES.includes(mode)) throw new UserError("Unknown connection type: " + mode);
    if (mode === "mcp" && !engine.client)
      throw new UserError(`${engine.name} cannot connect to Kahya as a coordinator`);
    const workspace = workspaceId ? this.#registry.requireWorkspace(workspaceId) : null;
    const label = name?.trim() || engine.name;
    const id = this.#freeId(slugify(label) || engine.id);
    const token = newSecret();
    const skillPath = mode === "script" ? this.#installSkill(id, engine, workspace, token) : "";
    if (mode === "mcp")
      this.#writeFiles(this.#folder(id), engine.client.files({ url: `${this.#url}/mcp`, token }, CLIENT_INSTRUCTIONS));
    this.#db.run(
      "INSERT INTO clients(id,name,engine,workspace_id,token_hash,mode,skill_path,created_at) VALUES(?,?,?,?,?,?,?,?)",
      ...[id, label, engine.id, workspaceId || null, hashSecret(token), mode, skillPath, Date.now()],
    );
    this.#changed();
    return { id };
  }

  /** Invalidates the token and deletes the files that hold or use it. Past tasks stay. */
  revoke(id) {
    const client = this.#db.get("SELECT * FROM clients WHERE id=? AND revoked_at IS NULL", id);
    if (!client) throw new UserError("Connection not found", 404);
    this.#db.run("UPDATE clients SET revoked_at=? WHERE id=?", Date.now(), id);
    const engine = this.#engines.get(client.engine);
    const generated = client.mode === "mcp" ? engine.client.files({ url: "", token: "" }, "") : [];
    for (const file of [...generated.map((item) => item.path), CONNECTION_FILE, LAUNCHER])
      fs.rmSync(path.join(this.#folder(id), file), { force: true });
    if (client.skill_path && this.#ownsSkill(client)) fs.rmSync(client.skill_path, { recursive: true, force: true });
    this.#changed();
  }

  /** @returns {ClientCaller|null} */
  authenticate(token) {
    const client = this.#db.get("SELECT * FROM clients WHERE token_hash=? AND revoked_at IS NULL", hashSecret(token));
    if (!client) return null;
    if (Date.now() - (client.last_seen_at || 0) > SEEN_INTERVAL_MS) {
      this.#db.run("UPDATE clients SET last_seen_at=? WHERE id=?", Date.now(), client.id);
      this.#changed();
    }
    return new ClientCaller(client);
  }

  /** The token stays in the connection folder; the skill only names the launcher next to it. */
  #installSkill(id, engine, workspace, token) {
    const folder = this.#folder(id);
    const launcher = path.join(folder, LAUNCHER);
    const start = this.#cli.map(shellQuote).join(" ");
    this.#writeFiles(folder, [
      { path: CONNECTION_FILE, content: json({ url: this.#url, token }) },
      {
        path: LAUNCHER,
        content: `#!/bin/sh\n# Kahya connection "${id}". The token is in ${CONNECTION_FILE}, next to this file.\nKAHYA_CONNECTION="$(dirname "$0")/${CONNECTION_FILE}" exec ${start} "$@"\n`,
        mode: 0o700,
      },
    ]);
    const skills = path.join(this.#home, engine.skillsDir);
    const name = fs.existsSync(path.join(skills, SKILL_NAME)) ? `${SKILL_NAME}-${id}` : SKILL_NAME;
    const scope = workspace ? `only the workspace "${workspace.name}"` : "all workspaces";
    const content = coordinatorSkill({ name, command: shellQuote(launcher), scope });
    fs.mkdirSync(path.join(skills, name), { recursive: true });
    fs.writeFileSync(path.join(skills, name, SKILL_FILE), content);
    return path.join(skills, name);
  }

  /** The user may have replaced the skill with something of their own in the meantime. */
  #ownsSkill(client) {
    const file = path.join(client.skill_path, SKILL_FILE);
    return fs.existsSync(file) && fs.readFileSync(file, "utf8").includes(path.join(this.#folder(client.id), LAUNCHER));
  }

  #writeFiles(folder, files) {
    for (const file of files) {
      const target = path.join(folder, file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, file.content, { mode: file.mode || 0o600 });
    }
  }

  #command(client) {
    if (client.mode === "script") return `${shellQuote(path.join(this.#folder(client.id), LAUNCHER))} api`;
    const { command } = this.#engines.get(client.engine).client;
    return `cd ${shellQuote(this.#folder(client.id))} && ${command.map(shellQuote).join(" ")}`;
  }

  #folder(id) {
    return path.join(this.#root, id);
  }

  #freeId(base) {
    for (let n = 1; ; n++) {
      const id = n === 1 ? base : `${base}-${n}`;
      if (!this.#db.get("SELECT 1 FROM clients WHERE id=?", id)) return id;
    }
  }

  #changed() {
    this.#bus.emit("change", { what: "clients" });
  }
}
