import { loadConfig } from "./config.js";
import { createApp } from "./http/app.js";
import { createGuestApp } from "./http/guest-app.js";
import { DockerRuntime } from "./runtime/docker-runtime.js";
import { ModelEmbedder, NgramEmbedder } from "./runtime/embedder.js";
import { TelegramApi } from "./runtime/telegram-api.js";
import { createServices } from "./services/index.js";

/**
 * Builds Kahya from the environment and starts it: the server for the user, the optional one for
 * guests of the boards, and the work that goes on in the background.
 * @returns {Promise<{ config: object, services: object, url: string }>} `url` opens the UI, token included.
 */
export async function startServer(env = process.env) {
  const config = loadConfig(env);
  const embedder =
    config.searchModel === "off"
      ? new NgramEmbedder()
      : new ModelEmbedder({ model: config.searchModel, cacheDir: config.dirs.models });
  const telegramApi = new TelegramApi({ base: config.telegramApi });
  const services = createServices({ config, runtime: new DockerRuntime(config), embedder, telegramApi });
  const app = await createApp(services);
  await app.listen({ port: config.port, host: "127.0.0.1" });
  if (config.guestAddress) {
    const { host, port } = config.guestAddress;
    await createGuestApp(services).listen({ host, port });
    console.log(`Guests of the boards can ask at http://${host}:${port}`);
  }
  await services.start();
  return { config, services, url: `http://127.0.0.1:${config.port}/?token=${config.uiToken}` };
}
