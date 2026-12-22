import { loadConfig } from "./config.js";
import { createApp } from "./http/app.js";
import { DockerRuntime } from "./runtime/docker-runtime.js";
import { createServices } from "./services/index.js";

const config = loadConfig();
const services = createServices({ config, runtime: new DockerRuntime(config) });
const app = await createApp(services);
await app.listen({ port: config.port, host: "127.0.0.1" });
await services.start();
console.log(`\nKahya is ready: http://127.0.0.1:${config.port}/?token=${config.uiToken}\nData: ${config.home}\n`);
