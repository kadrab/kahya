import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { contrast, parseColor, toHex } from "../src/color.js";
import { readDesign } from "../src/services/design-file.js";
import { paletteOf } from "../src/services/theme-palette.js";
import { createKahya, startServer } from "./support/kahya.js";

const TOKENS = `---
name: "Harbour"
colors:
  background: "#fcfaf7" # the page
  on-background: "#423d38"
  surface: "#f3f4f6"
  surface-elevated: "#ffffff"
  primary: "#fe6e00"
  on-primary: "#ffffff"
  dark-background: "#413830"
typography:
  body-md:
    fontFamily: "system-ui, sans-serif"
rounded:
  sm: "6px"
  lg: "12px"
components:
  shell-sidebar:
    backgroundColor: "rgba(0, 0, 0, 0.70)"
  button-primary:
    rounded: "{rounded.sm}"
---
# Not this name
- **Primary** (#00ff00): the tokens come first
`;
const PROSE = `# Meadow
## Colors
- **Primary** (#6366F1): Buttons and links
- **Primary Hover** (#4F46E5): Darker
- **Background** (#FAFAFA): Page background
- **Text Primary** (#0A0A0A): Headings
## Typography
- **Body Font**: DM Sans — loaded from the web
## Border Radius
- 6px: Buttons, inputs
- 12px: Preview cards
## Components
- **Buttons**: a shadow on hover (0 4px 12px rgba(1,2,3,0.35))
`;
const colorsOf = (design) => Object.fromEntries(design.colors.map(({ name, color }) => [name, toHex(color.rgb)]));

test("tokens in the front matter are read, and win over the text", () => {
  const design = readDesign(TOKENS);
  assert.equal(design.name, "Harbour");
  assert.equal(colorsOf(design).primary, "#fe6e00");
  assert.deepEqual(design.fonts, { body: ["system-ui", "sans-serif"] });
  assert.deepEqual(design.radius, { control: 6, card: 12 });
  const { light, dark, lightFrame, darkFrame } = paletteOf(design);
  assert.equal(toHex(light.bg), "#fcfaf7");
  assert.equal(toHex(light.surface), "#ffffff", "cards take the elevated surface");
  assert.equal(toHex(dark.bg), "#413830");
  assert.deepEqual([lightFrame.scheme, darkFrame.scheme], ["dark", "dark"]);
});

test("colours, fonts and corners are read from prose, a table and CSS variables", () => {
  const design = readDesign(PROSE);
  assert.deepEqual(colorsOf(design), {
    Primary: "#6366f1",
    "Primary Hover": "#4f46e5",
    Background: "#fafafa",
    "Text Primary": "#0a0a0a",
  });
  assert.deepEqual(
    [design.name, design.fonts, design.radius],
    ["Meadow", { body: ["DM Sans"] }, { control: 6, card: 12 }],
  );
  const { light } = paletteOf(design);
  assert.deepEqual([toHex(light.accent), toHex(light.ink)], ["#6366f1", "#0a0a0a"]);

  const table = readDesign("| Role | Value |\n|---|---|\n| Primary | `#336699` | links |");
  assert.equal(toHex(paletteOf(table).light.accent), "#336699");
  const variables = readDesign("```css\n--color-background: hsl(220 20% 10%);\n--primary: rgb(255, 200, 0);\n```");
  assert.deepEqual(paletteOf(variables).found.sort(), ["accent", "bg"]);
  assert.equal(toHex(paletteOf(variables).dark.bg), "#14181f");
});

test("text can be read in every theme, also when the file asks for too little contrast", async () => {
  const faint = "- **Background** (#777777)\n- **Text** (#7a7a7a)\n- **Muted** (#707070)\n- **Primary** (#ffee00)";
  const shipped = ["ember", "indigo"].map((id) =>
    fs.readFileSync(new URL(`../src/services/default-themes/${id}.md`, import.meta.url), "utf8"),
  );
  for (const source of [TOKENS, PROSE, faint, "- **Primary**: #000", ...shipped]) {
    const { light, dark, lightFrame, darkFrame } = paletteOf(readDesign(source));
    for (const colors of [light, dark, lightFrame, darkFrame].filter(Boolean)) {
      for (const ground of ["bg", "surface"])
        for (const role of ["ink", "mute", "ok", "bad"])
          assert.ok(contrast(colors[role], colors[ground]) >= 4.4, `${role} on ${ground} in ${source.slice(0, 40)}`);
      assert.ok(contrast(colors.onAccent, colors.accent) >= 2.9);
    }
  }
});

test("a design file becomes a theme, is used at once and can be deleted again", async () => {
  const { themes } = await createKahya();
  assert.deepEqual(themes.chosen(), { id: "standard", appearance: "auto" });
  assert.equal(themes.css(), "");
  const added = themes.add({ source: PROSE });
  assert.equal(added.name, "Meadow");
  assert.match(added.description, /worked out: .*borders/);
  assert.equal(themes.chosen().id, added.id);
  assert.match(themes.css(), /prefers-color-scheme: dark/);
  themes.choose({ appearance: "dark" });
  assert.doesNotMatch(themes.css(), /prefers-color-scheme|color-scheme: light/);

  themes.remove(added.id);
  assert.deepEqual(themes.chosen(), { id: "standard", appearance: "dark" });
  assert.equal(themes.css(), ":root { color-scheme: dark; }\n");
  assert.throws(() => themes.remove("ember"), /not found/, "a shipped theme stays");
  assert.throws(() => themes.choose({ id: "own-99" }), /not found/);
  assert.throws(() => themes.choose({ appearance: "x" }), /Unknown/);
  assert.throws(() => themes.add({ source: "# Only words" }), /No background or primary colour/);
  assert.throws(() => themes.add({ source: "x".repeat(200_001) }), /too large/);
});

test("a dark design stays dark until the light version is asked for", async () => {
  const { themes } = await createKahya();
  assert.equal(themes.add({ source: "- **Canvas** (#0f1a14)\n- **Accent** (#ffd24a)" }).auto, "dark");
  assert.doesNotMatch(themes.css(), /color-scheme: light/);
  themes.choose({ appearance: "light" });
  assert.doesNotMatch(themes.css(), /color-scheme: dark/);
});

test("nothing of a design file but colours, font names and sizes reaches the style sheet", async () => {
  const { themes } = await createKahya();
  themes.add({
    name: "</style><script>",
    source: `---
colors:
  primary: "#123456; } body { display: none"
  background: "url(https://evil.example/a.png) #ffffff"
typography:
  body-md:
    fontFamily: "Good Font, x\\"; } @import url(//evil.example), a}b"
rounded:
  lg: "9999px"
---
- **Code Font**: a;b{}`,
  });
  const css = themes.css();
  assert.doesNotMatch(css, /evil|import|url|display: none|script/);
  assert.match(css, /--font: "Good Font", "Schibsted Grotesk"/);
  assert.match(css, /--accent: #123456;/);
  assert.match(css, /--r-card: 20px;/);
});

test("the tile of the standard theme shows the colours of app.css", async () => {
  const { themes } = await createKahya();
  const css = fs.readFileSync(new URL("../public/app.css", import.meta.url), "utf8");
  const { light, dark } = themes.list()[0].preview;
  for (const role of ["bg", "surface", "line", "ink"])
    assert.ok(css.includes(`--${role}: light-dark(${light[role]}, ${dark[role]})`), role);
});

test("the style sheet needs the token of the page like everything else", async (t) => {
  const { config, themes } = await startServer(t);
  const url = `http://127.0.0.1:${config.port}/theme.css`;
  assert.equal((await fetch(url)).status, 401);
  themes.choose({ id: "ember" });
  const reply = await fetch(url, { headers: { cookie: `kahya=${config.uiToken}` } });
  assert.match(reply.headers.get("content-type"), /text\/css/);
  assert.match(await reply.text(), /#nav \{ color-scheme: dark;/);
});

test("colours are read in every common notation", () => {
  const hex = (text) => toHex(parseColor(text).rgb);
  assert.deepEqual(["#abc", "#aabbcc80", "rgb(170 187 204 / 50%)", "hsl(210, 25%, 73.3%)"].map(hex), [
    ...["#aabbcc", "#aabbcc", "#aabbcc", "#aabbcc"],
  ]);
  assert.equal(parseColor("rgba(0, 0, 0, 0.7)").alpha, 0.7);
  assert.equal(parseColor("#12"), null);
});
