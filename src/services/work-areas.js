/**
 * Which kind of work a changed file is. Guardians are chosen by this and not by the words of the
 * request: "make the list faster" does not say interface, but the files that changed do.
 */
export const ANY_CHANGE = "any";

const TEST = /(^|\/)(tests?|__tests__|specs?|e2e|cypress)\/|[._-](test|spec)\.\w+$|(^|\/)test_[^/]+$/i;
const DOCS = /\.(mdx?|rst|adoc|txt)$|(^|\/)docs?\//i;
const DATABASE =
  /\.(sql|prisma)$|(^|\/)(migrations?|migrate|schemas?|seeds?|db|database)\/|(^|\/)[\w-]*(migrations?|schema)\.\w+$/i;

/** Files that are interface wherever they are. */
const INTERFACE_FILE =
  /\.(css|scss|sass|less|styl|html?|jsx|tsx|vue|svelte|astro|hbs|ejs|erb|blade\.php|twig|jinja2?|cshtml|razor|xaml|storyboard|xib|dart|swift|svg)$/i;
/** Kotlin and scripts say it by their name or by the folder they are in. */
const INTERFACE_NAME = /(Screen|View|Page|Component|Widget|Dialog|Layout|Theme|Activity|Fragment)\.(kt|m?[jt]s)$/;
const INTERFACE_FOLDER =
  /(^|\/)(ui|frontend|front-end|public|components?|pages|views|screens|layouts?|styles?|themes?|widgets|hooks)\//i;
const SCRIPT = /\.[cm]?[jt]s$/i;
const SERVER_FOLDER = /(^|\/)(api|server|backend|functions|workers?)\//i;

const CODE = /\.([cm]?[jt]s|py|go|rb|rs|java|kt|kts|scala|cs|fs|php|ex|exs|erl|clj|c|cc|cpp|h|hpp|pl|lua|sh)$/i;

const isInterface = (file) =>
  INTERFACE_FILE.test(file) ||
  INTERFACE_NAME.test(file) ||
  (SCRIPT.test(file) && INTERFACE_FOLDER.test(file) && !SERVER_FOLDER.test(file));

/** @type {Record<string, (file: string) => boolean>} */
const AREAS = {
  [ANY_CHANGE]: () => true,
  ui: (file) => !TEST.test(file) && !DOCS.test(file) && isInterface(file),
  backend: (file) => !TEST.test(file) && !DOCS.test(file) && CODE.test(file) && !isInterface(file),
  database: (file) => !TEST.test(file) && !DOCS.test(file) && DATABASE.test(file),
  tests: (file) => TEST.test(file),
  docs: (file) => DOCS.test(file),
};

export const isArea = (area) => Object.hasOwn(AREAS, area ?? "");

/** `folders` is for projects that keep an area where nobody would look for it. */
export function touches(file, { area, folders = "" }) {
  const own = folders
    .split(",")
    .map((folder) => folder.trim().replace(/^\.?\/+|\/+$/g, ""))
    .filter(Boolean);
  return own.some((folder) => file.startsWith(folder + "/")) || AREAS[area](file);
}
