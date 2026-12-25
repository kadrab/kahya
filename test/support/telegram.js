// A Kahya that follows a Telegram chat, for tests: no network, the coordinator is played by the test.
import { TelegramError } from "../../src/runtime/telegram-api.js";
import { coordinatorTools } from "../../src/tools/index.js";
import { REPORT, createKahya } from "./kahya.js";

export const TOKEN = `42:${"a".repeat(30)}`;
export const CHAT = -100;

/** Telegram for tests: what is pushed arrives at the open request, as with long polling. */
export class FakeTelegram {
  sent = [];
  offsets = [];
  #updates = [];
  #wake = () => {};

  async getMe() {
    return { id: 42, username: "kahya_bot" };
  }
  async getChat(token, chat) {
    if (chat === "@missing") throw new TelegramError("Bad Request: chat not found", 400);
    return { id: CHAT, title: "Release room", type: "supergroup" };
  }
  async getUpdates(token, { offset, seconds }, signal) {
    this.offsets.push(offset);
    const fresh = () => this.#updates.filter((update) => !offset || update.update_id >= offset);
    if (fresh().length || !seconds) return fresh();
    return new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")));
      this.#wake = () => resolve(fresh());
    });
  }
  async sendMessage(token, message) {
    this.sent.push({ token, ...message });
    return { message_id: 9000 + this.sent.length };
  }
  push(update) {
    this.#updates.push(update);
    this.#wake();
  }
}

let nextId = 1;
export const now = () => Math.floor(Date.now() / 1000);
export const people = { ayse: { id: 7, first_name: "Ayşe" }, tests: { id: 8, first_name: "Test bot", is_bot: true } };
export const written = (from, text) => {
  const id = nextId++;
  return { update_id: id, message: { message_id: id, date: now(), chat: { id: CHAT }, from, text } };
};

/**
 * A Kahya that follows one chat for Workspace 1. `coordinate` plays the coordinator: it gets the
 * prompt of a turn and the tools that turn may use.
 */
export async function followedChat(t, { settings = {}, coordinate = async () => "noted" } = {}) {
  const telegramApi = new FakeTelegram();
  const prompts = [];
  const kahya = await createKahya({
    telegramApi,
    script: async ({ command, prompt }) => {
      if (command !== "coordinate") return `Done.\n${REPORT}`;
      prompts.push(prompt);
      const turn = kahya.coordinator.currentTurn;
      const tools = Object.fromEntries(coordinatorTools(kahya, turn).map((tool) => [tool.name, tool.run]));
      return coordinate({ prompt, tools, turn });
    },
  });
  t.after(() => kahya.stop());
  kahya.registry.addAccount({ workspace_id: "coordinator", engine: "fake", name: "Main" });
  const { id } = await kahya.telegramChannels.add({
    token: TOKEN,
    chat: String(CHAT),
    workspace_id: "workspace-1",
    ...settings,
  });
  const idle = () => !kahya.coordinator.currentTurn && !kahya.tasks.open().length;
  const timeline = () => kahya.telegram.timeline(id);
  const refusal = async (action) => {
    try {
      await action();
    } catch (error) {
      return error.message;
    }
    return "";
  };
  return { kahya, telegramApi, id, prompts, idle, timeline, refusal };
}
