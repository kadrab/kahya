import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { main } from "../src/cli/main.js";
import { createGuestApp } from "../src/http/guest-app.js";
import { guestTools } from "../src/tools/index.js";
import { REPORT, createKahya, eventually, finished } from "./support/kahya.js";

const toolsOf = (kahya, secret) =>
  Object.fromEntries(guestTools(kahya, kahya.guests.authenticate(secret)).map((tool) => [tool.name, tool.run]));

test("an agent of someone else reaches a board only after the owner allowed it, and only that board", async () => {
  const kahya = await createKahya();
  const { guests, board, inbox } = kahya;
  const theirs = board.add({ workspace: "workspace-2", title: "Not for guests" });
  const ours = board.add({ workspace: "workspace-1", title: "Cart total is wrong" });
  board.ask(ours.id, { question: "Ship it?" });

  const asked = guests.request({ name: '  Deniz,  <b>Claude Code</b> "x" ' });
  assert.match(asked.code, /^[A-Z2-9]{4}$/);
  assert.deepEqual(guests.status(asked.secret), { status: "pending" });
  assert.equal(guests.authenticate(asked.secret), null);
  assert.deepEqual(
    inbox.list().requests.map((request) => [request.name, request.code]),
    [["Deniz, b Claude Code /b x", asked.code]],
  );
  assert.throws(
    () => guests.grant(inbox.list().requests[0].id, { workspace_id: "workspace-1", access: "all" }),
    /Choose/,
  );
  guests.grant(inbox.list().requests[0].id, { workspace_id: "workspace-1", access: "write" });
  assert.deepEqual(guests.status(asked.secret), { status: "granted", access: "write" });

  const tools = toolsOf(kahya, asked.secret);
  assert.deepEqual(Object.keys(tools).sort(), [
    "add_card",
    "ask_owner",
    "comment_on_card",
    "get_board",
    "get_card",
    "update_card",
  ]);
  assert.deepEqual(
    tools.get_board({}).cards.map((card) => card.title),
    ["Cart total is wrong"],
  );
  const added = tools.add_card({ title: "Search is slow", workspace: "workspace-2" });
  assert.equal(added.workspace, "workspace-1", "a workspace it names is not listened to");
  tools.comment_on_card({ card: added.id, text: "Seen on mobile." });
  const card = board.get(added.id);
  assert.deepEqual([card.source, card.notes[0].author], ["guest", "guest:Deniz, b Claude Code /b x"]);
  assert.throws(() => tools.get_card({ card: theirs.id }), /Card not found/);
  assert.throws(() => tools.comment_on_card({ card: theirs.id, text: "x" }), /Card not found/);
  assert.throws(() => tools.update_card({ card: ours.id, stage: "ready" }), /waits for the owner's decision/);
  assert.throws(() => tools.update_card({ card: added.id, stage: "done" }), /moves on by itself/);
  const guest = guests.authenticate(asked.secret);
  assert.throws(() => board.decide(ours.id, { text: "yes" }, guest), /Only the owner/);
  assert.throws(
    () => kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "x" }, guest),
    /cannot start work/,
  );
  assert.equal(kahya.audit.chats(guest, 10).length, 0);

  const reader = guests.request({ name: "Analysis bot" });
  guests.grant(guests.pending()[0].id, { workspace_id: "workspace-1", access: "read" });
  const reading = toolsOf(kahya, reader.secret);
  assert.equal(reading.get_board({}).cards.length, 2);
  assert.throws(() => reading.add_card({ title: "x" }), /to read this board, not to write/);

  guests.revoke(guests.granted().find((item) => item.name === "Analysis bot").id);
  assert.equal(guests.authenticate(reader.secret), null);
  const refused = guests.request({ name: "Someone" });
  guests.refuse(guests.pending()[0].id);
  assert.deepEqual([guests.status(refused.secret), guests.authenticate(refused.secret)], [{ status: "refused" }, null]);
  for (let i = 0; i < 8; i++) guests.request({ name: `Flood ${i}` });
  assert.throws(() => guests.request({ name: "One more" }), /Too many requests/);
  assert.throws(() => guests.request({ name: " " }), /Say who is asking/);
});

test("the guest address serves asking and the board, and nothing else", async (t) => {
  const kahya = await createKahya();
  const app = createGuestApp(kahya);
  t.after(() => app.close());
  kahya.board.add({ workspace: "workspace-1", title: "Cart total is wrong" });
  const call = async (method, url, { secret, body } = {}) => {
    const headers = secret ? { authorization: `Bearer ${secret}` } : {};
    const answer = await app.inject({ method, url, headers, payload: body });
    return [answer.statusCode, answer.headers["content-type"]?.includes("json") ? answer.json() : answer.body];
  };
  const [, asked] = await call("POST", "/join", { body: { name: "Deniz, Claude Code" } });
  assert.deepEqual(await call("GET", "/join", { secret: asked.secret }), [200, { status: "pending" }]);
  assert.equal((await call("GET", "/join", { secret: "wrong" }))[0], 404);
  const script = { code: "async () => (await kahya.getBoard()).cards.map((card) => card.title)" };
  assert.equal((await call("POST", "/script", { secret: asked.secret, body: script }))[0], 401);
  for (const url of ["/api/state", "/api/tasks", "/", "/mcp"])
    assert.equal((await call("GET", url, { secret: asked.secret }))[0], 404);

  kahya.guests.grant(kahya.guests.pending()[0].id, { workspace_id: "workspace-1", access: "read" });
  const [status, api] = await call("GET", "/script/api", { secret: asked.secret });
  assert.equal(status, 200);
  assert.match(api, /getBoard\(\): Promise</);
  assert.doesNotMatch(api, /dispatch|listWorkspaces|askOwnerToDo/);
  const [, ran] = await call("POST", "/script", { secret: asked.secret, body: script });
  assert.deepEqual([ran.ok, ran.result], [true, ["Cart total is wrong"]]);
  const write = { code: 'async () => kahya.addCard({ title: "x" })' };
  const [, denied] = await call("POST", "/script", { secret: asked.secret, body: write });
  assert.match(denied.error, /not to write/);
});

test("the copy of a task can be read, and nothing outside of it", async () => {
  const kahya = await createKahya({
    script: async ({ folder }) => {
      fs.mkdirSync(path.join(folder, "src"));
      fs.writeFileSync(path.join(folder, "src", "pay.js"), "export const pay = 1;\n");
      fs.writeFileSync(path.join(folder, "blob.bin"), Buffer.from([1, 0, 2]));
      fs.symlinkSync("/etc/hosts", path.join(folder, "leak"));
      fs.symlinkSync("/etc", path.join(folder, "out"));
      return `Done.\n${REPORT}`;
    },
  });
  const { taskService } = kahya;
  const { id } = taskService.dispatch({ workspace: "workspace-1", prompt: "fix it" });
  await finished(kahya, id);
  assert.deepEqual(
    taskService.files(id).map((entry) => [entry.name, entry.kind]),
    [
      ["src", "folder"],
      [".gitignore", "file"],
      ["a.txt", "file"],
      ["blob.bin", "file"],
      ["leak", "link"],
      ["out", "link"],
    ],
  );
  assert.deepEqual(taskService.files(id, "src"), [{ name: "pay.js", path: "src/pay.js", kind: "file" }]);
  assert.deepEqual(taskService.file(id, "src/pay.js"), {
    ...{ path: "src/pay.js", size: 22, binary: false, truncated: false },
    text: "export const pay = 1;\n",
  });
  assert.equal(taskService.file(id, "blob.bin").binary, true);
  for (const outside of ["leak", "out", "out/hosts", "../../..", "/etc/hosts"])
    assert.throws(() => taskService.file(id, outside), /leads out of the copy|Not found|not a file/, outside);
  assert.throws(() => taskService.files(id, "out"), /leads out of the copy/);
  assert.throws(() => taskService.files(id, ".."), /leads out of the copy/);
  assert.deepEqual(taskService.shellOf(id), { accountId: "workspace-1-agent", cwd: `/work/task-${id}` });
});

test("the command line asks for a board, waits for the owner and then works with it", async (t) => {
  const kahya = await createKahya();
  const app = createGuestApp(kahya);
  await app.listen({ port: 0, host: "127.0.0.1" });
  t.after(() => app.close());
  kahya.board.add({ workspace: "workspace-1", title: "Cart total is wrong" });
  const address = `127.0.0.1:${app.server.address().port}`;
  const env = { KAHYA_HOME: path.join(kahya.home, "guest-home"), KAHYA_ASK_EVERY_MS: "20" };
  const lines = [];
  const joining = main(["board", "join", address, "--name", "Deniz, Claude Code"], {
    env,
    out: (line) => lines.push(line),
  });
  // The request is stored before its answer reaches the command line, so wait for the printed line too.
  const request = await eventually(() => lines.length > 0 && kahya.guests.pending()[0]);
  assert.match(lines[0], new RegExp(`Code: ${request.code}\\.`));
  kahya.guests.grant(request.id, { workspace_id: "workspace-1", access: "read" });
  assert.equal(await joining, 0);
  const [, file] = /KAHYA_CONNECTION=(\S+) kahya api/.exec(lines[1]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  const printed = [];
  const connected = { ...env, KAHYA_CONNECTION: file };
  assert.equal(await main(["api"], { env: connected, out: (text) => printed.push(text) }), 0);
  assert.match(printed[0], /getBoard\(\)/);
  const script = path.join(kahya.home, "board.js");
  fs.writeFileSync(script, "async () => (await kahya.getBoard()).cards.map((card) => card.title)");
  assert.equal(await main(["run", script], { env: connected, out: (text) => printed.push(text) }), 0);
  assert.deepEqual(JSON.parse(printed[1]).result, ["Cart total is wrong"]);

  kahya.guests.revoke(request.id);
  assert.equal(await main(["api"], { env: connected, out: () => {} }), 1);
  assert.equal(await main(["board", "join"], { env, out: () => {} }), 1);
});
