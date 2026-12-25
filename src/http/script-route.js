import { declareApi } from "../scripting/declarations.js";
import { scriptingGuide } from "../scripting/guide.js";
import { MAX_SECONDS } from "../services/script-runner.js";
import { BOARD_TYPES } from "../tools/board.js";
import { TASK_TYPES } from "../tools/delegation.js";
import { clientTools } from "../tools/index.js";

/**
 * Scripting for the user's own CLIs: the same tools as over MCP, offered as an API that a script
 * runs against. One request is one script.
 */
export function scriptRoute(app, services) {
  const { clients, scripts } = services;

  /** A script waits inside Kahya, so one call may wait as long as the script may run. */
  const toolsFor = (request) => {
    const token = /^Bearer (.+)$/.exec(request.headers.authorization || "")?.[1];
    const caller = token && clients.authenticate(token);
    return caller && clientTools(services, caller, { maxWaitSeconds: MAX_SECONDS });
  };
  const authorized = (handler) => async (request, reply) => {
    const tools = toolsFor(request);
    if (!tools) return reply.code(401).send({ error: "unauthorized" });
    return handler(tools, request, reply);
  };

  app.get(
    "/script/api",
    authorized((tools, request, reply) =>
      reply.type("text/plain; charset=utf-8").send(scriptingGuide(declareApi(tools, `${TASK_TYPES}\n${BOARD_TYPES}`))),
    ),
  );
  app.post(
    "/script",
    authorized((tools, { body }) => scripts.run({ code: body?.code, tools, seconds: body?.seconds })),
  );
}
