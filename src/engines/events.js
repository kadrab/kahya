// Helpers that turn CLI output into common events.
export const parseJson = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};
export const jsonLines = (text) => text.split("\n").map(parseJson).filter(Boolean);
export const asText = (value) => (typeof value === "string" ? value : value == null ? "" : JSON.stringify(value));
export const brief = (value) => asText(value).replace(/\s+/g, " ").slice(0, 300);
export const contentText = (content) => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part?.type === "text")
    .map((part) => part.text)
    .join("");
};
export const logLine = (line) => (line.trim() ? [{ kind: "log", text: line }] : []);

const claudeHandlers = {
  assistant: ({ message }) => {
    const text = contentText(message?.content);
    const parts = Array.isArray(message?.content) ? message.content : [];
    const tools = parts.filter((part) => part?.type === "tool_use");
    return [
      ...(text ? [{ kind: "text", text }] : []),
      ...tools.map((tool) => ({ kind: "tool", text: `${tool.name} ${brief(tool.input)}` })),
    ];
  },
  result: (event) => [claudeUsage(event.usage), ...claudeResult(event)],
  rate_limit_event: ({ rate_limit_info: info }) =>
    info?.status === "rejected" ? [{ kind: "limit", text: "Usage limit reached" }] : [],
};

function claudeUsage(usage = {}) {
  const { input_tokens = 0, cache_creation_input_tokens = 0, cache_read_input_tokens = 0, output_tokens = 0 } = usage;
  return {
    kind: "usage",
    in: input_tokens + cache_creation_input_tokens + cache_read_input_tokens,
    out: output_tokens,
  };
}

function claudeResult({ is_error: failed, result, errors, subtype, structured_output: report }) {
  if (failed) return [{ kind: "error", text: asText(result || errors || subtype) }];
  return [
    { kind: "completed" },
    // With a report, `result` only repeats it as JSON.
    ...(report ? [{ kind: "report", report }] : typeof result === "string" ? [{ kind: "final", text: result }] : []),
  ];
}

const sessionEvent = (id) => (id ? [{ kind: "session", text: id }] : []);

/** Claude Code `stream-json` format; Grok and Kimi may use the same event names. */
export function parseClaudeStream(line) {
  const event = parseJson(line);
  if (!event) return logLine(line);
  return [...sessionEvent(event.session_id), ...(claudeHandlers[event.type]?.(event) || [])];
}

/** For CLIs whose format is not settled: known fields are parsed, the rest is logged. */
export function parseLenientStream(line) {
  const event = parseJson(line);
  if (!event) return [{ kind: "text", text: line + "\n", continues: true }];
  if (event.type === "system" || Object.hasOwn(claudeHandlers, event.type)) return parseClaudeStream(line);
  const session = sessionEvent(event.session_id || event.sessionId || event.sessionID);
  const content = lenientContent(event);
  if (content) return [...session, content];
  return session.length ? session : [{ kind: "log", text: line.slice(0, 1000) }];
}

function lenientContent(event) {
  if (event.type === "error") return { kind: "error", text: asText(event.message || event.error) };
  const text =
    event.role === "assistant" ? contentText(event.content) : event.type === "text" && asText(event.text || event.data);
  return text ? { kind: "text", text } : null;
}
