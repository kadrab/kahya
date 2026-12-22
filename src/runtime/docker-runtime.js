import Docker from "dockerode";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { UserError } from "../errors.js";

const ENVIRONMENT = [
  "GIT_CONFIG_COUNT=1",
  "GIT_CONFIG_KEY_0=safe.directory",
  "GIT_CONFIG_VALUE_0=*",
  "PATH=/home/node/.local/bin:/usr/local/bin:/usr/bin:/bin",
];
const LIMITS = { Memory: 2 * 1024 ** 3, NanoCpus: 2e9, PidsLimit: 1024 };
const MAX_CAPTURE = 2_000_000;
const KILL_GRACE_MS = 3000;

const WITH_PID = 'echo $$ > "/tmp/kahya-$0.pid"; exec "$@"';
const KILL_GROUP = `p=$(cat "/tmp/kahya-$0.pid" 2>/dev/null) || exit 0
kill -TERM -- "-$p" 2>/dev/null; sleep 2; kill -KILL -- "-$p" 2>/dev/null; true`;
const REAP = `for f in /tmp/kahya-*.pid; do
  [ -f "$f" ] && kill -KILL -- "-$(cat "$f")" 2>/dev/null; rm -f "$f"
done; true`;
const WRITE_FILE = 'mkdir -p "$(dirname "$HOME/$1")" && printf %s "$2" > "$HOME/$1" && chmod 600 "$HOME/$1"';

function connect() {
  if (process.env.DOCKER_HOST) return new Docker();
  const candidates = ["/var/run/docker.sock", path.join(os.homedir(), ".docker/run/docker.sock")];
  return new Docker({ socketPath: candidates.find((file) => fs.existsSync(file)) });
}

/**
 * One container per account. This is the only interface services use to run a CLI;
 * tests pass a fake object with the same methods.
 */
export class DockerRuntime {
  #docker = connect();
  #config;
  #starting = new Map();

  constructor(config) {
    this.#config = config;
  }

  /** Prepares the container. Concurrent calls for one account share a single operation. */
  ensure(account) {
    if (!this.#starting.has(account.id))
      this.#starting.set(
        account.id,
        this.#startOrCreate(account).finally(() => this.#starting.delete(account.id)),
      );
    return this.#starting.get(account.id);
  }

  async state(account) {
    try {
      return (await this.#container(account).inspect()).State.Running ? "running" : "stopped";
    } catch (error) {
      return error.statusCode === 404 ? "none" : "unknown";
    }
  }

  async stop(account) {
    await this.#container(account).stop({ t: 3 }).catch(ignoreStatus(304, 404));
  }

  /** Non-interactive command. `onLine` and `onErrorLine` receive lines as they arrive. */
  async run(account, argv, options = {}) {
    const { cwd = "/work", onLine, onErrorLine, pidKey, timeoutMs = 30_000 } = options;
    const container = await this.ensure(account);
    const exec = await container.exec({
      Cmd: pidKey ? ["setsid", "-w", "bash", "-c", WITH_PID, pidKey, ...argv] : argv,
      AttachStdout: true,
      AttachStderr: true,
      WorkingDir: cwd,
    });
    const stream = await exec.start({ hijack: true, stdin: false });
    const stdout = new LineCollector(onLine);
    const stderr = new LineCollector(onErrorLine);
    this.#docker.modem.demuxStream(stream, stdout.stream, stderr.stream);
    const timedOut = await waitForEnd(stream, timeoutMs, async () => {
      if (!pidKey) return stream.destroy();
      await this.kill(account, pidKey);
      setTimeout(() => stream.destroy(), KILL_GRACE_MS);
    });
    await new Promise((resolve) => setImmediate(resolve));
    stdout.flush();
    stderr.flush();
    const { ExitCode: code } = await exec.inspect().catch(() => ({ ExitCode: null }));
    return { code, out: stdout.text, err: stderr.text, timedOut };
  }

  async kill(account, pidKey) {
    await this.run(account, ["bash", "-c", KILL_GROUP, pidKey], { timeoutMs: 10_000 }).catch(() => {});
  }

  async openTerminal(account, argv) {
    const container = await this.ensure(account);
    const exec = await container.exec({
      Cmd: argv,
      Tty: true,
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
      WorkingDir: "/work",
      Env: ["TERM=xterm-256color", "LANG=C.UTF-8"],
    });
    const stream = await exec.start({ hijack: true, stdin: true, Tty: true });
    return { stream, resize: (rows, cols) => exec.resize({ h: rows, w: cols }).catch(() => {}) };
  }

  async writeHomeFile(account, file, content) {
    const result = await this.run(account, ["bash", "-c", WRITE_FILE, "_", file, content]);
    if (result.code !== 0) throw new Error(result.err || "could not write the file");
  }

  /** Cleans up CLI processes left in the container after a crash. */
  async reap(account) {
    if ((await this.state(account)) !== "running") return;
    await this.run(account, ["bash", "-c", REAP], { timeoutMs: 10_000 }).catch(() => {});
  }

  #container(account) {
    return this.#docker.getContainer(`${this.#config.prefix}-${account.id}`);
  }

  async #startOrCreate(account) {
    const container = this.#container(account);
    try {
      const { State } = await container.inspect();
      if (!State.Running) await container.start();
      return container;
    } catch (error) {
      if (error.statusCode !== 404) throw new UserError(`Could not reach Docker: ${error.message}`, 503);
    }
    return this.#create(account);
  }

  async #create(account) {
    const { prefix, image } = this.#config;
    const network = await this.#ensureNetwork(`${prefix}-net-${account.workspace_id}`);
    const workDir = this.#config.accountWorkDir(account);
    fs.mkdirSync(workDir, { recursive: true });
    const container = await this.#docker
      .createContainer({
        name: `${prefix}-${account.id}`,
        Image: image,
        Labels: { kahya: prefix, "kahya.workspace": account.workspace_id },
        Env: ENVIRONMENT,
        HostConfig: {
          ...LIMITS,
          Binds: [`${workDir}:/work`, `${prefix}-home-${account.id}:/home/node`],
          NetworkMode: network,
          CapDrop: ["ALL"],
          SecurityOpt: ["no-new-privileges"],
          ExtraHosts: ["host.docker.internal:host-gateway"],
          RestartPolicy: { Name: "no" },
        },
      })
      .catch((error) => {
        throw new UserError(
          error.statusCode === 404 ? "The agent image is missing. Run: npm run image" : error.message,
          503,
        );
      });
    await container.start();
    return container;
  }

  /** One network per workspace: containers of different workspaces cannot reach each other. */
  async #ensureNetwork(name) {
    try {
      await this.#docker.getNetwork(name).inspect();
    } catch {
      await this.#docker.createNetwork({ Name: name, Driver: "bridge", CheckDuplicate: true }).catch(ignoreStatus(409));
    }
    return name;
  }
}

const ignoreStatus =
  (...codes) =>
  (error) => {
    if (!codes.includes(error.statusCode)) throw error;
  };

/** Buffers a stream up to a limit and forwards it line by line. */
class LineCollector {
  stream = new PassThrough();
  text = "";
  #rest = "";
  #onLine;

  constructor(onLine) {
    this.#onLine = onLine;
    this.stream.setEncoding("utf8");
    this.stream.on("data", (chunk) => this.#add(chunk));
  }

  flush() {
    if (this.#rest) this.#onLine?.(this.#rest);
    this.#rest = "";
  }

  #add(chunk) {
    if (this.text.length < MAX_CAPTURE) this.text += chunk;
    if (!this.#onLine) return;
    const lines = (this.#rest + chunk).split("\n");
    this.#rest = lines.pop();
    lines.forEach((line) => this.#onLine(line));
  }
}

function waitForEnd(stream, timeoutMs, onTimeout) {
  return new Promise((resolve) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      onTimeout();
    }, timeoutMs);
    const finish = () => {
      clearTimeout(timer);
      resolve(timedOut);
    };
    for (const event of ["end", "close", "error"]) stream.on(event, finish);
  });
}
