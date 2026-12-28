// Colours as [red, green, blue], each 0-255. Whatever is written into a style sheet goes through `toHex`.

const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];
const STEP = 0.04;

/** A colour as people write it: #rgb, #rrggbb(aa), rgb(), rgba(), hsl() or hsla(). */
export const COLOR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z])|(?:rgb|hsl)a?\([\d\s.,%/a-z]{5,60}\)/i;

const clamp = (value, max) => Math.min(max, Math.max(0, value));

/** `{ rgb, alpha }`, or null when the text is not a colour. */
export function parseColor(text) {
  const found = COLOR.exec(String(text ?? ""))?.[0].toLowerCase();
  if (!found) return null;
  return found.startsWith("#") ? fromHex(found.slice(1)) : fromFunction(found);
}

function fromHex(digits) {
  const full = digits.length < 6 ? [...digits].map((digit) => digit + digit).join("") : digits;
  const [red, green, blue, alpha = 255] = full.match(/../g).map((pair) => parseInt(pair, 16));
  return { rgb: [red, green, blue], alpha: alpha / 255 };
}

function fromFunction(text) {
  const parts = text.match(/-?\d*\.?\d+%?/g) || [];
  if (parts.length < 3) return null;
  const [first, second, third] = parts.map(parseFloat);
  const alpha = parts[3] ? clamp(parseFloat(parts[3]) / (parts[3].endsWith("%") ? 100 : 1), 1) : 1;
  if (text.startsWith("hsl"))
    return { rgb: fromHsl([first, clamp(second, 100) / 100, clamp(third, 100) / 100]), alpha };
  const scale = parts[0].endsWith("%") ? 2.55 : 1;
  return { rgb: [first, second, third].map((value) => clamp(value * scale, 255)), alpha };
}

export const toHex = (rgb) =>
  "#" + rgb.map((value) => Math.round(clamp(value, 255)).toString(16).padStart(2, "0")).join("");

/** `share` of `b` (0-1) mixed into `a`. */
export const mix = (a, b, share) => a.map((value, i) => value + (b[i] - value) * share);

export function toHsl(rgb) {
  const [red, green, blue] = rgb.map((value) => value / 255);
  const max = Math.max(red, green, blue);
  const spread = max - Math.min(red, green, blue);
  const lightness = max - spread / 2;
  if (!spread) return [0, 0, lightness];
  const sector =
    max === red ? (green - blue) / spread : max === green ? 2 + (blue - red) / spread : 4 + (red - green) / spread;
  return [(sector * 60 + 360) % 360, spread / (1 - Math.abs(2 * lightness - 1)), lightness];
}

export function fromHsl([hue, saturation, lightness]) {
  const reach = saturation * Math.min(lightness, 1 - lightness);
  const channel = (offset) => {
    const place = (offset + (((hue % 360) + 360) % 360) / 30) % 12;
    return 255 * (lightness - reach * Math.max(-1, Math.min(place - 3, 9 - place, 1)));
  };
  return [channel(0), channel(8), channel(4)];
}

function luminance(rgb) {
  const [red, green, blue] = rgb.map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** Contrast as WCAG counts it, from 1 to 21. */
export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

export const isDark = (rgb) => contrast(rgb, WHITE) > contrast(rgb, BLACK);
export const opposite = (rgb) => (isDark(rgb) ? WHITE : BLACK);

/** `color`, moved towards black or white only as far as it takes to reach `least` on every background. */
export function legible(color, backgrounds, least) {
  const reaches = (candidate) => backgrounds.every((background) => contrast(candidate, background) >= least);
  const end = opposite(backgrounds[0]);
  for (let share = 0; share < 1; share += STEP) {
    const candidate = mix(color, end, share);
    if (reaches(candidate)) return candidate;
  }
  return end;
}
