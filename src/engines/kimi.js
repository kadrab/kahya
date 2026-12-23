import { MCP_NAME, authFromExitCode, bearer, json, optional } from "./engine.js";
import { parseLenientStream } from "./events.js";

const rule = (decision, pattern) => `[[permission.rules]]\ndecision = "${decision}"\npattern = "${pattern}"\n`;

/** @type {import("./engine.js").Engine} */
export const kimi = {
  id: "kimi",
  name: "Kimi Code",
  experimental: true,
  login: ["kimi", "login"],
  tui: ["kimi"],
  skillsDir: ".agents/skills",
  hosts: ["*.kimi.com", "*.kimi.ai", "api.moonshot.ai", "api.moonshot.cn"],
  run: ({ prompt, model, session }) => [
    ...["kimi", "-p", prompt, "--output-format", "stream-json"],
    ...optional("--model", model),
    ...optional("--session", session),
  ],
  parse: parseLenientStream,
  auth: { command: ["kimi", "provider", "list"], parse: authFromExitCode },
  client: {
    command: ["kimi"],
    guard: "blocked",
    files: ({ url, token }, instructions) => [
      {
        path: ".kimi-code/mcp.json",
        content: json({
          mcpServers: { [MCP_NAME]: { url, headers: { Authorization: bearer(token) }, toolTimeoutMs: 120_000 } },
        }),
      },
      {
        path: ".kimi-code/local.toml",
        content: [
          ...["Bash", "Write", "Edit"].map((tool) => rule("deny", tool)),
          rule("allow", `mcp__${MCP_NAME}__*`),
        ].join("\n"),
      },
      { path: "AGENTS.md", content: instructions },
    ],
  },
};
