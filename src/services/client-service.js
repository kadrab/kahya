import fs from "node:fs";
import path from "node:path";
import { hashSecret, newSecret } from "../config.js";
import { UserError } from "../errors.js";
import { shellQuote, slugify } from "../text.js";
import { ClientCaller } from "./callers.js";
import { CLIENT_INSTRUCTIONS } from "./prompts.js";

const SEEN_INTERVAL_MS = 30_000;

/**
 * Connects the user's own CLI as a coordinator. Each connection has its own token and a ready-made
 * folder with the settings for that CLI. Only a hash of the token is stored.
 */
export class ClientService {
  #db;
  #engines;
  #registry;
  #bus;
  #root;
  #url;

  constructor({ db, engines, registry, bus, root, url }) {
    this.#db = db;
    this.#engines = engines;
    this.#registry = registry;
    this.#bus = bus;
    this.#root = root;
    this.#url = url;
  }

  list() {
    return this.#db.all("SELECT * FROM clients WHERE revoked_at IS NULL ORDER BY created_at").map((client) => ({
      id: client.id,
      name: client.name,
      engine: client.engine,
      workspace_id: client.workspace_id,
      created_at: client.created_at,
      last_seen_at: client.last_seen_at,
      command: this.#command(client),
    }));
  }

  create({ engine: engineId, name, workspace_id: workspaceId }) {
    const engine = this.#engines.get(engineId);
    if (!engine.client) throw new UserError(`${engine.name} cannot connect to Kahya as a coordinator`);
    if (workspaceId) this.#registry.requireWorkspace(workspaceId);
    const label = name?.trim() || engine.name;
    const id = this.#freeId(slugify(label) || engine.id);
    const token = newSecret();
    this.#writeFiles(id, engine.client.files({ url: this.#url, token }, CLIENT_INSTRUCTIONS));
    this.#db.run(
      "INSERT INTO clients(id,name,engine,workspace_id,token_hash,created_at) VALUES(?,?,?,?,?,?)",
      ...[id, label, engine.id, workspaceId || null, hashSecret(token), Date.now()],
    );
    this.#changed();
    return { id };
  }

  /** Invalidates the token and deletes the config files that hold it. Past tasks stay. */
  revoke(id) {
    const client = this.#db.get("SELECT * FROM clients WHERE id=? AND revoked_at IS NULL", id);
    if (!client) throw new UserError("Connection not found", 404);
    this.#db.run("UPDATE clients SET revoked_at=? WHERE id=?", Date.now(), id);
    const generated = this.#engines.get(client.engine).client.files({ url: "", token: "" }, "");
    for (const file of generated) fs.rmSync(path.join(this.#folder(id), file.path), { force: true });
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

  #writeFiles(id, files) {
    for (const file of files) {
      const target = path.join(this.#folder(id), file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, file.content, { mode: 0o600 });
    }
  }

  #command(client) {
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
