import { MCP_NAME, authFromExitCode, bearer, optional } from "./engine.js";
import { asText, brief, jsonLines, logLine, parseJson } from "./events.js";

const HOUR = 60;
const DAY = 24 * HOUR;

const handlers = {
  "thread.started": (event) => [{ kind: "session", text: event.thread_id }],
  "item.completed": (event) => parseItem(event.item || {}),
  "turn.completed": ({ usage = {} }) => [
    { kind: "usage", in: usage.input_tokens || 0, out: usage.output_tokens || 0 },
    { kind: "completed" },
  ],
  "turn.failed": parseFailure,
  error: parseFailure,
};

function parse(line) {
  const event = parseJson(line);
  if (!event) return logLine(line);
  return handlers[event.type]?.(event) || [];
}

function parseFailure(event) {
  return [{ kind: "error", text: asText(event.error?.message || event.message) }];
}

function parseItem(item) {
  if (item.type === "agent_message") return [{ kind: "text", text: item.text || "" }];
  if (item.type === "error") return [{ kind: "log", text: asText(item.message) }];
  if (item.type === "reasoning") return [];
  return [{ kind: "tool", text: `${item.type} ${brief(item.command || item.changes || item.query || item.tool)}` }];
}

const windowLabel = (minutes = 0) =>
  minutes >= DAY ? `${Math.round(minutes / DAY)} days` : `${Math.round(minutes / HOUR)} hours`;

function parseQuota({ out }) {
  const reply = jsonLines(out).find((message) => message.id === 2);
  const { primary, secondary } = reply?.result?.rateLimits || {};
  const rows = [primary, secondary].filter(Boolean).map((window) => ({
    label: windowLabel(window.windowDurationMins),
    percent: window.usedPercent,
    resets: window.resetsAt ? window.resetsAt * 1000 : null,
  }));
  return { rows, note: reply?.error?.message };
}

const quotaRequest = [
  { id: 1, method: "initialize", params: { clientInfo: { name: MCP_NAME, version: "0.2.0" } } },
  { method: "initialized" },
  { id: 2, method: "account/rateLimits/read" },
]
  .map((message) => JSON.stringify(message))
  .join("\n");

/** @type {import("./engine.js").Engine} */
export const codex = {
  id: "codex",
  name: "Codex",
  login: ["codex", "login", "--device-auth"],
  tui: ["codex"],
  skillsDir: ".agents/skills",
  models: [],
  hosts: ["chatgpt.com", "auth.openai.com", "api.openai.com"],
  // No `reportSchema`: --output-schema shapes the whole reply, so the answer itself would be lost.
  run: ({ prompt, model, session }) => [
    ...["codex", "exec", "--json", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox"],
    ...optional("--model", model),
    ...(session ? ["resume", session] : []),
    prompt,
  ],
  parse,
  auth: { command: ["codex", "login", "status"], parse: authFromExitCode },
  quota: {
    // stdin has to stay open until app-server has written its reply.
    command: ["bash", "-c", '(printf "%s\\n" "$1"; sleep 8) | codex app-server', "_", quotaRequest],
    timeoutMs: 20_000,
    parse: parseQuota,
  },
  client: {
    command: ["codex"],
    guard: "readonly",
    files: ({ url, token }, instructions) => [
      {
        path: ".codex/config.toml",
        content: [
          'sandbox_mode = "read-only"',
          "",
          `[mcp_servers.${MCP_NAME}]`,
          `url = ${JSON.stringify(url)}`,
          `http_headers = { Authorization = ${JSON.stringify(bearer(token))} }`,
          "tool_timeout_sec = 120",
          "",
        ].join("\n"),
      },
      { path: "AGENTS.md", content: instructions },
    ],
  },
};
