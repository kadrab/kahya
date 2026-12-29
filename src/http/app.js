import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import { protectUi } from "./access.js";
import { apiRoutes } from "./api-routes.js";
import { scriptRoute } from "./script-route.js";
import { mcpRoute } from "./mcp-route.js";
import { socketRoutes } from "./socket-routes.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const VENDOR = {
  "/marked/": "node_modules/marked",
  "/xterm/": "node_modules/@xterm",
  "/font/": "node_modules/@fontsource-variable/schibsted-grotesk",
};

export async function createApp(services) {
  const app = Fastify({ bodyLimit: 2_000_000 });
  await app.register(websocket, { options: { maxPayload: 1_000_000 } });
  protectUi(app, services.config);
  app.addContentTypeParser("application/zip", { parseAs: "buffer" }, (request, body, done) => done(null, body));
  app.setErrorHandler((error, request, reply) => {
    const status = error.statusCode || 500;
    if (status >= 500) console.error(request.method, request.url, error);
    reply.code(status).send({ error: error.message });
  });
  await app.register(fastifyStatic, { root: path.join(ROOT, "public") });
  for (const [prefix, folder] of Object.entries(VENDOR))
    await app.register(fastifyStatic, { root: path.join(ROOT, folder), prefix, decorateReply: false });
  app.get("/theme.css", async (request, reply) =>
    reply.type("text/css; charset=utf-8").header("Cache-Control", "no-store").send(services.themes.css()),
  );
  apiRoutes(app, services);
  socketRoutes(app, services);
  mcpRoute(app, services);
  scriptRoute(app, services);
  return app;
}
