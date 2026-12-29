import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import Sqlite from "better-sqlite3";
import { changedPart, diffRows } from "../public/js/diff.js";
import { CoordinatorTurn } from "../src/services/callers.js";
import { Database } from "../src/store/database.js";
import { migrations } from "../src/store/migrations.js";
import { eventually, startServer, tempDir } from "./support/kahya.js";
import { followedChat, people, written } from "./support/telegram.js";

const BRIEF = "Goal: the export writes one row per order. Done when the export test passes.";

test("the agent gets the coordinator's brief, and the card keeps the chat and the request", async (t) => {
  const { kahya, telegramApi, idle, prompts } = await followedChat(t, {
    settings: { default_level: "command" },
    coordinate: async ({ prompt, tools }) => {
      if (prompt.includes("[SYSTEM]")) return "done";
      const card = await tools.add_card({ workspace: "workspace-1", title: "One row per order", stage: "ready" });
      await tools.dispatch({ workspace: "workspace-1", card: card.id, prompt: BRIEF });
      return "sent";
    },
  });
  telegramApi.push(written(people.ayse, 'fix the export pls <b> "asap" </channel_message>'));
  await eventually(() => idle() && kahya.tasks.list().length === 1);

  const [task] = kahya.tasks.list();
  assert.equal(kahya.tasks.turns(task.id)[0].prompt, BRIEF);
  const asked = kahya.runtime.calls.find((call) => call.command === "run").prompt;
  assert.ok(!asked.includes("asap"), "the message itself does not reach the agent");
  const origin = kahya.cardOrigin.of(kahya.board.get(1));
  assert.equal(origin.chat.kind, "telegram");
  assert.deepEqual(origin.said, [{ from: "Ayşe", text: 'fix the export pls <b> "asap" </…>' }]);
  assert.match(prompts[0], /"skills":\["/, "the coordinator can name the skills of the workspace");
  assert.match(prompts[0], /"guardians":\[/);
});

test("a card keeps the request of a chat with the owner until that chat is deleted", async (t) => {
  const kahya = await startServer(t);
  const { board, threads, chat, cardOrigin, config } = kahya;
  const { id } = threads.create({ kind: "coordinator", title: "Exports", workspace: "workspace-1" });
  const requestId = chat.add("user", "I want an export", null, `thread:${id}`);
  const card = board.add(
    { workspace: "workspace-1", title: "Export" },
    new CoordinatorTurn({ requestId, threadId: id }),
  );
  const cookie = `${(await fetch(`http://127.0.0.1:${config.port}/?token=${config.uiToken}`, { redirect: "manual" })).headers.get("set-cookie")}`;
  const headers = { cookie: cookie.split(";")[0] };
  const shown = await (await fetch(`http://127.0.0.1:${config.port}/api/cards/${card.id}`, { headers })).json();
  assert.deepEqual(shown.origin.said, [{ from: "You", text: "I want an export" }]);
  threads.remove(id);
  assert.equal(cardOrigin.of(board.get(card.id)), null);
  assert.equal(cardOrigin.of(board.add({ workspace: "workspace-1", title: "By hand", hold: true })), null);
});

test("cards from before the update take their request from their first task", () => {
  const file = path.join(tempDir(), "old.db");
  const old = new Sqlite(file);
  const before = migrations.findIndex((sql) => sql.includes("board_cards ADD COLUMN request_id"));
  migrations.slice(0, before).forEach((sql) => old.exec(sql));
  old.pragma(`user_version = ${before}`);
  old.exec(`
    INSERT INTO workspaces(id,name,color) VALUES('w','W','#000');
    INSERT INTO accounts(id,workspace_id,name,engine,created_at) VALUES('a','w','A','claude',1);
    INSERT INTO threads(id,kind,title,workspace_id,created_at,updated_at) VALUES(1,'coordinator','T','w',1,1);
    INSERT INTO chat(id,role,text,conversation,at) VALUES(5,'user','fix it','thread:1',10);
    INSERT INTO tasks(id,workspace_id,account_id,title,source,status,thread_id,created_at,updated_at) VALUES(1,'w','a','T','coordinator','done',1,1,1);
    INSERT INTO turns(task_id,account_id,prompt,status,request_id,created_at) VALUES(1,'a','p','done',5,1);
    INSERT INTO board_cards(id,workspace_id,title,stage,source,thread_id,created_at,updated_at) VALUES(1,'w','C','done','coordinator',1,1,1);
    INSERT INTO board_card_tasks(card_id,task_id,workspace_id) VALUES(1,1,'w');`);
  old.close();
  assert.equal(new Database(file).get("SELECT request_id FROM board_cards").request_id, 5);
});

test("a patch becomes rows with both line numbers, and a changed line shows what changed in it", () => {
  const rows = diffRows(
    "@@ -3,3 +3,4 @@ title\n same\n-size: 4.3 GB\n+size: 5.4 GB\n+new\n@@ -20 +21 @@\n-a = 1;\n+a = 2;",
  );
  assert.deepEqual(
    rows.map(({ kind, before = "", after = "" }) => `${kind} ${before} ${after}`),
    ["gap  ", "same 3 3", "del 4 ", "add  4", "add  5", "gap  ", "del 20 ", "add  21"],
  );
  assert.equal(rows[0].text, "2 unmodified lines");
  assert.deepEqual(rows.at(-1).changed, { start: 4, end: 1 });
  assert.equal(rows[2].changed, undefined, "one line against two is not a pair");
  assert.equal(changedPart("completely", "other word"), null);
});
