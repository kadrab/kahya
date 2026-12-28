import { h } from "./lib.js";

const KEY = "kahya-layout";
const STEP = 24;
const root = document.documentElement;

/** Panes the user can resize. `grows`: the direction of a drag that makes the pane wider. */
const PANES = {
  nav: { label: "menu", min: 190, max: 420, initial: 256, grows: 1 },
  list: { label: "list", min: 240, max: 640, initial: 330, grows: 1 },
  rail: { label: "side panel", min: 320, max: 1100, initial: 440, grows: -1 },
};

const layout = { widths: {}, railHidden: false, railWide: false, agentOrder: [], closedAreas: [], ...read() };

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}

const save = () => localStorage.setItem(KEY, JSON.stringify(layout));
const widthOf = (name) => layout.widths[name] ?? PANES[name].initial;

function setWidth(name, width) {
  const { min, max } = PANES[name];
  layout.widths[name] = Math.round(Math.min(max, Math.max(min, width)));
  root.style.setProperty(`--pane-${name}`, `${layout.widths[name]}px`);
  save();
}

/** Puts the saved widths in place; call once when the page loads. */
export function applyLayout() {
  for (const name of Object.keys(layout.widths)) if (PANES[name]) setWidth(name, layout.widths[name]);
}

/** A choice about the layout other than a width, for example on which side the side panel is. */
export const layoutOption = (name) => layout[name];
export function setLayoutOption(name, value) {
  layout[name] = value;
  save();
}

/**
 * The bar between a pane and its neighbour: drag it, use the arrow keys, or double-click to reset.
 * `mirrored`: the pane sits on the other side than usual, so a drag works the other way round.
 */
export function splitter(name, mirrored = false) {
  const pane = PANES[name];
  const grows = pane.grows * (mirrored ? -1 : 1);
  const side = grows > 0 ? "left" : "right";
  // What is on the screen, which a small window keeps below the saved width.
  const shownWidth = (bar) => parseFloat(getComputedStyle(bar)[side]) || widthOf(name);
  const drag = (down) => {
    down.preventDefault();
    const bar = down.currentTarget;
    const start = shownWidth(bar);
    const move = (event) => setWidth(name, start + (event.clientX - down.clientX) * grows);
    const stop = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", stop);
      root.classList.remove("resizing");
      bar.classList.remove("dragged");
    };
    // On the window, so the drag survives a redraw of the page.
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
    root.classList.add("resizing");
    bar.classList.add("dragged");
  };
  const nudge = (event) => {
    const direction = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    setWidth(name, shownWidth(event.currentTarget) + direction * grows * STEP);
  };
  return h(`.splitter.at-${name}${mirrored ? ".mirrored" : ""}`, {
    role: "separator",
    tabindex: 0,
    "aria-orientation": "vertical",
    "aria-label": `Resize the ${pane.label}`,
    title: "Drag to resize. Double-click to reset.",
    onpointerdown: drag,
    onkeydown: nudge,
    ondblclick: () => {
      delete layout.widths[name];
      root.style.removeProperty(`--pane-${name}`);
      save();
    },
  });
}

/**
 * Lets the user drag the items of a container into their own order, kept under `optionName`.
 * @returns {(id: string) => object} Attributes for an item.
 */
export function reorderable(optionName, onChange) {
  let dragged = null;
  const drop = (target) => {
    if (!dragged || dragged === target) return;
    const order = layout[optionName].filter((id) => id !== dragged);
    const at = order.indexOf(target);
    order.splice(at < 0 ? order.length : at, 0, dragged);
    setLayoutOption(optionName, order);
    onChange();
  };
  return (id) => ({
    draggable: "true",
    ondragstart: (event) => {
      dragged = id;
      event.dataTransfer.effectAllowed = "move";
      event.currentTarget.classList.add("dragging");
    },
    ondragend: (event) => event.currentTarget.classList.remove("dragging"),
    ondragover: (event) => event.preventDefault(),
    ondrop: (event) => {
      event.preventDefault();
      drop(id);
    },
  });
}

/** Sorts by the saved order; what the user never moved keeps its place at the end. */
export function inSavedOrder(optionName, items) {
  const order = layout[optionName];
  const known = items.map((item) => item.id);
  if (known.some((id) => !order.includes(id)))
    layout[optionName] = [...order.filter((id) => known.includes(id)), ...known.filter((id) => !order.includes(id))];
  const place = (item) => layout[optionName].indexOf(item.id);
  return [...items].sort((a, b) => place(a) - place(b));
}
