import { opencode } from "./opencode.js";

/**
 * DeepSeek has no CLI of its own with a subscription login; it runs through OpenCode.
 * @type {import("./engine.js").Engine}
 */
export const deepseek = {
  ...opencode,
  id: "deepseek",
  name: "DeepSeek",
  login: ["opencode", "auth", "login", "--provider", "deepseek"],
  modelList: {
    command: opencode.modelList.command,
    parse: (out) => opencode.modelList.parse(out).filter((model) => /deepseek/i.test(model)),
  },
  hosts: [...opencode.hosts, "api.deepseek.com"],
  supportsLocalModel: false,
  requiresModel: true, // Without a model, OpenCode may fall back to another provider.
  coordinator: undefined,
  client: undefined,
  note: "Runs through OpenCode. A DeepSeek account needs an API key; the free models in the list do not, but check their data terms before sending private code.",
};
