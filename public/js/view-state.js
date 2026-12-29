import { $ } from "./lib.js";
import { atEnd } from "./steps.js";

const NEAR_END = 60;
const END = "end"; // of a [data-follow] element: it stays at its newest line
const saved = {};
const scrollables = () => document.querySelectorAll("[data-scroll]");

/** Keeps scroll position, focus and cursor while the page is redrawn. */
export function captureView() {
  scrollables().forEach((element) => {
    const { scroll, follow } = element.dataset;
    saved[scroll] = follow !== undefined && atEnd(element) ? END : element.scrollTop;
  });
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
  scrollables().forEach((element) => {
    const { scroll, follow } = element.dataset;
    const top = saved[scroll] ?? (follow !== undefined ? END : 0);
    element.scrollTop = top === END ? element.scrollHeight : top;
  });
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
