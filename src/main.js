import { loadConfig } from "./config.js";
import { runningKahya } from "./running.js";
import { startServer } from "./server.js";

const STOP_TIMEOUT_MS = 12_000;

// One Kahya serves the browser, the desktop app and the CLIs of this computer; a second one would
// work on the same data and containers.
const wanted = loadConfig(process.env);
const running = await runningKahya(wanted.port);
if (running?.version) {
  console.log(
    `\nKahya ${running.version} is already running: http://127.0.0.1:${wanted.port}/?token=${wanted.uiToken}\n`,
  );
  process.exit(0);
}

const { config, services, url } = await startServer();
console.log(`\nKahya is ready: ${url}\nData: ${config.home}\n`);

/** Agents run in their containers and would continue without the server. A second signal exits at once. */
let stopping = false;
async function stop() {
  if (stopping) process.exit(1);
  stopping = true;
  console.log("\nStopping running tasks...");
  const timeout = new Promise((resolve) => setTimeout(resolve, STOP_TIMEOUT_MS));
  await Promise.race([services.stop(), timeout]).catch((error) => console.error(error));
  process.exit(0);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, stop);
