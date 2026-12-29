import { clip } from "../text.js";
import { oneLine } from "./front-matter.js";
import { SHARED_SCOPE } from "./instruction-files.js";
import { DESCRIPTION_PROMPT, describeRequest } from "./prompts.js";

const PID_KEY = "describe";
const MAX_MINUTES = 3;
const LIMITS = { summary: 200, description: 300, triggers: 240 };

/**
 * Says in plain words what a skill or a guardian does, so that nobody has to read its instructions to
 * find out. What belongs to one workspace is only shown to an account of that workspace; what all of
 * them share goes to the coordinator's account.
 */
export class DescriptionWriter {
  #registry;
  #engines;
  #accounts;
  #cli;
  #coordinator;

  constructor({ registry, engines, accounts, cli, coordinator }) {
    this.#registry = registry;
    this.#engines = engines;
    this.#accounts = accounts;
    this.#cli = cli;
    this.#coordinator = coordinator;
  }

  /**
   * @param {"skill"|"guardian"} kind
   * @param {{ scope: string, name: string, body: string }} item
   * @returns {Promise<{ summary: string, description: string, triggers: string }>}  Empty where it has nothing to say.
   */
  async write(kind, item) {
    const ask = () => this.#ask(kind, item);
    return readAnswer(await (item.scope === SHARED_SCOPE ? this.#coordinator.betweenReplies(ask) : ask()));
  }

  async #ask(kind, { scope, name, body }) {
    const account = this.#writerFor(scope);
    if (!account) throw new Error("There is no account that can write a description");
    const engine = this.#engines.get(account.engine);
    await this.#accounts.prepare(account);
    const input = { prompt: describeRequest(kind, { name, body }), model: account.model };
    // As coordinator a CLI has no tools of its own, which is what this needs.
    const argv = scope === SHARED_SCOPE ? engine.coordinator.run(input, DESCRIPTION_PROMPT) : engine.run(input);
    const outcome = await this.#cli.run(account, engine, argv, {
      ...{ cwd: "/work", pidKey: PID_KEY, minutes: MAX_MINUTES },
      onSession: () => {}, // nothing continues from here
    });
    if (outcome.status !== "done") throw new Error(outcome.error);
    return outcome.final;
  }

  #writerFor(scope) {
    const account =
      scope === SHARED_SCOPE
        ? this.#registry.coordinatorAccount()
        : this.#registry.account(
            this.#registry.requireWorkspace(scope).default_account_id || this.#registry.accounts(scope)[0]?.id,
          );
    return account && !(account.paused_until > Date.now()) ? account : null;
  }
}

/** What a model wrote is data: known fields only, one line each, limited length. */
export function readAnswer(text) {
  const found = /\{[\s\S]*\}/.exec(String(text))?.[0];
  const answer = found ? JSON.parse(found) : {};
  const clean = ([key, length]) => [key, typeof answer[key] === "string" ? clip(oneLine(answer[key]), length) : ""];
  const fields = Object.fromEntries(Object.entries(LIMITS).map(clean));
  if (!fields.summary) throw new Error("The answer holds no description");
  return fields;
}

/** Stands in until a description is written, or when no account can write one: how the text begins. */
export function firstWords(body) {
  const line =
    String(body ?? "")
      .split("\n")
      .map((item) => oneLine(item.replace(/^[\s\-*#>\d.)]+/, "").replace(/[*_`]/g, "")))
      .find(Boolean) || "";
  const sentence = /^(.{12,}?[.!?])(?:\s|$)/.exec(line)?.[1] || line;
  return clip(sentence, LIMITS.summary);
}
