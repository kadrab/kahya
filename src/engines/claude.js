import { MCP_NAME, bearer, json, optional } from "./engine.js";
import { jsonLines, parseClaudeStream, parseJson } from "./events.js";

const COORDINATOR_CONFIG = ".kahya-mcp.json";
const LOCAL_TOOLS = ["Bash", "Read", "Edit", "Write", "NotebookEdit", "Glob", "Grep"];

const mcpConfig = ({ url, token }) =>
  json({ mcpServers: { [MCP_NAME]: { type: "http", url, headers: { Authorization: bearer(token) } } } });

const run = ({ prompt, model, session, reportSchema }) => [
  ...["claude", "-p", prompt, "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions"],
  ...optional("--model", model),
  ...optional("--resume", session),
  ...optional("--json-schema", reportSchema && JSON.stringify(reportSchema)),
];

function parseAuth({ out }) {
  const status = parseJson(out) || {};
  if (!status.loggedIn) return { ok: false, detail: "Not signed in" };
  const detail = [status.email, status.orgName, status.subscriptionType].filter(Boolean).join(", ");
  return { ok: true, detail: detail || "Signed in" };
}

function parseQuota({ out }) {
  const reports = jsonLines(out).map((event) => event.usage_report || event.message?.usage_report);
  const limits = reports.findLast((report) => report?.rate_limits?.limits)?.rate_limits.limits || [];
  return {
    rows: limits.map((limit) => ({
      label: [limit.group, limit.scope?.model?.display_name].filter(Boolean).join(", ") || limit.kind,
      percent: limit.percent,
      resets: limit.resets_at ? Date.parse(limit.resets_at) : null,
    })),
  };
}

/** @type {import("./engine.js").Engine} */
export const claude = {
  id: "claude",
  name: "Claude Code",
  login: ["claude", "auth", "login"],
  tui: ["claude"],
  skillsDir: ".claude/skills",
  models: ["fable", "opus", "sonnet", "haiku"],
  hosts: ["api.anthropic.com", "claude.ai", "claude.com", "platform.claude.com"],
  // Without this every run first waits more than a second for telemetry that the workspace's network refuses.
  environment: ["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1"],
  run,
  parse: parseClaudeStream,
  auth: { command: ["claude", "auth", "status"], parse: parseAuth },
  quota: {
    command: ["claude", "-p", "/usage", "--output-format", "stream-json", "--verbose"],
    timeoutMs: 45_000,
    parse: parseQuota,
  },
  configure: ({ coordinator }) => (coordinator ? [{ path: COORDINATOR_CONFIG, content: mcpConfig(coordinator) }] : []),
  coordinator: {
    run: (input, prompt) => [
      ...run(input),
      ...["--tools", "", "--strict-mcp-config", "--mcp-config", `/home/node/${COORDINATOR_CONFIG}`],
      ...["--allowedTools", `mcp__${MCP_NAME}`, "--append-system-prompt", prompt],
    ],
  },
  client: {
    command: ["claude"],
    guard: "blocked",
    files: (endpoint, instructions) => [
      { path: ".mcp.json", content: mcpConfig(endpoint) },
      {
        path: ".claude/settings.json",
        content: json({
          enabledMcpjsonServers: [MCP_NAME],
          permissions: { allow: [`mcp__${MCP_NAME}`], deny: LOCAL_TOOLS },
        }),
      },
      { path: "CLAUDE.md", content: instructions },
    ],
  },
};
