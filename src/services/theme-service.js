import fs from "node:fs";
import { toHex } from "../color.js";
import { UserError } from "../errors.js";
import { clip } from "../text.js";
import { readDesign } from "./design-file.js";
import { APPEARANCES, followed, standardCss, themeCss } from "./theme-css.js";
import { paletteOf } from "./theme-palette.js";

const THEME_KEY = "theme";
const APPEARANCE_KEY = "appearance";
const MAX_NAME = 60;
const MAX_THEMES = 50;
const LABELS = {
  ...{ bg: "background", surface: "cards", sunk: "quiet areas", line: "borders", ink: "text", mute: "quiet text" },
  ...{ accent: "accent", ok: "success", bad: "errors" },
};

const shipped = (id, name, description) => ({
  ...{ id, name, description, own: false },
  source: fs.readFileSync(new URL(`./default-themes/${id}.md`, import.meta.url), "utf8"),
});
const SHIPPED = [
  shipped("ember", "Ember", "Warm paper with a dark menu and an orange accent."),
  shipped("indigo", "Indigo", "Light and precise, with an indigo accent."),
];

/** Its colours are in app.css; here they are only named for the tile that shows it. */
const sketchOfStandard = (bg, surface, line, ink) => ({
  ...{ bg, surface, line, ink, accent: ink, menu: bg, menuText: ink, menuCurrent: line },
});
const STANDARD = {
  ...{ id: "standard", name: "Standard", description: "Neutral; colour only tells workspaces and speakers apart." },
  own: false,
  auto: "auto",
  preview: {
    light: sketchOfStandard("#eff1f6", "#fff", "#d3d8e4", "#20253a"),
    dark: sketchOfStandard("#1b1f2e", "#242a3d", "#3b435c", "#e9ecf5"),
  },
};

/** The themes of the page: the standard one, the ones Kahya ships and the user's own design files. */
export class ThemeService {
  #store;
  #settings;
  #bus;

  constructor({ store, settings, bus }) {
    this.#store = store;
    this.#settings = settings;
    this.#bus = bus;
  }

  list() {
    return [STANDARD, ...this.#designs().map(describe)];
  }

  chosen() {
    const id = this.#settings.get(THEME_KEY);
    return {
      id: this.#design(id) ? id : STANDARD.id,
      appearance: this.#settings.get(APPEARANCE_KEY) || APPEARANCES[0],
    };
  }

  choose({ id, appearance } = {}) {
    if (id != null && id !== STANDARD.id && !this.#design(id)) throw new UserError("Theme not found", 404);
    if (appearance != null && !APPEARANCES.includes(appearance)) throw new UserError("Unknown appearance");
    if (id != null) this.#settings.set(THEME_KEY, id);
    if (appearance != null) this.#settings.set(APPEARANCE_KEY, appearance);
    this.#changed();
  }

  /** Adds a design file as a theme and uses it. */
  add({ name, source } = {}) {
    if (typeof source !== "string" || !source.trim()) throw new UserError("Choose a design file or paste its text");
    if (this.#store.all().length >= MAX_THEMES) throw new UserError("Delete a theme before you add another one");
    const design = readDesign(source);
    const { found } = paletteOf(design);
    if (!found.includes("bg") && !found.includes("accent"))
      throw new UserError(
        "No background or primary colour was found in this file. Name them as #hex, rgb() or hsl(), for example: - **Primary** (#3366ff)",
      );
    const title = clip(String(name || "").trim() || design.name || "My theme", MAX_NAME);
    const id = ownId(this.#store.add(title, source));
    this.choose({ id });
    return describe(this.#design(id));
  }

  remove(id) {
    const theme = this.#design(id);
    if (!theme?.own) throw new UserError("Theme not found", 404);
    this.#store.remove(theme.row);
    if (this.#settings.get(THEME_KEY) === id) this.#settings.delete(THEME_KEY);
    this.#changed();
  }

  /** The style sheet of the chosen theme. */
  css() {
    const { id, appearance } = this.chosen();
    const theme = this.#design(id);
    if (!theme) return standardCss(appearance);
    const design = readDesign(theme.source);
    return themeCss({ ...design, palette: paletteOf(design) }, appearance);
  }

  #designs() {
    const own = this.#store.all().map(({ id, name, source }) => ({ id: ownId(id), row: id, name, source, own: true }));
    return [...SHIPPED, ...own];
  }

  #design(id) {
    return this.#designs().find((theme) => theme.id === id);
  }

  #changed() {
    this.#bus.emit("change", { what: "theme" });
  }
}

const ownId = (row) => `own-${row}`;

function describe({ id, name, description, source, own }) {
  const palette = paletteOf(readDesign(source));
  const preview = {
    light: sketch(palette.light, palette.lightFrame),
    dark: sketch(palette.dark, palette.darkFrame),
  };
  const auto = followed(palette, "auto");
  return { id, name, own, description: description || origin(palette.found), auto, preview };
}

/** Says which colours the file did not name, so that a surprising one can be explained. */
function origin(found) {
  const missing = Object.keys(LABELS).filter((role) => !found.includes(role));
  if (!missing.length) return "Every colour is from the file.";
  return `Not named in the file, so worked out: ${missing.map((role) => LABELS[role]).join(", ")}.`;
}

function sketch(page, frame) {
  const hex = (colors, ...roles) => Object.fromEntries(roles.map((role) => [role, toHex(colors[role])]));
  const menu = frame || page;
  return {
    ...hex(page, "bg", "surface", "line", "ink", "accent"),
    menu: toHex(menu.bg),
    menuText: toHex(menu.ink),
    menuCurrent: toHex(frame ? frame.accent : page.line),
  };
}
