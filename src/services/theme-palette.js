import { contrast, fromHsl, isDark, legible, mix, opposite, toHsl } from "../color.js";

const WHITE = [255, 255, 255];
const TEXT_CONTRAST = 4.5;
const SHAPE_CONTRAST = 3; // WCAG for controls and large text; also the text of a filled button

/** The names designs give to each colour the interface needs, the most telling one first. */
const ROLES = {
  bg: ["background", "canvas", "page-background", "bg", "page", "base"],
  surface: ["surface-elevated", "elevated", "card", "panel", "surface", "surface-container"],
  sunk: ["surface-soft", "surface-muted", "surface-alt", "muted-surface", "background-alt", "bg-alt", "surface-subtle"],
  line: ["border", "outline", "divider", "hairline", "line", "border-subtle"],
  ink: ["on-background", "text-primary", "foreground", "primary-text", "text", "on-surface", "ink", "body-text"],
  mute: ["on-surface-muted", "text-secondary", "muted-foreground", "secondary-text", "text-muted", "muted", "neutral"],
  accent: ["primary", "accent", "brand", "primary-accent", "cta", "interactive"],
  onAccent: ["on-primary", "primary-foreground", "on-accent", "accent-foreground"],
  ok: ["success", "positive"],
  bad: ["danger", "error", "destructive", "negative"],
};
/** When no name fits, what a design says a colour is for. */
const PURPOSES = {
  bg: /\b(page|main|app) (background|canvas)\b/,
  ink: /\b(headings?|body (text|copy)|primary text)\b/,
  accent: /\b(ctas?|call to action|primary (action|button)s?)\b/,
};
/** Parts that make a longer name mean something else: "primary hover" is not the primary colour. */
const OTHER = /^(on|status|hover|focus|active|disabled|secondary|tertiary|inverse|strong|dark|light)$/;
const NOT_ACCENT = /^(text|bg|background|surface|border)$/;

/**
 * The colours of the interface in a light and a dark version, from what a design file names.
 * What it leaves out is worked out from the colours it has, and text is moved towards black or
 * white where it would be too faint to read. `own` is the version the file describes, and `found`
 * lists the roles it named itself.
 */
export function paletteOf(design) {
  const named = { plain: rolesOf(design.colors, false), dark: rolesOf(design.colors, true) };
  const own = named.plain.bg && isDark(named.plain.bg) ? "dark" : "light";
  const shared = pick(named.plain, ["accent", "onAccent", "ok", "bad"]);
  const other = { ...shared, ...(own === "light" ? named.dark : {}) };
  const seed = named.plain.bg || named.plain.ink || named.plain.accent || WHITE;
  const tint = toHsl(named.plain.ink && toHsl(named.plain.ink)[1] > toHsl(seed)[1] ? named.plain.ink : seed);
  const schemes = {
    [own]: complete(named.plain, own, tint),
    [own === "light" ? "dark" : "light"]: complete(other, own === "light" ? "dark" : "light", tint),
  };
  return { ...schemes, ...frames(design.shell, schemes, own, shared, tint), own, found: Object.keys(named.plain) };
}

/**
 * A dark frame stays dark around a light and a dark page. A light frame belongs to the light page
 * only; the dark one has none.
 */
function frames(shell, schemes, own, shared, tint) {
  if (!shell) return {};
  const frameOn = (page) => {
    const bg = mix(schemes[page].bg, shell.background.rgb, shell.background.alpha);
    const ink = shell.text?.rgb;
    return complete({ ...shared, bg, ...(ink && { ink }) }, isDark(bg) ? "dark" : "light", tint);
  };
  const frame = frameOn(own);
  if (!isDark(frame.bg)) return own === "light" ? { lightFrame: frame } : {};
  return { lightFrame: frameOn("light"), darkFrame: frameOn("dark") };
}

function rolesOf(colors, dark) {
  const candidates = colors
    .map(({ name, note, color, ...entry }) => {
      const words = name
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      const rest = words.filter((word) => word !== "dark");
      // "Dark navy" is a colour of a light design; "dark background" is one of its dark version.
      const forDark =
        entry.dark || (rest.length < words.length && Object.values(ROLES).flat().includes(rest.join("-")));
      return { words: forDark ? rest : words, note: note.toLowerCase(), rgb: color.rgb, forDark };
    })
    .filter((candidate) => candidate.forDark === dark);
  const roles = {};
  for (const role of Object.keys(ROLES)) {
    const match = byName(candidates, role) || byEnding(candidates, role) || byPurpose(candidates, role);
    if (match) roles[role] = match.rgb;
  }
  return roles;
}

function byName(candidates, role) {
  for (const alias of ROLES[role]) {
    const match = candidates.find(({ words }) => words.join("-") === alias);
    if (match) return match;
  }
}

function byEnding(candidates, role) {
  const usable = candidates.filter(
    ({ words }) => !words.some((word) => OTHER.test(word) || (role === "accent" && NOT_ACCENT.test(word))),
  );
  for (const alias of ROLES[role]) {
    const match = usable.find(({ words }) => words.join("-").endsWith("-" + alias));
    if (match) return match;
  }
}

const byPurpose = (candidates, role) =>
  PURPOSES[role] &&
  candidates.find(({ words, note }) => !words.some((word) => OTHER.test(word)) && PURPOSES[role].test(note));

const pick = (object, keys) => Object.fromEntries(keys.filter((key) => object[key]).map((key) => [key, object[key]]));

const HUES = { ok: 150, bad: 4 };

/** Fills what is missing and makes sure that everything that is read can be read. */
function complete(given, scheme, [hue, saturation]) {
  const dark = scheme === "dark";
  const neutral = (lightness) => fromHsl([hue, Math.min(saturation, 0.18), lightness]);
  const bg = given.bg || neutral(dark ? 0.12 : 0.97);
  const ink = given.ink || neutral(dark ? 0.94 : 0.14);
  const surface = given.surface || mix(bg, WHITE, dark ? 0.06 : 0.7);
  const sunk = given.sunk || mix(bg, ink, dark ? 0.12 : 0.07);
  const grounds = [bg, surface, sunk];
  const readable = (color) => legible(color, grounds, TEXT_CONTRAST);
  const accent = accentOn(bg, readable(ink), given.accent);
  const onAccent = textOn(accent, given.onAccent);
  const fill = legible(accent, [onAccent], SHAPE_CONTRAST);
  const signal = (role) => readable(given[role] || fromHsl([HUES[role], 0.5, dark ? 0.7 : 0.35]));
  const [ok, bad] = [signal("ok"), signal("bad")];
  return {
    ...{ scheme, bg, surface, sunk, ok, bad, onAccent },
    ink: readable(ink),
    mute: readable(given.mute || mix(ink, bg, 0.35)),
    line: given.line || mix(bg, ink, 0.18),
    accent: fill,
    focus: legible(accent, grounds, SHAPE_CONTRAST),
    add: mix(surface, ok, 0.18),
    del: mix(surface, bad, 0.18),
    term: fromHsl([hue, Math.min(saturation, 0.25), 0.11]),
  };
}

/** A black accent would vanish on a dark page, so a grey one gives way to the text colour there. */
function accentOn(bg, ink, accent) {
  if (!accent) return ink;
  return contrast(accent, bg) < 2 && toHsl(accent)[1] < 0.2 ? ink : accent;
}

/** The text a design wants on its accent, when that can work at all; otherwise white or black. */
function textOn(accent, wanted) {
  if (wanted && contrast(wanted, accent) >= 2) return wanted;
  return contrast(WHITE, accent) >= SHAPE_CONTRAST ? WHITE : opposite(accent);
}
