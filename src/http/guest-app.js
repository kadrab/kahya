import Fastify from "fastify";
import { declareApi } from "../scripting/declarations.js";
import { guestGuide } from "../scripting/guide.js";
import { BOARD_TYPES } from "../tools/board.js";
import { guestTools } from "../tools/index.js";

const SCRIPT_SECONDS = 60;
const bearer = (request) => /^Bearer (.+)$/.exec(request.headers.authorization || "")?.[1];

/**
 * A second, much smaller server for the agents of other people. It is not started unless the owner
 * gives it an address, and it serves one thing: asking for a board and, once the owner said yes,
 * using that board through scripts. Nothing of the UI, the tasks or the chats is reachable here.
 */
export function createGuestApp({ guests, scripts, ...services }) {
  const app = Fastify({ bodyLimit: 200_000 });
  app.setErrorHandler((error, request, reply) => {
    const status = error.statusCode || 500;
    if (status >= 500) console.error("guest", request.method, request.url, error);
    reply.code(status).send({ error: status >= 500 ? "Something went wrong" : error.message });
  });
  const toolsFor = (request) => {
    const caller = guests.authenticate(bearer(request));
    return caller && guestTools({ ...services, guests }, caller);
  };
  const granted = (handler) => async (request, reply) => {
    const tools = toolsFor(request);
    if (!tools) return reply.code(401).send({ error: "The owner has not allowed this, or took it back" });
    return handler(tools, request, reply);
  };

  app.post("/join", async ({ body }) => guests.request({ name: body?.name }));
  app.get(
    "/join",
    async (request, reply) => guests.status(bearer(request)) || reply.code(404).send({ error: "Unknown request" }),
  );
  app.get(
    "/script/api",
    granted((tools, request, reply) =>
      reply.type("text/plain; charset=utf-8").send(guestGuide(declareApi(tools, BOARD_TYPES))),
    ),
  );
  app.post(
    "/script",
    granted((tools, { body }) => scripts.run({ code: body?.code, tools, seconds: SCRIPT_SECONDS })),
  );
  return app;
}
