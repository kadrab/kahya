import Docker from "dockerode";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { UserError } from "../errors.js";
import { PROXY_ENVIRONMENT } from "./egress/address.js";
import { EgressGateway } from "./egress-gateway.js";

const ENVIRONMENT = [
  "GIT_CONFIG_COUNT=1",
  "GIT_CONFIG_KEY_0=safe.directory",
  "GIT_CONFIG_VALUE_0=*",
  "PATH=/home/node/.local/bin:/usr/local/bin:/usr/bin:/bin",
  ...PROXY_ENVIRONMENT,
];
// Raise this when the container options change: existing containers are then replaced. Logins and
// project copies are outside the container and stay.
const CONTAINER_VERSION = "2";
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
  const socketPath = candidates.find((file) => fs.existsSync(file));
  // Without a socket file, as on Windows, the library's own default applies: the named pipe of Docker Desktop.
  return socketPath ? new Docker({ socketPath }) : new Docker();
}

/**
 * One container per account. This is the only interface services use to run a CLI;
 * tests pass a fake object with the same methods.
 */
export class DockerRuntime {
  #docker = connect();
  #config;
  #gateway;
  #starting = new Map();
  #checked = new Set();

  constructor(config) {
    this.#config = config;
    this.#gateway = new EgressGateway(this.#docker, config);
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

  setNetworkPolicy(workspaceId, policy) {
    this.#gateway.setPolicy(workspaceId, policy);
  }

  /** Hosts that containers of this workspace tried to reach but may not. */
  async blockedHosts(workspaceId) {
    return this.#gateway.blocked(workspaceId);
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

  /**
   * Deletes what exists for this account alone: the container, the volume that holds its login and
   * the folder its copies are in. Anything already missing is skipped.
   */
  async remove(account) {
    await this.#starting.get(account.id)?.catch(() => {});
    try {
      await this.#container(account).remove({ force: true }).catch(ignoreStatus(404));
      await this.#docker.getVolume(this.#homeVolume(account)).remove().catch(ignoreStatus(404));
    } catch (error) {
      throw new UserError(`Could not delete the container or its volume: ${error.message}`, 503);
    }
    this.#checked.delete(account.id);
    fs.rmSync(this.#config.accountWorkDir(account), { recursive: true, force: true });
  }

  /** Whether the image the containers are made from exists: "present", "missing", or "unknown" without Docker. */
  async imageState() {
    try {
      return (await this.#imageId()) ? "present" : "missing";
    } catch {
      return "unknown";
    }
  }

  /** Builds that image from the folder that ships with Kahya. `onLine` gets what Docker reports. */
  async buildImage(onLine) {
    const stream = await this.#docker
      .buildImage({ context: this.#config.imageDir, src: ["Dockerfile"] }, { t: this.#config.image })
      .catch((error) => {
        throw new UserError(`Could not start the build. Is Docker running? ${error.message}`, 503);
      });
    await new Promise((resolve, reject) =>
      this.#docker.modem.followProgress(
        stream,
        (error, events) => {
          const failed = error || events.find((event) => event.error);
          if (failed) reject(new UserError(`The image was not built: ${failed.error || failed.message}`));
          else resolve();
        },
        (event) => event.stream && onLine(event.stream),
      ),
    );
  }

  /** For a workspace whose last account is gone: its proxy and networks serve nobody. */
  async closeNetwork(workspaceId) {
    try {
      await this.#gateway.remove(workspaceId);
    } catch (error) {
      throw new UserError(`Could not delete the workspace's proxy or network: ${error.message}`, 503);
    }
  }

  /** Non-interactive command. `onLine` and `onErrorLine` receive lines as they arrive. */
  async run(account, argv, options = {}) {
    const { cwd = "/work", env = [], onLine, onErrorLine, pidKey, timeoutMs = 30_000 } = options;
    const container = await this.ensure(account);
    const exec = await container.exec({
      Cmd: pidKey ? ["setsid", "-w", "bash", "-c", WITH_PID, pidKey, ...argv] : argv,
      AttachStdout: true,
      AttachStderr: true,
      WorkingDir: cwd,
      Env: env,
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

  async openTerminal(account, argv, cwd = "/work") {
    const container = await this.ensure(account);
    const exec = await container.exec({
      Cmd: argv,
      Tty: true,
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
      WorkingDir: cwd,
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

  #homeVolume(account) {
    return `${this.#config.prefix}-home-${account.id}`;
  }

  async #startOrCreate(account) {
    try {
      const network = await this.#gateway.ensure(account.workspace_id);
      const container = this.#container(account);
      const existing = await container.inspect().catch(ignoreStatus(404));
      const imageId = await this.#imageId();
      if (existing && this.#isCurrent(account, existing.Config.Labels, imageId)) {
        this.#checked.add(account.id);
        if (!existing.State.Running) await container.start();
        return container;
      }
      if (existing) await container.remove({ force: true });
      return await this.#create(account, network, imageId);
    } catch (error) {
      if (error.statusCode === 404 && /image/i.test(error.message))
        throw new UserError("The agent image is missing. Run: npm run image", 503);
      throw new UserError(`Could not start the container: ${error.message}`, 503);
    }
  }

  /**
   * A container of an older image or version is replaced, but only at its first use after the server
   * starts: later, a task or a terminal may be running in it.
   */
  #isCurrent(account, labels, imageId) {
    if (this.#checked.has(account.id)) return true;
    return labels["kahya.version"] === CONTAINER_VERSION && (!imageId || labels["kahya.image"] === imageId);
  }

  async #imageId() {
    const image = await this.#docker.getImage(this.#config.image).inspect().catch(ignoreStatus(404));
    return image?.Id;
  }

  async #create(account, network, imageId) {
    const { prefix, image } = this.#config;
    const workDir = this.#config.accountWorkDir(account);
    fs.mkdirSync(workDir, { recursive: true });
    const container = await this.#docker.createContainer({
      name: `${prefix}-${account.id}`,
      Image: image,
      Labels: {
        kahya: prefix,
        "kahya.workspace": account.workspace_id,
        "kahya.version": CONTAINER_VERSION,
        "kahya.image": imageId ?? "",
      },
      Env: ENVIRONMENT,
      HostConfig: {
        ...LIMITS,
        Binds: [`${workDir}:/work`, `${this.#homeVolume(account)}:/home/node`],
        NetworkMode: network,
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges"],
        RestartPolicy: { Name: "no" },
      },
    });
    await container.start();
    this.#checked.add(account.id);
    return container;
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
