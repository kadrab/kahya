import { UserError } from "../errors.js";
import { InstructionFiles } from "./instruction-files.js";
import { ANY_CHANGE, isArea, touches } from "./work-areas.js";

export const GUARDIAN_FILE = "GUARDIAN.md";

/**
 * Guardian files: shared by all workspaces or specific to one. A guardian holds rules that Kahya has
 * checked after every change in its area, whether or not anyone thought of it.
 *
 * @typedef {object} Guardian
 * @property {string} scope
 * @property {string} name
 * @property {string} summary  What it does, for the person who looks at the list.
 * @property {string} area     The work it watches; see `work-areas.js`.
 * @property {string} folders  Folders, separated by commas, that count as its area as well.
 * @property {string} body     Its rules.
 * @property {string[]} files  Scripts, references and assets its rules refer to.
 */
export class GuardianLibrary {
  #files;

  constructor(root) {
    this.#files = new InstructionFiles(root, GUARDIAN_FILE);
  }

  /** @returns {Guardian[]} */
  all() {
    return this.#files.all().map(asGuardian);
  }

  /** @returns {Guardian[]} */
  forWorkspace(workspaceId) {
    return this.#files.forWorkspace(workspaceId).map(asGuardian);
  }

  /** @returns {Guardian|undefined} */
  find({ scope, name }) {
    return this.#files
      .inScope(scope)
      .map(asGuardian)
      .find((guardian) => guardian.name === name);
  }

  /** The guardians of a workspace that have to look at these files, each with the ones that concern it. */
  watching(workspaceId, files) {
    return this.forWorkspace(workspaceId)
      .map((guardian) => ({ guardian, files: files.filter((file) => touches(file, guardian)) }))
      .filter((watch) => watch.files.length > 0);
  }

  save({ scope, name, summary = "", area, folders = "", body = "" }, pack = null) {
    if (!isArea(area)) throw new UserError("Choose the work this guardian watches");
    if (!body.trim()) throw new UserError("Write the rules this guardian checks");
    const metadata = { "kahya-summary": summary, "kahya-area": area, "kahya-folders": folders };
    // With a description the folder can be installed as a skill, which is how its files reach the agent.
    this.#files.write({ scope, name, description: summary, metadata, body }, pack);
  }

  folder(guardian) {
    return this.#files.folder(guardian);
  }

  remove(guardian) {
    this.#files.remove(guardian);
  }
}

/** A file somebody wrote by hand may name no known area; watching too much is safer than nothing. */
const asGuardian = ({ scope, name, body, files, field }) => ({
  ...{ scope, name, body, files },
  summary: field("kahya-summary"),
  area: isArea(field("kahya-area")) ? field("kahya-area") : ANY_CHANGE,
  folders: field("kahya-folders"),
});
