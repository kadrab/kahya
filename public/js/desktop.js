import { h, app, act } from "./lib.js";

/** The app around the page, when Kahya runs as a desktop app; a browser has none. */
const desktop = window.kahyaDesktop;
let update = null;

if (desktop) {
  desktop.updateState().then((state) => {
    update = state;
    app.render();
  });
  desktop.onUpdateChange((state) => {
    update = state;
    app.render();
  });
}

const STEPS = {
  available: (state) => [`Version ${state.version} is out`, "Download", () => desktop.downloadUpdate()],
  downloading: (state) => [`Downloading ${state.version}, ${state.percent ?? 0}%`],
  ready: (state) => [`Version ${state.version} is ready`, "Restart to update", () => desktop.installUpdate()],
  manual: (state) => [`Version ${state.version} is out`, "Get it", () => desktop.openDownload()],
  checking: () => ["Looking for updates…"],
  error: (state) => [`Update failed: ${state.message}`, "Try again", () => desktop.checkForUpdate()],
};

/** The line at the foot of the menu that says which version runs, and offers the next one. Empty in a browser. */
export function updateLine() {
  if (!desktop || !update) return [];
  const [text, label, action] = STEPS[update.state]?.(update) || [
    `Kahya ${update.current}`,
    "Check for updates",
    () => desktop.checkForUpdate(),
  ];
  return [
    h(
      ".nav-update",
      {},
      h("span.grow.mute", {}, text),
      label && h(update.state === "ready" ? "button.main" : "button", { onclick: act(action) }, label),
    ),
  ];
}
