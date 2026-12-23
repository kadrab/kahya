import { MCP_NAME, bearer, json, optional } from "./engine.js";
import { asText, brief, logLine, parseJson } from "./events.js";
import { stripAnsi } from "../text.js";

const COORDINATOR_AGENT = "coordinator";
const LOCAL_PROVIDER = "local";
const SCHEMA = "https://opencode.ai/config.json";

const handlers = {
  text: ({ part }) => (part?.text ? [{ kind: "text", text: part.text }] : []),
  tool_use: ({ part }) => [{ kind: "tool", text: `${part?.tool} ${brief(part?.state?.input)}` }],
  step_finish: ({ part }) => {
    const { input = 0, output = 0, cache = {} } = part?.tokens || {};
    return [{ kind: "usage", in: input + (cache.read || 0), out: output }];
  },
  error: ({ error }) => [{ kind: "error", text: asText(error?.data?.message || error?.message || error) }],
};

function parse(line) {
  const event = parseJson(line);
  if (!event) return logLine(line);
  const session = event.sessionID ? [{ kind: "session", text: event.sessionID }] : [];
  return [...session, ...(handlers[event.type]?.(event) || [])];
}

const run = ({ prompt, model, session }, agent) => [
  ...["opencode", "run", "--format", "json", "--auto", "--print-logs", "--log-level", "ERROR"],
  ...optional("--model", model),
  ...optional("--agent", agent),
  ...optional("--session", session),
  "--",
  prompt,
];

const remoteServer = ({ url, token }) => ({
  [MCP_NAME]: { type: "remote", url, enabled: true, oauth: false, headers: { Authorization: bearer(token) } },
});

function configure({ localModels, localUrl, coordinator }) {
  const config = { $schema: SCHEMA, autoupdate: false, share: "disabled" };
  if (localUrl)
    config.provider = {
      [LOCAL_PROVIDER]: {
        npm: "@ai-sdk/openai-compatible",
        name: "Local model",
        options: { baseURL: localUrl },
        models: Object.fromEntries(localModels.map((name) => [name, { name }])),
      },
    };
  if (coordinator) {
    config.mcp = remoteServer(coordinator);
    config.agent = {
      [COORDINATOR_AGENT]: {
        mode: "primary",
        prompt: coordinator.prompt,
        tools: { "*": false, [`${MCP_NAME}*`]: true },
      },
    };
  }
  return [{ path: ".config/opencode/opencode.json", content: json(config) }];
}

function parseAuth({ out, err }, account) {
  if (account.local_url) return { ok: true, detail: "Local model" };
  const text = stripAnsi(out + err)
    .replace(/[^\p{L}\p{N}\s./:_-]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return { ok: true, detail: text.slice(0, 200) };
}

const parseModels = (out) =>
  out
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[\w.-]+\/\S+$/.test(line));

/** @type {import("./engine.js").Engine} */
export const opencode = {
  id: "opencode",
  name: "OpenCode",
  login: ["opencode", "auth", "login"],
  tui: ["opencode"],
  skillsDir: ".config/opencode/skills",
  supportsLocalModel: true,
  hosts: ["opencode.ai", "*.opencode.ai", "models.dev"],
  run: (input) => run(input),
  parse,
  modelList: { command: ["opencode", "models"], parse: parseModels },
  auth: { command: ["opencode", "auth", "list"], parse: parseAuth },
  configure,
  coordinator: { run: (input) => run(input, COORDINATOR_AGENT) },
  client: {
    command: ["opencode"],
    guard: "blocked",
    files: (endpoint, instructions) => [
      {
        path: "opencode.json",
        content: json({
          $schema: SCHEMA,
          mcp: remoteServer(endpoint),
          permission: { "*": "deny", [`${MCP_NAME}_*`]: "allow" },
        }),
      },
      { path: "AGENTS.md", content: instructions },
    ],
  },
};
