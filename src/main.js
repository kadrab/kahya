import { startServer } from "./server.js";

const STOP_TIMEOUT_MS = 12_000;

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
