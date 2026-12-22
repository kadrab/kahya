import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { MCP_NAME } from "../engines/engine.js";
import { UserError } from "../errors.js";

function createServer(tools, instructions) {
  const server = new McpServer({ name: MCP_NAME, version: "0.2.0" }, { instructions });
  for (const { name, description, input, run } of tools)
    server.registerTool(name, { description, inputSchema: input }, async (args) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await run(args), null, 1) }] };
      } catch (error) {
        if (!(error instanceof UserError)) console.error(`MCP tool ${name}`, error);
        return { isError: true, content: [{ type: "text", text: error.message }] };
      }
    });
  return server;
}

/** Stateless MCP: each request is answered with its own tool set and permissions. */
export async function handleMcpRequest({ tools, instructions }, request, reply) {
  reply.hijack();
  const server = createServer(tools, instructions);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  reply.raw.on("close", () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(request.raw, reply.raw, request.body);
}
