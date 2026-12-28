import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { StartError, ensureServer, restartLimit, watchServer } from "../desktop/server-process.js";
import { createApp } from "../src/http/app.js";
import { createKahya } from "./support/kahya.js";

// Stands in for the Kahya server: it answers on a port like Kahya does without a token, or stops
// with an error, as FAKE_MODE says. Written to a folder of its own, so the test runner does not run it.
const FAKE = `import http from "node:http";
if (process.env.FAKE_MODE === "fail") {
  console.error("Error: the database is locked");
  process.exit(3);
}
console.log("Kahya is ready");
http
  .createServer((request, response) => response.writeHead(401, { "X-Kahya-Version": "9.9.9" }).end())
  .listen(Number(process.env.FAKE_PORT), "127.0.0.1");
`;

/** A port nothing listens on: taken from the system and given back. */
const freePort = () =>
  new Promise((resolve) => {
    const server = http.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

async function scene(t, mode = "") {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kahya-desktop-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const logFile = path.join(dir, "server.log");
  const script = path.join(dir, "server.mjs");
  fs.writeFileSync(script, FAKE);
  const env = { ...process.env, FAKE_PORT: String(port), FAKE_MODE: mode };
  return { port, logFile, options: { port, command: process.execPath, args: [script], env, logFile } };
}

test("the app starts a server, waits until it answers and keeps its output", async (t) => {
  const { options, logFile } = await scene(t);
  const echoed = [];
  const { server, version } = await ensureServer({ ...options, echo: (chunk) => echoed.push(String(chunk)) });
  t.after(() => server.kill());
  assert.equal(version, "9.9.9");
  assert.equal(server.exitCode, null);
  assert.match(fs.readFileSync(logFile, "utf8"), /Kahya is ready/);
  assert.match(echoed.join(""), /Kahya is ready/);
});

test("a Kahya that already runs is used as it is, and its version is told", async (t) => {
  const { options, port } = await scene(t);
  const headers = { "X-Kahya-Version": "0.2.0" };
  const other = http.createServer((request, response) => response.writeHead(401, headers).end());
  await new Promise((resolve) => other.listen(port, "127.0.0.1", resolve));
  t.after(() => other.close());
  assert.deepEqual(await ensureServer(options), { server: null, version: "0.2.0" });
  // An older Kahya, or another program on the port, names no version.
  delete headers["X-Kahya-Version"];
  assert.deepEqual(await ensureServer(options), { server: null, version: "" });
});

test("a server that stops while starting fails with what it printed", async (t) => {
  const { options } = await scene(t, "fail");
  await assert.rejects(ensureServer(options), (error) => {
    assert.ok(error instanceof StartError);
    assert.match(error.message, /did not start\. It stopped with code 3\./);
    assert.match(error.detail, /the database is locked/);
    return true;
  });
});

test("a server that cannot be run, or never answers, fails instead of waiting forever", async (t) => {
  const { options } = await scene(t);
  await assert.rejects(ensureServer({ ...options, command: "/no/such/node" }), /could not be started/);
  // The fake listens on FAKE_PORT; the app waits on another port, so it never gets an answer.
  const silent = { ...options, port: await freePort(), timeoutMs: 700 };
  await assert.rejects(ensureServer(silent), /did not answer in time/);
});

test("every answer of Kahya names its version, also a refused one", async (t) => {
  const kahya = await createKahya();
  const app = await createApp(kahya);
  t.after(() => app.close());
  const refused = await app.inject({ method: "GET", url: "/", headers: { host: `127.0.0.1:${kahya.config.port}` } });
  assert.equal(refused.statusCode, 401);
  assert.equal(refused.headers["x-kahya-version"], kahya.config.version);
  assert.match(kahya.config.version, /^\d+\.\d+\.\d+/);
});

test("the app notices a server that stops, but not one that answers late once", async (t) => {
  const { options, port } = await scene(t);
  const { server } = await ensureServer(options);
  t.after(() => server.kill());
  let gone = 0;
  const end = watchServer({ port, everyMs: 20, misses: 2, onGone: () => gone++ });
  t.after(end);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(gone, 0);
  server.kill();
  for (let i = 0; i < 100 && !gone; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(gone, 1, "it is told once");
});

test("something that keeps failing is not started again forever", () => {
  let time = 0;
  const may = restartLimit({ limit: 2, withinMs: 100, now: () => time });
  assert.deepEqual([may(), may(), may()], [true, true, false]);
  time = 101;
  assert.equal(may(), true);
});

test("a second start on the same computer points to the Kahya that runs", async (t) => {
  const port = await freePort();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kahya-second-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const first = http.createServer((request, response) => response.writeHead(401, { "X-Kahya-Version": "9.9.9" }).end());
  await new Promise((resolve) => first.listen(port, "127.0.0.1", resolve));
  t.after(() => first.close());
  const main = fileURLToPath(new URL("../src/main.js", import.meta.url));
  const env = { ...process.env, KAHYA_HOME: home, KAHYA_PORT: String(port), KAHYA_PREFIX: "kahya-second" };
  const second = spawn(process.execPath, [main], { env });
  let said = "";
  second.stdout.on("data", (chunk) => (said += chunk));
  const code = await new Promise((resolve) => second.once("exit", resolve));
  assert.equal(code, 0);
  assert.match(said, new RegExp(`Kahya 9\\.9\\.9 is already running: http://127\\.0\\.0\\.1:${port}/\\?token=`));
});
