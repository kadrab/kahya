import { UserError } from "../errors.js";

const LOG_LINES = 6;

/**
 * The image every account's container is made from. A checkout builds it with `make`; the desktop
 * app has no command line, so the user builds it from the page, once, and watches it happen.
 */
export class AgentImage {
  #runtime;
  #bus;
  #building = false;
  #log = [];
  #error = "";

  constructor({ runtime, bus }) {
    this.#runtime = runtime;
    this.#bus = bus;
  }

  /** "present", "missing", "building" or "failed", with the last lines of a build that runs or failed. */
  async status() {
    if (this.#building) return { state: "building", log: this.#log };
    const state = await this.#runtime.imageState();
    if (state === "missing" && this.#error) return { state: "failed", error: this.#error, log: this.#log };
    return { state };
  }

  /** Starts the build and returns at once; it takes minutes. `status` says how it goes. */
  build() {
    if (this.#building) throw new UserError("The image is already being built");
    this.#building = true;
    this.#log = [];
    this.#error = "";
    const done = (error) => {
      this.#building = false;
      this.#error = error ? error.message : "";
      this.#changed();
    };
    this.#runtime.buildImage((line) => this.#note(line)).then(() => done(), done);
    this.#changed();
  }

  #note(line) {
    const text = String(line).trim();
    if (!text) return;
    this.#log = [...this.#log, text].slice(-LOG_LINES);
    this.#changed();
  }

  #changed() {
    this.#bus.emit("change", { what: "image" });
  }
}
