import { UserError } from "../errors.js";
import { slugify } from "../text.js";
import { fieldOf, splitText } from "./front-matter.js";
import { isName } from "./instruction-files.js";

const MAIN = /(^|\/)(SKILL|GUARDIAN)\.md$/i;
const LEFTOVERS = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|\.git)(\/|$)/;
const depth = (file) => file.split("/").length;

/**
 * Reads a folder of instructions the way skills are handed around: a SKILL.md with a name and a
 * description, and next to it the scripts, references and assets it refers to. A guardian has the same
 * shape, so either can be added from either.
 *
 * @param {import("../runtime/zip-archive.js").ArchivedFile[]} archived
 * @returns {{ item: { name: string, description: string, body: string }, field: (key: string) => string, pack: import("./instruction-files.js").Pack }}
 */
export function readPack(archived) {
  const files = archived.filter(({ path }) => !LEFTOVERS.test(path));
  const main = findMain(files);
  const root = main.path.replace(MAIN, "$1");
  const text = main.data
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .replaceAll("\r\n", "\n");
  const { head, body } = splitText(text);
  const field = (key) => fieldOf(head, key);
  const wanted = field("name") || root.split("/").at(-2) || "";
  const name = isName(wanted) ? wanted : slugify(wanted);
  if (!name) throw new UserError("The SKILL.md in this archive has no name");
  return {
    item: { name, description: field("description"), body: body.trim() },
    field,
    pack: {
      text,
      files: files
        .filter((file) => file !== main && file.path.startsWith(root))
        .map((file) => ({ ...file, path: file.path.slice(root.length) }))
        // The main file is written from its parts; another one beside it would be a second truth.
        .filter(({ path }) => !(MAIN.test(path) && depth(path) === 1)),
    },
  };
}

function findMain(files) {
  const found = files.filter(({ path }) => MAIN.test(path)).sort((a, b) => depth(a.path) - depth(b.path));
  if (!found.length) throw new UserError("There is no SKILL.md in this archive");
  const folders = new Set(
    found.filter(({ path }) => depth(path) === depth(found[0].path)).map(({ path }) => path.replace(MAIN, "$1")),
  );
  if (folders.size > 1) throw new UserError("This archive holds several skills. Add them one at a time.");
  return found[0];
}
