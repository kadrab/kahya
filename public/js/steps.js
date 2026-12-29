import { h } from "./lib.js";

/** The fields that say what a tool call is about, the most telling first. */
const COMMANDS = ["command", "cmd"];
const SUBJECTS = ["file_path", "filePath", "pattern", "query", "url", "path", "description"];
const COPY_FOLDER = /^\/work\/task-\d+\//;
const NEAR_END = 40;

/** One field of a tool's input. The input is cut to a length, so it is often not valid JSON any more. */
function fieldOf(input, name) {
  const found = new RegExp(`"${name}":"((?:[^"\\\\]|\\\\.)*)("?)`).exec(input);
  if (!found) return "";
  const cut = found[2] ? "" : "…";
  try {
    return JSON.parse(`"${found[1]}"`) + cut;
  } catch {
    return found[1] + cut;
  }
}

const firstOf = (input, names) => names.map((name) => fieldOf(input, name)).find(Boolean);

/** A tool call the way a console shows it: `$ npm test`, `Read src/app.js`. What it does not know stays as it is. */
export function readableStep(text) {
  const [, tool, input] = /^(\S+) (\{[\s\S]*)$/.exec(text) || [];
  if (!tool) return text;
  const command = firstOf(input, COMMANDS);
  if (command) return `$ ${command}`;
  const subject = firstOf(input, SUBJECTS);
  return subject ? `${tool} ${subject.replace(COPY_FOLDER, "")}` : text;
}

const STYLES = { tool: "tool", error: "bad", log: "mute" };
export const eventLine = ({ kind, text }) =>
  h(
    "span." + (STYLES[kind] || "text"),
    { title: kind === "tool" && text },
    (kind === "tool" ? readableStep(text) : text) + "\n",
  );

export const atEnd = (element) => element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_END;

/**
 * What an agent writes and does, as it happens. `live.js` adds new steps to it, and it stays at the
 * newest one unless the user scrolled up. `place` tells apart two consoles of one turn; `tail` limits the steps.
 */
export function agentConsole(turn, { place, tail, running }) {
  return h(
    `pre.console${running ? ".running" : ""}`,
    { "data-turn": turn.id, "data-tail": tail, "data-scroll": `${place}-${turn.id}`, "data-follow": true },
    (tail ? turn.events.slice(-tail) : turn.events).map(eventLine),
  );
}
