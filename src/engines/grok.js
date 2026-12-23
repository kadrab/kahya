import { MCP_NAME, authFromExitCode, bearer, optional } from "./engine.js";
import { parseLenientStream } from "./events.js";

/** @type {import("./engine.js").Engine} */
export const grok = {
  id: "grok",
  name: "Grok Build",
  experimental: true,
  login: ["grok", "login", "--device-auth"],
  tui: ["grok"],
  skillsDir: ".grok/skills",
  hosts: ["x.ai", "*.x.ai", "grok.com", "*.grok.com"],
  run: ({ prompt, model, session }) => [
    ...["grok", "-p", prompt, "--output-format", "stream-json", "--always-approve"],
    ...optional("--model", model),
    ...optional("--resume", session),
  ],
  parse: parseLenientStream,
  modelList: {
    command: ["grok", "models"],
    parse: (out) => [...new Set(out.match(/\bgrok-[\w.-]+/g) || [])],
  },
  auth: { command: ["grok", "models"], parse: authFromExitCode },
  quota: {
    command: ["grok", "usage"],
    timeoutMs: 20_000,
    parse: ({ out, err }) => ({ rows: [], note: (out || err).trim().slice(0, 400) }),
  },
  client: {
    command: ["grok"],
    guard: "instructed",
    files: ({ url, token }, instructions) => [
      {
        path: ".grok/config.toml",
        content: [
          `[mcp_servers.${MCP_NAME}]`,
          `url = ${JSON.stringify(url)}`,
          "enabled = true",
          "",
          `[mcp_servers.${MCP_NAME}.headers]`,
          `Authorization = ${JSON.stringify(bearer(token))}`,
          "",
        ].join("\n"),
      },
      { path: "AGENTS.md", content: instructions },
    ],
  },
};
