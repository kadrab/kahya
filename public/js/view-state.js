import { $ } from "./lib.js";

const NEAR_END = 60;
const saved = {};
const scrollables = () => document.querySelectorAll("[data-scroll]");

/** Keeps scroll position, focus and cursor while the page is redrawn. */
export function captureView() {
  scrollables().forEach((element) => (saved[element.dataset.scroll] = element.scrollTop));
  const active = document.activeElement;
  const key = active?.dataset?.key;
  const log = $("[data-bottom]");
  return {
    focus: key && { key, selection: [active.selectionStart, active.selectionEnd] },
    logTop: log?.scrollTop,
    logAtEnd: !log || log.scrollHeight - log.scrollTop - log.clientHeight < NEAR_END,
  };
}

export function restoreView({ focus, logTop, logAtEnd }, samePage) {
  scrollables().forEach((element) => (element.scrollTop = saved[element.dataset.scroll] || 0));
  const log = $("[data-bottom]");
  if (log?.querySelector(".msg")) log.scrollTop = samePage && !logAtEnd ? logTop : log.scrollHeight;
  restoreFocus(focus || (!samePage && { key: "chat" }));
}

function restoreFocus(focus) {
  const field = focus && $(`#main [data-key="${focus.key}"]`);
  if (!field || $("#dlg").open) return;
  field.focus({ preventScroll: true });
  if (focus.selection) field.setSelectionRange(...focus.selection);
}
