import { h, api, act } from "./lib.js";

/** The computer's own folder window; only the desktop app can open it, a browser never tells a page the path. */
const systemPicker = window.kahyaDesktop?.chooseFolder;

/** A path that is typed or chosen, as a field for `form()`. */
export function folderField(label, hint) {
  const path = h("input", { required: true, placeholder: "~/code/project", "aria-label": label });
  const list = h(".folder-list", { hidden: true });

  const choose = (folder) => {
    path.value = folder;
    path.scrollLeft = path.scrollWidth; // the end of a long path says which folder it is
  };
  const show = async (folder) => {
    const { path: here, parent, folders } = await api("/folders?" + new URLSearchParams({ path: folder }));
    const row = (name, target) => h("button", { type: "button", onclick: act(() => open(target)) }, name);
    list.replaceChildren(
      ...[
        parent && row("↑ Up", parent),
        ...folders.map((name) => row(name, `${here}/${name}`)),
        !folders.length && h("p.mute", {}, "No folders in here."),
      ].filter(Boolean),
    );
    list.hidden = false;
    list.scrollTop = 0;
    return { here, isHome: !parent };
  };
  const open = async (folder) => {
    const { here, isHome } = await show(folder);
    choose(isHome ? "" : here); // the home folder itself cannot be a project
  };
  const browse = async () => {
    if (systemPicker) {
      const chosen = await systemPicker();
      if (chosen) choose(chosen);
    } else if (!list.hidden) list.hidden = true;
    else await open(path.value.trim()).catch(() => open("")); // what was typed so far may not be a folder
  };

  const field = h(
    "fieldset.folder-field",
    {},
    h("legend", {}, label),
    h(".folder-path", {}, path, h("button", { type: "button", onclick: act(browse) }, "Browse…")),
    list,
    hint && h("small", {}, hint),
  );
  Object.defineProperty(field, "value", { get: () => path.value });
  return field;
}
