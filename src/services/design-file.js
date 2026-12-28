import { COLOR, parseColor } from "../color.js";
import { UserError } from "../errors.js";

const MAX_SOURCE = 200_000;
const MAX_FONTS = 6;
const MAX_RADIUS = 20;
/** How far behind its name a colour may stand and still belong to it. */
const NEAR = 14;
const FONT_NAME = /^[a-z][a-z0-9 _-]{0,40}$/i;
const LABEL = /^\s*(?:[-*+]\s+)?\*\*(.+?)\*\*(.*)$/;
const VARIABLE = /^\s*--([\w-]+)\s*:\s*(.+?);?\s*$/;

/**
 * Reads a DESIGN.md: the colours, fonts and corner sizes it names. There is no one standard for
 * these files, so both habits are understood: tokens in the front matter, and lists, tables or CSS
 * variables in the text. The file is untrusted; only parsed colours, plain font names and numbers
 * leave this module, never its text, except for the name and the labels of the colours.
 */
export function readDesign(source) {
  const text = String(source ?? "").replace(/\r\n?/g, "\n");
  if (text.length > MAX_SOURCE) throw new UserError("The design file is too large");
  const { tokens, body } = splitFrontMatter(text);
  const lines = bodyLines(body);
  const colors = tokenColors(tokens);
  return {
    name: tokens.get("name") || /^#\s+(.+)$/m.exec(body)?.[1].trim() || "",
    colors: colors.length ? colors : textColors(lines),
    shell: shellOf(tokens),
    fonts: { ...textFonts(lines), ...tokenFonts(tokens) },
    radius: { ...textRadius(lines), ...tokenRadius(tokens) },
  };
}

// --- front matter
/** Nested `key: value` lines as "outer.inner" → value. Anything else in the YAML is passed over. */
function splitFrontMatter(text) {
  const tokens = new Map();
  const found = /^\s*---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!found) return { tokens, body: text };
  const parents = [];
  for (const line of found[1].split("\n")) {
    const entry = /^(\s*)(["']?)([\w.-]+)\2\s*:\s*(.*)$/.exec(line);
    if (!entry) continue;
    const [, indent, , key, rest] = entry;
    while (parents.length && parents.at(-1).indent >= indent.length) parents.pop();
    const path = [...parents.map((parent) => parent.key), key].join(".").toLowerCase();
    const value = scalar(rest);
    if (value) tokens.set(path, value);
    else parents.push({ indent: indent.length, key });
  }
  return { tokens, body: text.slice(found[0].length) };
}

function scalar(text) {
  const quoted = /^(["'])(.*?)\1\s*(?:#.*)?$/.exec(text);
  return quoted ? quoted[2] : text.replace(/(^|\s)#(?![0-9a-f]{3,8}\b).*$/i, "").trim();
}

/** Follows "{colors.primary}" to the value it names. */
function resolve(tokens, value) {
  const reference = /^\{(.+)\}$/.exec(value ?? "");
  return reference ? tokens.get(reference[1].toLowerCase()) : value;
}

function tokenColors(tokens) {
  const colors = [];
  for (const [path, value] of tokens) {
    const [group, ...names] = path.split(".");
    const color = /^(colors?|palette)$/.test(group) && parseColor(resolve(tokens, value));
    if (!color) continue;
    const dark = names.length > 1 && names.includes("dark");
    const name = names.filter((part) => !/^(dark|light|default)$/.test(part)).join("-") || names.join("-");
    colors.push({ name, note: "", dark, color });
  }
  return colors;
}

/** The frame around the page, when the design gives it colours of its own. */
function shellOf(tokens) {
  for (const [path, value] of tokens) {
    const component = /^components\.((?:[\w-]*-)?(?:sidebar|shell|navigation|nav|navbar))\.backgroundcolor$/.exec(path);
    const background = component && parseColor(resolve(tokens, value));
    if (!background || background.alpha === 0) continue;
    return { background, text: parseColor(resolve(tokens, tokens.get(`components.${component[1]}.textcolor`))) };
  }
  return null;
}

function tokenFonts(tokens) {
  const fonts = {};
  for (const [path, value] of tokens) {
    if (!path.endsWith(".fontfamily")) continue;
    const kind = fontKind(path);
    fonts[kind] ??= fontNames(value);
  }
  return withoutEmpty(fonts);
}

function tokenRadius(tokens) {
  const size = (...paths) => paths.map((path) => pixels(resolve(tokens, tokens.get(path)))).find((px) => px != null);
  return withoutEmpty({
    control: size("components.button-primary.rounded", "components.button.rounded", "rounded.md", "radius.md"),
    card: size("components.card.rounded", "components.card-panel.rounded", "rounded.lg", "radius.lg"),
  });
}

// --- the text
/** Every line with the headings it stands under. */
function bodyLines(body) {
  let heading = "";
  return body.split("\n").map((text) => {
    const found = /^#{1,6}\s+(.*)/.exec(text);
    if (found) heading = found[1].toLowerCase();
    return { text, heading };
  });
}

function textColors(lines) {
  return lines.flatMap(({ text, heading }) => {
    const found = namedColor(text);
    return found ? [{ ...found, dark: heading.includes("dark") && !heading.includes("light") }] : [];
  });
}

/** `- **Primary** (#123456): what it is for`, `| Primary | #123456 | … |` or `--primary: #123456;` */
function namedColor(line) {
  const variable = VARIABLE.exec(line);
  if (variable) return entry(variable[1].replace(/^color-/, ""), variable[2]);
  if (/^\s*\|/.test(line)) {
    const [, name = "", ...cells] = line.split("|");
    return entry(name, cells.join(" "));
  }
  const labelled = LABEL.exec(line);
  if (!labelled) return null;
  const [, label, rest] = labelled;
  if (COLOR.test(label)) return entry(label.replace(COLOR, ""), `${COLOR.exec(label)[0]} ${rest}`);
  // Further on in the sentence it is a remark about another thing, such as a shadow.
  return COLOR.exec(rest)?.index <= NEAR ? entry(label, rest) : null;
}

function entry(label, text) {
  const found = COLOR.exec(text);
  const color = found && parseColor(found[0]);
  return color && { name: plain(label), note: plain(text.slice(found.index + found[0].length)), color };
}

const plain = (text) =>
  text
    .replace(/[`*_()|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function textFonts(lines) {
  const fonts = {};
  for (const { text } of lines) {
    const [, label, rest] = LABEL.exec(text) || [];
    if (!label || !/font|typeface|monospace/i.test(label)) continue;
    const value = /`([^`]+)`/.exec(rest)?.[1] ?? rest.replace(/^\s*:/, "").split(/\s[—–-]\s|[.;(]/)[0];
    fonts[fontKind(label)] ??= fontNames(value);
  }
  return withoutEmpty(fonts);
}

/** "- 6px: Buttons, inputs" or "- **Cards:** 12px", under a heading about corners. */
function textRadius(lines) {
  const radius = {};
  for (const { text, heading } of lines) {
    if (!/radius|shape|corner|rounded/.test(heading)) continue;
    const size = pixels(/(\d+)px/.exec(text)?.[0]);
    if (size == null) continue;
    if (/\b(buttons?|controls?)\b/i.test(text)) radius.control ??= size;
    if (/\bcards?\b/i.test(text)) radius.card = Math.max(radius.card ?? 0, size);
  }
  return radius;
}

// --- values
function fontKind(label) {
  if (/code|mono/i.test(label)) return "code";
  return /display|head|title|hero/i.test(label) ? "display" : "body";
}

function fontNames(text) {
  const names = text.split(",").map((name) => name.replace(/["'`]/g, "").trim());
  const usable = names.filter((name) => FONT_NAME.test(name)).slice(0, MAX_FONTS);
  return usable.length ? usable : null;
}

/** Corner sizes for controls and cards; "9999px" there would make a pill of a text field. */
function pixels(text) {
  const [, size, unit] = /^(\d*\.?\d+)(px|rem)?$/.exec(String(text ?? "").trim()) || [];
  if (size == null) return null;
  return Math.min(MAX_RADIUS, Number(size) * (unit === "rem" ? 16 : 1));
}

const withoutEmpty = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value != null));
