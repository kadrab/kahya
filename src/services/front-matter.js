const HEAD = /^---\n([\s\S]*?)\n---(?:\n+|$)/;
const FOLDED = /^[>|][+-]?\d?$/;
/** What a strict YAML reader, such as the one of Codex, would not take as plain text. */
const NEEDS_QUOTES = /: |:$| #|^[\s\-?:,[\]{}#&*!|>'"%@`]/;

export const oneLine = (text) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();

const quoted = (value) => (NEEDS_QUOTES.test(value) ? JSON.stringify(value) : value);

/** The front matter of a file of instructions and the text below it. */
export function splitText(text) {
  const head = HEAD.exec(text);
  return { head: head?.[1] ?? "", body: text.slice(head?.[0].length ?? 0).replace(/\n$/, "") };
}

/**
 * One value as a single line, wherever in the head it is. Reads the forms people write by hand: plain,
 * quoted, and folded over several lines.
 */
export function fieldOf(head, name) {
  const lines = head.split("\n");
  const start = lines.findIndex((line) => line.trimStart().startsWith(`${name}:`));
  if (start < 0) return "";
  const indent = indentOf(lines[start]);
  const first = lines[start]
    .trim()
    .slice(name.length + 1)
    .trim();
  const next = lines.slice(start + 1);
  const end = next.findIndex((line) => line.trim() && indentOf(line) <= indent);
  const more = end < 0 ? next : next.slice(0, end);
  return unquoted(oneLine([FOLDED.test(first) ? "" : first, ...more].join(" ")));
}

const indentOf = (line) => line.length - line.trimStart().length;

function unquoted(value) {
  if (/^'.*'$/.test(value)) return value.slice(1, -1).replaceAll("''", "'");
  if (!/^".*"$/.test(value)) return value;
  try {
    return oneLine(JSON.parse(value));
  } catch {
    return value.slice(1, -1);
  }
}

/**
 * A new head. What Kahya needs beyond name and description goes under `metadata`, which CLIs pass
 * over. `previous` is the head it replaces: fields in it that are not Kahya's stay as they are.
 */
export function frontMatter({ name, description, metadata }, previous = "") {
  const own = new Set(["name", "description", "metadata"]);
  const kept = blocksOf(previous.split("\n"));
  const foreign = kept.filter(({ key }) => !own.has(key)).flatMap(({ lines }) => lines);
  const theirs = (kept.find(({ key }) => key === "metadata")?.lines.slice(1) ?? []).filter(
    (line) => line.trim() && !line.trimStart().startsWith("kahya-"),
  );
  const ours = Object.entries(metadata)
    .map(([key, value]) => [key, oneLine(value)])
    .filter(([, value]) => value);
  const indent = theirs.length ? " ".repeat(indentOf(theirs[0])) : "  ";
  const about = oneLine(description);
  return [
    `name: ${name}`,
    ...(about ? [`description: ${quoted(about)}`] : []),
    ...foreign,
    ...(ours.length || theirs.length ? ["metadata:"] : []),
    ...theirs,
    ...ours.map(([key, value]) => `${indent}${key}: ${quoted(value)}`),
  ].join("\n");
}

/** Top-level fields, each with the lines that belong to it. */
function blocksOf(lines) {
  const blocks = [];
  for (const line of lines) {
    const key = /^([\w-]+):/.exec(line)?.[1];
    if (key) blocks.push({ key, lines: [line] });
    else if (line.trim()) blocks.at(-1)?.lines.push(line);
  }
  return blocks;
}
