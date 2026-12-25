import { loadConfig } from "./config.js";
import { createApp } from "./http/app.js";
import { DockerRuntime } from "./runtime/docker-runtime.js";
import { ModelEmbedder, NgramEmbedder } from "./runtime/embedder.js";
import { TelegramApi } from "./runtime/telegram-api.js";
import { createServices } from "./services/index.js";

const STOP_TIMEOUT_MS = 12_000;

const config = loadConfig();
const embedder =
  config.searchModel === "off"
    ? new NgramEmbedder()
    : new ModelEmbedder({ model: config.searchModel, cacheDir: config.dirs.models });
const telegramApi = new TelegramApi({ base: config.telegramApi });
const services = createServices({ config, runtime: new DockerRuntime(config), embedder, telegramApi });
const app = await createApp(services);
await app.listen({ port: config.port, host: "127.0.0.1" });
await services.start();
console.log(`\nKahya is ready: http://127.0.0.1:${config.port}/?token=${config.uiToken}\nData: ${config.home}\n`);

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
