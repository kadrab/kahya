import crypto from "node:crypto";
import { hashSecret, newSecret } from "../config.js";
import { UserError } from "../errors.js";
import { clip } from "../text.js";
import { GuestCaller } from "./callers.js";

const ACCESS = ["read", "write"];
const NAME_LENGTH = 60;
const MAX_PENDING = 8;
const ANSWER_WITHIN_MS = 15 * 60_000;
const SEEN_INTERVAL_MS = 30_000;
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // without the ones that look alike

/**
 * Agents of other people that may use a board. An agent asks; nothing is open to it until the
 * owner allows it, for one workspace and for reading or also writing. The secret it got when it
 * asked becomes its key then; only a hash of it is stored.
 */
export class GuestService {
  #store;
  #registry;
  #bus;

  constructor({ store, registry, bus }) {
    this.#store = store;
    this.#registry = registry;
    this.#bus = bus;
  }

  /** What the asking agent gets: a code to read to the owner, and the secret it will use. */
  request({ name }) {
    this.#store.expireGuests(Date.now() - ANSWER_WITHIN_MS);
    const label = clip(
      String(name ?? "")
        .replace(/[\s<>"]+/g, " ")
        .trim(),
      NAME_LENGTH,
    );
    if (!label) throw new UserError("Say who is asking, for example: Deniz, Claude Code");
    if (this.#store.guests("pending").length >= MAX_PENDING)
      throw new UserError("Too many requests are waiting for the owner. Try again later.", 429);
    const secret = newSecret();
    const code = Array.from(crypto.randomBytes(4), (byte) => CODE_LETTERS[byte % CODE_LETTERS.length]).join("");
    this.#store.addGuest({ name: label, code, secretHash: hashSecret(secret) });
    this.#changed();
    return { code, secret };
  }

  /** What the agent learns when it asks again with its secret. */
  status(secret) {
    this.#store.expireGuests(Date.now() - ANSWER_WITHIN_MS);
    const guest = secret && this.#store.guestBySecret(hashSecret(secret));
    if (!guest) return null;
    return { status: guest.status, ...(guest.status === "granted" && { access: guest.access }) };
  }

  /** @returns {GuestCaller|null} The caller a granted guest acts as. */
  authenticate(secret) {
    const guest = secret && this.#store.guestBySecret(hashSecret(secret));
    if (!guest || guest.status !== "granted") return null;
    if (Date.now() - (guest.last_seen_at || 0) > SEEN_INTERVAL_MS) this.#store.seenGuest(guest.id);
    return new GuestCaller(guest);
  }

  pending() {
    this.#store.expireGuests(Date.now() - ANSWER_WITHIN_MS);
    return this.#store.guests("pending");
  }

  granted() {
    return this.#store.guests("granted");
  }

  /** The owner's yes: which board, and how far. */
  grant(id, { workspace_id: workspaceId, access }) {
    const guest = this.#waiting(id);
    const workspace = this.#registry.requireWorkspace(workspaceId);
    if (!ACCESS.includes(access)) throw new UserError("Choose reading, or reading and writing");
    this.#store.decideGuest(guest.id, { status: "granted", workspaceId: workspace.id, access });
    this.#changed();
  }

  refuse(id) {
    this.#store.decideGuest(this.#waiting(id).id, { status: "refused" });
    this.#changed();
  }

  /** Ends a guest's access at once; its secret is worth nothing afterwards. */
  revoke(id) {
    const guest = this.#store.guest(Number(id));
    if (!guest || guest.status !== "granted") throw new UserError("Guest not found", 404);
    this.#store.decideGuest(guest.id, { status: "revoked", workspaceId: guest.workspace_id, access: guest.access });
    this.#changed();
  }

  #waiting(id) {
    this.#store.expireGuests(Date.now() - ANSWER_WITHIN_MS);
    const guest = this.#store.guest(Number(id));
    if (!guest || guest.status !== "pending") throw new UserError("This request is no longer open", 404);
    return guest;
  }

  #changed() {
    this.#bus.emit("change", { what: "inbox" });
  }
}
