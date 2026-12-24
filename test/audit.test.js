import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ClientCaller, userCaller } from "../src/services/callers.js";
import { createKahya, eventually, finished } from "./support/kahya.js";

const MARKER = "ONLY_IN_THE_CODE";
const reply = (title, text) => `${text}\n<REPORT>\nTitle: ${title}\nStatus: completed\nChanges: ${text}\n</REPORT>`;
const answers = {
  payment: reply(
    "Payment retry fix",
    `I repaired the payment retries.\n\`\`\`js\nconst x = "${MARKER}";\n\`\`\`\nThe checkout works again.`,
  ),
  theme: reply("Dark theme colours", "The dark theme now uses the new colours."),
};

/** Two finished tasks in different workspaces, as the user would have sent them. */
async function withHistory() {
  const kahya = await createKahya({
    script: async ({ prompt, folder }) => {
      if (!prompt.includes("payment")) return answers.theme;
      fs.writeFileSync(path.join(folder, "a.txt"), `${MARKER}\n`);
      return answers.payment;
    },
  });
  const send = async (workspace, prompt) => finished(kahya, kahya.taskService.dispatch({ workspace, prompt }).id);
  const payment = await send("workspace-1", "please fix the payment retries");
  const theme = await send("workspace-2", "update the dark theme");
  await kahya.audit.indexed();
  return { kahya, payment, theme };
}

test("requests and answers are kept as named chats, without the code", async () => {
  const { kahya, payment } = await withHistory();
  assert.equal(payment.title, "Payment retry fix", "the agent names the task");
  const chats = kahya.audit.chats(userCaller);
  assert.deepEqual(chats.map((chat) => chat.title).sort(), ["Dark theme colours", "Payment retry fix"]);
  const chat = kahya.audit.chat(chats.find((item) => item.task_id === payment.id).id, userCaller);
  assert.deepEqual(
    chat.messages.map(({ role, actor, kind }) => [role, actor, kind]),
    [
      ["user", "You", "request"],
      ["agent", "Agent", "reply"],
      ["agent", "Agent", "report"],
    ],
  );
  assert.equal(chat.messages[0].text, "please fix the payment retries");
  assert.match(chat.messages[1].text, /repaired the payment retries\.\n\[code omitted\]\nThe checkout works again/);
  const everything = JSON.stringify(chats.map((item) => kahya.audit.chat(item.id, userCaller)));
  assert.ok(!everything.includes(MARKER), "neither code in a reply or report nor a changed file is kept");
});

test("a search finds who did what and when, also with other word forms", async () => {
  const { kahya, payment } = await withHistory();
  const now = Date.now();
  const [hit, ...rest] = await kahya.audit.search("payments retried", userCaller);
  assert.deepEqual([hit.title, hit.task_id, hit.workspace], ["Payment retry fix", payment.id, "Workspace 1"]);
  assert.deepEqual(hit.actors.sort(), ["Agent", "You"]);
  assert.ok(hit.at <= now && hit.at > now - 60_000);
  assert.ok(!rest.some((other) => other.title === "Payment retry fix"), "one entry per chat");
  assert.equal((await kahya.audit.search("dark colours", userCaller))[0].title, "Dark theme colours");
  assert.deepEqual(await kahya.audit.search("kubernetes ingress", userCaller), []);
});

test("a connection reads only the chats of workspaces it may see, and none where reports are private", async () => {
  const { kahya } = await withHistory();
  const limited = new ClientCaller({ id: "c", workspace_id: "workspace-1" });
  const everywhere = new ClientCaller({ id: "c", workspace_id: null });
  const titles = (caller) => kahya.audit.chats(caller).map((chat) => chat.title);
  assert.deepEqual(titles(limited), ["Payment retry fix"]);
  assert.deepEqual(await kahya.audit.search("dark theme", limited), []);
  const themeChat = kahya.audit.chats(userCaller).find((chat) => chat.title === "Dark theme colours");
  assert.equal(kahya.audit.chat(themeChat.id, limited), null);
  assert.equal(titles(everywhere).length, 2);
  kahya.registry.updateWorkspace("workspace-2", { share_reports: false });
  assert.deepEqual(titles(everywhere), ["Payment retry fix"]);
  assert.deepEqual(await kahya.audit.search("dark theme", everywhere), []);
});

test("the chat with the built-in coordinator is kept too, one chat per conversation", async () => {
  const kahya = await createKahya({ script: async () => "Sent it to Workspace 1." });
  kahya.registry.addAccount({ workspace_id: "coordinator", engine: "fake", name: "Main" });
  const replies = () => kahya.chat.recent().filter((message) => message.role === "coordinator").length;
  const say = async (text) => {
    const before = replies();
    kahya.coordinator.ask(text);
    await eventually(() => !kahya.coordinator.currentTurn && replies() > before);
  };
  await say("Hello, please look at the invoices");
  kahya.coordinator.startNewConversation();
  await say("What about the release?");
  const chats = kahya.audit.chats(userCaller);
  assert.deepEqual(chats.map((chat) => [chat.kind, chat.title]).sort(), [
    ["coordinator", "Look at the invoices"],
    ["coordinator", "What about the release"],
  ]);
  const first = kahya.audit.chat(chats.at(-1).id, userCaller);
  assert.deepEqual(
    first.messages.map((message) => [message.role, message.text]),
    [
      ["user", "Hello, please look at the invoices"],
      ["coordinator", "Sent it to Workspace 1."],
    ],
  );
  assert.deepEqual(kahya.audit.chats(new ClientCaller({ id: "c", workspace_id: null })), []);
});
