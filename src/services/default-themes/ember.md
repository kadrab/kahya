---
name: Ember
colors:
  background: "#fcfaf7"
  on-background: "#423d38"
  surface: "#f3f4f6"
  surface-soft: "#edebe9"
  surface-elevated: "#ffffff"
  on-surface-muted: "#797067"
  outline: "#e3e0dd"
  primary: "#fe6e00"
  on-primary: "#ffffff"
  shell-base: "#000000"
  on-shell: "#ffffff"
  success: "#00c758"
  danger: "#fb2c36"
  dark-background: "#413830"
  dark-surface: "#4a423a"
  dark-on-surface: "#fafaf9"
  dark-on-surface-muted: "#b9b3ac"
typography:
  headline-lg:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
  body-md:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
  code-sm:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
components:
  shell-sidebar:
    backgroundColor: "rgba(0, 0, 0, 0.70)"
    textColor: "{colors.on-shell}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.sm}"
  card-panel:
    rounded: "{rounded.lg}"
---

# Ember

A light, warm workspace inside a dark frame. The page reads like paper: an off-white canvas, white cards and thin borders. The menu around it is dark, and orange marks what is active, what can be pressed and what has the focus.

- Keep the neutrals warm; no pure white page and no cool grays.
- Let orange carry state and action. Most surfaces stay neutral.
- Only the frame is dark in the light version.
