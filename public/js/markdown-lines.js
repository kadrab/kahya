const FRONT = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const MARKDOWN = /\.(?:md|mdx|markdown)$/i;
const newlines = (text) => text.split("\n").length - 1;

export const isMarkdown = (file) => MARKDOWN.test(file);

/** Settings at the top of a file are not Markdown; read as such they would become a heading. */
export function splitFront(text) {
  const front = FRONT.exec(text)?.[0] ?? "";
  return { front: front.trimEnd(), text: text.slice(front.length), first: 1 + newlines(front) };
}

/** Tokens of marked with the lines they stand on. Their raw text, put together, is the source. */
export function placed(tokens, first = 1) {
  let line = first;
  return tokens.map((token) => {
    const lead = newlines(/^\n*/.exec(token.raw)[0]);
    const from = line + lead;
    const to = from + newlines(token.raw.trim());
    line += newlines(token.raw);
    return { token, from, to };
  });
}

/** Which lines of the new file a patch added or changed, and before which ones it only removed some. */
export function changedLines(rows) {
  const added = new Set();
  const removed = new Map();
  let next = 1;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind === "del") {
      const from = i;
      while (rows[i + 1]?.kind === "del") i++;
      if (rows[i + 1]?.kind !== "add") {
        const at = rows[i + 1]?.after ?? next;
        removed.set(at, (removed.get(at) ?? 0) + i + 1 - from);
      }
    } else if (rows[i].after) {
      if (rows[i].kind === "add") added.add(rows[i].after);
      next = rows[i].after + 1;
    }
  }
  return { added, removed };
}
