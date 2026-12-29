import { REPORT_SCHEMA, asArgument, extractReport, formatReport, guardianPrompt, reportVerdict } from "./prompts.js";

const MAX_MINUTES = 30;

/**
 * What came of one guardian. The status is Kahya's own finding where it can be: whether files changed
 * is read from the copy; only that something is left open comes from the guardian's report.
 *
 * @typedef {object} GuardianResult
 * @property {string} name
 * @property {"passed"|"fixed"|"open"|"failed"} status
 * @property {string} report
 */

/**
 * Has the guardians of a workspace look at what a turn changed. Each is a run of its own on the
 * account that did the work, with a fresh memory, so it judges the files and not the intentions. That
 * it runs is decided here, not by a prompt.
 */
export class GuardianRunner {
  #library;
  #cli;
  #installer;

  /** @param {{ library: import("./guardian-library.js").GuardianLibrary, cli: import("./cli-runner.js").CliRunner, installer: import("./skill-installer.js").SkillInstaller }} services */
  constructor({ library, cli, installer }) {
    this.#library = library;
    this.#cli = cli;
    this.#installer = installer;
  }

  /** The guardians that may look at a change in this workspace; which ones do depends on the files. */
  of(workspaceId) {
    return this.#library.forWorkspace(workspaceId);
  }

  /**
   * @param {object} work
   * @param {import("../runtime/project-copy.js").ProjectCopy} work.copy
   * @param {{ account: object, cwd: string, pidKey: string }} work.place
   * @returns {Promise<{ guardians: GuardianResult[], tokensIn: number, tokensOut: number }>}
   */
  async run({ copy, engine, place, model, request, onEvent, isStopped }) {
    const done = { guardians: [], tokensIn: 0, tokensOut: 0 };
    // Without guardians nothing is marked as looked at, so the first one also sees earlier changes.
    if (!this.#library.forWorkspace(place.account.workspace_id).length) return done;
    const watching = this.#library.watching(place.account.workspace_id, await copy.changedSinceGuarded());
    for (const { guardian, files } of watching) {
      if (isStopped()) return done;
      onEvent({
        kind: "tool",
        text: `Guardian ${guardian.name}: looks at ${files.length} changed ${files.length === 1 ? "file" : "files"}`,
      });
      const folder = guardian.files.length
        ? await this.#installer.installGuardian(place.account, engine, {
            name: guardian.name,
            folder: this.#library.folder(guardian),
          })
        : "";
      const input = { prompt: asArgument(guardianPrompt({ guardian, files, request, folder })), model };
      const before = (await copy.diff()).tree;
      const outcome = await this.#cli.run(
        place.account,
        engine,
        engine.run({ ...input, reportSchema: REPORT_SCHEMA }),
        {
          ...{ cwd: place.cwd, pidKey: place.pidKey, minutes: MAX_MINUTES, onEvent },
          onSession: () => {}, // the task goes on in the session of its own agent
        },
      );
      const changed = (await copy.diff()).tree !== before;
      done.guardians.push(resultOf(guardian, outcome, changed));
      done.tokensIn += outcome.tokensIn;
      done.tokensOut += outcome.tokensOut;
      // The others would run into the same limit.
      if (outcome.status === "limit") break;
    }
    const complete = done.guardians.length === watching.length && done.guardians.every((g) => g.status !== "failed");
    if (complete && !isStopped()) await copy.markGuarded();
    return done;
  }
}

function resultOf({ name }, outcome, changed) {
  if (outcome.status !== "done") return { name, status: "failed", report: outcome.error };
  const report = outcome.structuredReport
    ? formatReport(outcome.structuredReport)
    : extractReport(outcome.output, true);
  return { name, status: reportVerdict(report) ? "open" : changed ? "fixed" : "passed", report };
}
