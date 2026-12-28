import { mix, toHex } from "../color.js";

const VARIABLES = {
  ...{ bg: "bg", surface: "surface", sunk: "sunk", line: "line", ink: "ink", mute: "mute", ok: "ok", bad: "bad" },
  ...{ add: "add", del: "del", accent: "accent", onAccent: "on-accent", focus: "focus", term: "term" },
};
const GENERIC_FONTS = new Set(
  "serif sans-serif monospace system-ui ui-serif ui-sans-serif ui-monospace ui-rounded -apple-system".split(" "),
);
const TEXT_FALLBACK = '"Schibsted Grotesk", system-ui, sans-serif';
const CODE_FALLBACK = "ui-monospace, Menlo, monospace";

export const APPEARANCES = ["auto", "light", "dark"];

/** The style sheet of the standard theme: its colours are in app.css, only the version is chosen. */
export const standardCss = (appearance) => (appearance === "auto" ? "" : `:root { color-scheme: ${appearance}; }\n`);

/** The style sheet that lays a theme over app.css. It holds colours, font names and sizes, nothing else of the file. */
export function themeCss({ palette, fonts, radius }, chosen) {
  const appearance = followed(palette, chosen);
  const rules = (scheme) => schemeRules(palette[scheme], palette[`${scheme}Frame`]);
  const shapes = `:root {${shapeVariables(fonts, radius)} }\n`;
  if (appearance !== "auto") return shapes + rules(appearance);
  return `${shapes}${rules("light")}@media (prefers-color-scheme: dark) {\n${rules("dark")}}\n`;
}

/** A dark design stays dark when nobody asked for its light version: that one is Kahya's guess, not the design. */
export const followed = (palette, appearance) =>
  appearance === "auto" && palette.own === "dark" ? "dark" : appearance;

const schemeRules = (page, frame) => block(":root", page) + (frame ? frameRules(frame) : "");

function block(selector, colors) {
  const values = Object.entries(VARIABLES).map(([role, name]) => ` --${name}: ${toHex(colors[role])};`);
  return `${selector} { color-scheme: ${colors.scheme};${values.join("")} }\n`;
}

/** In a frame of its own the current page is a filled row; everything in the row then has the colour of its text. */
function frameRules(frame) {
  const { accent, onAccent } = frame;
  const row = {
    ...{ surface: accent, line: accent, ink: onAccent, mute: onAccent, ok: onAccent, bad: onAccent },
    ...{ accent: onAccent, onAccent: accent, focus: onAccent, sunk: mix(accent, onAccent, 0.2) },
  };
  return block("#nav", frame) + block("#nav [aria-current]", { ...frame, ...row });
}

function shapeVariables(fonts, radius) {
  const variables = {
    font: fonts.body && fontList(fonts.body, TEXT_FALLBACK),
    "font-display": fonts.display && fontList(fonts.display, TEXT_FALLBACK),
    "font-code": fonts.code && fontList(fonts.code, CODE_FALLBACK),
    "r-control": radius.control != null && `${radius.control}px`,
    "r-card": radius.card != null && `${radius.card}px`,
  };
  return Object.entries(variables)
    .filter(([, value]) => value)
    .map(([name, value]) => ` --${name}: ${value};`)
    .join("");
}

const fontList = (names, fallback) =>
  [...names.map((name) => (GENERIC_FONTS.has(name) ? name : `"${name}"`)), fallback].join(", ");
