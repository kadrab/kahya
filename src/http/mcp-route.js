import { secretsEqual } from "../config.js";
import { handleMcpRequest } from "../mcp/server.js";
import { clientTools, coordinatorTools } from "../tools/index.js";
import { CLIENT_INSTRUCTIONS } from "../services/prompts.js";

const MAX_WAIT_SECONDS = 45; // must stay below the default 60 second tool timeout of CLIs

/** The built-in coordinator and the user's own CLIs use the same address with different tokens. */
export function mcpRoute(app, services) {
  const { config, coordinator, clients } = services;

  const resolveSession = (token) => {
    if (secretsEqual(token, config.coordinatorToken)) {
      const caller = coordinator.currentTurn;
      return caller && { tools: coordinatorTools(services, caller) };
    }
    const caller = clients.authenticate(token);
    return (
      caller && {
        tools: clientTools(services, caller, { maxWaitSeconds: MAX_WAIT_SECONDS }),
        instructions: CLIENT_INSTRUCTIONS,
      }
    );
  };

  app.post("/mcp", async (request, reply) => {
    const token = /^Bearer (.+)$/.exec(request.headers.authorization || "")?.[1];
    const session = token && resolveSession(token);
    if (!session) return reply.code(401).send({ error: "unauthorized" });
    return handleMcpRequest(session, request, reply);
  });

  // There is no server-to-client stream; answer 405, as MCP specifies, instead of keeping an idle connection open.
  for (const method of ["GET", "DELETE"])
    app.route({
      method,
      url: "/mcp",
      handler: (request, reply) => reply.code(405).header("Allow", "POST").send({ error: "POST only" }),
    });
}
