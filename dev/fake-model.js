// OpenAI-compatible fake model for trying Kahya: plays a fixed script without internet or quota.
import http from "node:http";

const PORT = 4811;
const REPORT = "<REPORT>\nStatus: completed\nChanges: fixed the add function\nTests: not run\n</REPORT>";
const FIXED = "export function add(a, b) {\n  return a + b;\n}\n";

const textOf = ({ content }) =>
  typeof content === "string" ? content : (content || []).map((part) => part.text || "").join("");

/** Coordinator: reads the workspaces, dispatches to Workspace 1, passes on the report; asks when unclear. */
function coordinatorStep({ user: message, results, tool }) {
  const user = message.split("[USER]\n").at(-1); // before it are the rules and workspaces that Kahya sends along
  if (user.includes("[SYSTEM]")) return { text: "The report is in: the task is completed." };
  if (/^fix the api\W*$/i.test(user.trim())) return { text: "Is this for Workspace 1 or Workspace 2?" };
  if (results.length === 0) return { call: [tool("list_workspaces"), {}] };
  if (results.length > 1) return { text: "I sent the task to the Workspace 1 account." };
  const input = {
    workspace: "workspace-1",
    prompt: user,
    skills: ["debugging"],
    reason: "The project is in Workspace 1",
  };
  return { call: [tool("dispatch"), input] };
}

/** Worker: fixes add.js and writes a report. */
function workerStep({ results, folder }) {
  if (results.length) return { text: `Fixed.\n${REPORT}` };
  return { call: ["write", { filePath: `/work/${folder}/add.js`, content: FIXED }] };
}

function nextStep({ messages, tools = [] }) {
  const names = tools.map((tool) => tool.function.name);
  const tool = (suffix) => names.find((name) => name.endsWith(suffix));
  const lastUser = messages.findLastIndex((message) => message.role === "user");
  const context = {
    tool,
    // OpenCode quotes the prompt, and Kahya puts the rules of a chat in front of what the user wrote.
    user: textOf(messages[lastUser] || {})
      .replace(/^"|"\s*$/g, "")
      .replace(/^\[CHAT\][\s\S]*?\[USER\]\\?n?\s*/, ""),
    results: messages.slice(lastUser + 1).filter((message) => message.role === "tool"),
    folder: /task-\d+/.exec(messages.map(textOf).join(" "))?.[0],
  };
  if (tool("dispatch")) return coordinatorStep(context);
  if (tool("write")) return workerStep(context);
  return { text: "title" };
}

function streamStep(response, { call, text }) {
  const send = (delta, finish_reason = null, extra = {}) => {
    const choices = [{ index: 0, delta, finish_reason }];
    const chunk = { id: "x", object: "chat.completion.chunk", created: 1, model: "fake", choices, ...extra };
    response.write(`data: ${JSON.stringify(chunk)}\n\n`);
  };
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  if (call) {
    const [name, input] = call;
    const fn = { name, arguments: JSON.stringify(input) };
    send({ role: "assistant", tool_calls: [{ index: 0, id: `c${Date.now()}`, type: "function", function: fn }] });
  } else send({ role: "assistant", content: text });
  const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
  send({}, call ? "tool_calls" : "stop", { usage });
  response.end("data: [DONE]\n\n");
}

http
  .createServer(async (request, response) => {
    if (request.url.endsWith("/models")) return response.end(JSON.stringify({ data: [{ id: "fake" }] }));
    const body = Buffer.concat(await request.toArray()).toString();
    // A browser or a health check that looks at this port sends no chat; it must not end the server.
    if (!body.trim().startsWith("{")) return response.writeHead(404).end();
    streamStep(response, nextStep(JSON.parse(body)));
  })
  .listen(PORT, "127.0.0.1", () => console.log(`Fake model: http://127.0.0.1:${PORT}/v1`));
