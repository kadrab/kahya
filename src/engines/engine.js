/**
 * The contract between a CLI and Kahya. To add a CLI, write a file of this shape and add it to the
 * list in `engines/index.js`; services never branch on the name of a CLI.
 *
 * Commands are always argv arrays; user text never goes through a shell.
 *
 * @typedef {{ prompt: string, model?: string, session?: string, reportSchema?: object }} RunInput
 *   `reportSchema`: pass it on only if the CLI can return it next to its normal reply.
 * @typedef {{ code: number|null, out: string, err: string }} CommandResult
 * @typedef {{ url: string, token: string }} McpEndpoint
 * @typedef {{ path: string, content: string }} ConfigFile  Path relative to the home or connection folder.
 * @typedef {{ kind: "session"|"text"|"final"|"tool"|"log"|"error"|"limit", text: string,
 *     continues?: boolean }  `continues`: append the text without a gap.
 *   | { kind: "usage", in: number, out: number }
 *   | { kind: "completed" }                 The CLI finished its turn; errors before it were temporary.
 *   | { kind: "report", report: object }    A report that follows `reportSchema`.
 *   } EngineEvent
 *
 * @typedef {object} Engine
 * @property {string} id
 * @property {string} name
 * @property {string[]} login            Interactive login command.
 * @property {string[]} tui              Interactive CLI command.
 * @property {string} skillsDir          Skill directory relative to the home folder.
 * @property {(input: RunInput) => string[]} run
 * @property {(line: string) => EngineEvent[]} parse
 * @property {string[]} [environment]    "NAME=value" pairs for its runs, for example to keep it from calls that the network refuses.
 * @property {string[]} [hosts]          Hosts needed for login and use; same format as the network allow list.
 * @property {string[]} [models]         Fixed models, when no command lists them.
 * @property {{ command: string[], parse: (out: string) => string[] }} [modelList]
 * @property {{ command: string[], parse: (r: CommandResult, account: object) => { ok: boolean, detail: string } }} [auth]
 * @property {{ command: string[], timeoutMs: number, parse: (r: CommandResult) => { rows: object[], note?: string } }} [quota]
 * @property {string[]} [install]        Install command, run once in the container.
 * @property {(context: { account: object, localModels: string[], localUrl: string, coordinator: (McpEndpoint & { prompt: string })|null }) => ConfigFile[]} [configure]
 * @property {{ run: (input: RunInput, prompt: string) => string[] }} [coordinator]  Can act as the built-in coordinator.
 * @property {ClientSupport} [client]    Can drive Kahya as the user's own CLI.
 * @property {boolean} [supportsLocalModel]
 * @property {boolean} [requiresModel]
 * @property {boolean} [experimental]
 * @property {string} [note]             Shown while adding an account.
 *
 * @typedef {object} ClientSupport
 * @property {string[]} command          Command to run in the connection folder.
 * @property {"blocked"|"readonly"|"instructed"} guard  How the CLI is kept from doing the work itself.
 * @property {(endpoint: McpEndpoint, instructions: string) => ConfigFile[]} files
 */

export const MCP_NAME = "kahya";
export const bearer = (token) => `Bearer ${token}`;
export const json = (value) => JSON.stringify(value, null, 2) + "\n";
export const optional = (flag, value) => (value ? [flag, value] : []);

const SIGNED_OUT = /not (logged|signed|authenticated)|no (providers|credentials)|log ?in to|sign in/i;
export const authFromExitCode = ({ code, out, err }) => {
  const text = (out + err).trim();
  return { ok: code === 0 && !SIGNED_OUT.test(text), detail: text.slice(0, 300) };
};
