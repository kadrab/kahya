// A Kahya for tests: no Docker, everything in a temporary folder.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../src/config.js";
import { builtinEngines } from "../../src/engines/index.js";
import { createApp } from "../../src/http/app.js";
import { parseClaudeStream } from "../../src/engines/events.js";
import { createServices } from "../../src/services/index.js";

export const REPORT = "<REPORT>\nStatus: completed\nChanges: fixed\n</REPORT>";

export const tempDir = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kahya-test-")));
export const sh = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString();

export function createRepo(parent = tempDir(), name = "project") {
  const folder = path.join(parent, name);
  fs.mkdirSync(folder);
  sh(folder, "init", "-q");
  sh(folder, "config", "user.name", "Company");
  sh(folder, "config", "user.email", "dev@example.com");
  fs.writeFileSync(path.join(folder, "a.txt"), "one\n");
  fs.writeFileSync(path.join(folder, ".gitignore"), "secret\n");
  sh(folder, "add", "-A");
  sh(folder, "commit", "-qm", "first");
  return folder;
}

/** A test CLI that answers in Claude format; it can also be the coordinator. */
export const fakeEngine = {
  id: "fake",
  name: "Fake CLI",
  login: ["fake", "login"],
  tui: ["fake"],
  skillsDir: ".fake/skills",
  run: ({ prompt, session }) => ["fake", "run", prompt, session || ""],
  parse: parseClaudeStream,
  coordinator: { run: ({ prompt }) => ["fake", "coordinate", prompt] },
};

/** Same methods as `DockerRuntime`. `script` plays the CLI (text or `{ error }`) and `shell` the commands of a project. */
class FakeRuntime {
  calls = [];
  killed = [];
  removed = [];
  closedNetworks = [];

  constructor(config, script, shell) {
    this.config = config;
    this.script = script;
    this.shell = shell;
  }

  policies = {};
  blocked = [];

  setNetworkPolicy(workspaceId, policy) {
    this.policies[workspaceId] = policy;
  }
  async blockedHosts() {
    return this.blocked;
  }
  async ensure() {}
  async writeHomeFile() {}
  async stop() {}
  async remove(account) {
    this.removed.push(account.id);
    fs.rmSync(this.config.accountWorkDir(account), { recursive: true, force: true });
  }
  image = "present";
  imageFails = false;
  async imageState() {
    return this.image;
  }
  async buildImage(onLine) {
    onLine("Step 1/2 : FROM node");
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (this.imageFails) throw new Error("no space left");
    this.image = "present";
  }
  async closeNetwork(workspaceId) {
    this.closedNetworks.push(workspaceId);
  }
  async reap() {}
  async state() {
    return "running";
  }
  async kill(account, pidKey) {
    this.killed.push(pidKey);
  }
  async run(account, argv, { cwd = "/work", pidKey, onLine, onErrorLine } = {}) {
    if (argv[0] === "bash" && pidKey) {
      const result = await this.shell({
        command: argv[2],
        folder: cwd.replace("/work", this.config.accountWorkDir(account)),
      });
      onLine?.(result.out);
      return result;
    }
    if (argv[0] !== "fake") return { code: 0, out: "", err: "" };
    const [, command, prompt, session] = argv;
    const folder = cwd.replace("/work", this.config.accountWorkDir(account));
    this.calls.push({ account: account.id, command, prompt, session });
    const text = await this.script({ account, command, prompt, folder });
    if (text.error) {
      onErrorLine(text.error);
      return { code: 1, out: "", err: "" };
    }
    const events = [
      { type: "system", session_id: `session-${account.id}` },
      { type: "result", result: text, usage: { input_tokens: 10, output_tokens: 2 } },
    ];
    events.forEach((event) => onLine(JSON.stringify(event)));
    return { code: 0, out: "", err: "" };
  }
}

const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** Running services with two workspaces, each with one project and one account. */
export async function createKahya({
  script = async () => `Done.\n${REPORT}`,
  shell = async () => ({ code: 0, out: "" }),
  telegramApi,
} = {}) {
  const home = tempDir();
  process.env.HOME = home; // project folders must be inside the home folder
  const config = loadConfig({ KAHYA_HOME: path.join(home, "data"), KAHYA_PORT: String(await freePort()) });
  const runtime = new FakeRuntime(config, script, shell);
  const services = createServices({ config, runtime, builtin: [...builtinEngines, fakeEngine], telegramApi });
  const { registry } = services;
  const folders = {};
  for (const [name, project] of [
    ["Workspace 1", "api"],
    ["Workspace 2", "web"],
  ]) {
    const { id } = registry.addWorkspace({ name });
    folders[project] = createRepo(home, project);
    registry.addProject({ workspace_id: id, path: folders[project] });
    registry.addAccount({ workspace_id: id, engine: "fake", name: "Agent" });
  }
  await services.start();
  return { ...services, home, folders };
}

/** The same Kahya, listening on its port until the test ends. */
export async function startServer(t, options) {
  const kahya = await createKahya(options);
  const app = await createApp(kahya);
  await app.listen({ port: kahya.config.port, host: "127.0.0.1" });
  t.after(() => app.close());
  return kahya;
}

export const finished = (kahya, id) => kahya.taskService.waitUntilSettled(id, 10_000);

export async function eventually(check) {
  for (let i = 0; i < 1000; i++) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("The expected state was not reached");
}
