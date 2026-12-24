import { clip } from "../text.js";

const NAME_LENGTH = 64;
// Words people put before the actual request, in English and Turkish.
const OPENERS =
  /^(?:(?:hi|hello|hey|merhaba|selam|please|pls|lütfen|can you|could you|would you|i want you to|i need you to|şunu|bana|bir)\b[\s,!.:]*)+/iu;

/**
 * A short name for a conversation, taken from the request that started it. Agents later replace it
 * with a name of their own (the Title line of their report), which knows what was actually done.
 */
export function nameFromPrompt(prompt) {
  const line =
    String(prompt ?? "")
      .split("\n")
      .map((item) => item.replace(/^[\s\-*#>\d.)]+/, "").trim())
      .find(Boolean) || "";
  const request = line.replace(OPENERS, "") || line;
  const sentence = /^(.{12,}?[.!?])(?:\s|$)/.exec(request)?.[1].slice(0, -1) || request;
  const name = clip(sentence.replace(/\s+/g, " "), NAME_LENGTH);
  return name ? name[0].toLocaleUpperCase() + name.slice(1) : "Untitled";
}

/** A name written by an agent is data: one line, limited length. */
export function cleanName(text) {
  const name = String(text ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/^["'“”`\s]+|["'“”`\s.]+$/g, "")
    .trim();
  return clip(name, NAME_LENGTH);
}
