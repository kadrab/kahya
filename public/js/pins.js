import { h, api, app, act, icon, toast } from "./lib.js";
import { draggable, tool } from "./tree.js";

/** What can be pinned: where its page is and which icon stands for it. */
const KINDS = {
  task: { icon: "tasks", href: (pin) => `#/tasks/${pin.ref}` },
  card: { icon: "lanes", href: (pin) => `#/board/${pin.workspace_id}/${pin.ref}` },
  chat: { icon: "clock", href: (pin) => `#/history/${pin.ref}` },
  telegram: { icon: "plane", href: (pin) => `#/messaging/${pin.ref}` },
};

export const pinOf = (kind, ref) => app.state.pins.pins.find((pin) => pin.kind === kind && pin.ref === String(ref));

/** A menu entry that pins a thing under its workspace, or takes it out again. */
export function pinAction(kind, ref) {
  const pin = pinOf(kind, ref);
  if (pin) return ["Unpin from the menu", act(() => unpin(pin))];
  return [
    "Pin to the menu",
    act(async () => {
      await api("/pins", { kind, ref: String(ref) });
      toast("Pinned under its workspace in the menu. Drag it into a folder there.");
      await app.refresh();
    }),
  ];
}

/** The same as a button, for a page without a menu. */
export function pinButton(kind, ref) {
  const [, onclick] = pinAction(kind, ref);
  return h("button", { onclick }, pinOf(kind, ref) ? "Unpin" : "Pin");
}

async function unpin(pin) {
  await api("/pins/" + pin.id, undefined, "DELETE");
  await app.refresh();
}

/** A pinned thing in the menu: a row with its link and a button that unpins it. */
export function pinRow(pin) {
  const kind = KINDS[pin.kind];
  if (!kind) return null;
  const href = kind.href(pin);
  return h(
    `.nav-row.nav-pin${pin.gone ? ".gone" : ""}`,
    { ...draggable("pins", pin), "aria-current": location.hash === href && "page" },
    h("span.nav-gap", {}, icon(kind.icon)),
    h(
      "a.grow",
      { href, title: pin.gone ? `${pin.title} (no longer there)` : pin.title },
      h("span.grow", {}, pin.title),
    ),
    tool(
      `Unpin ${pin.title}`,
      "close",
      act(() => unpin(pin)),
    ),
  );
}
