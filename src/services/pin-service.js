import { UserError } from "../errors.js";

const NAME_LENGTH = 40;

/**
 * The user's own order in the menu: under each workspace, the things they pinned and the folders
 * they sorted them into. A pin sits under the workspace its thing belongs to, and only in a folder
 * of that workspace.
 */
export class PinService {
  #store;
  #registry;
  #targets;
  #bus;

  /** @param {object} options  `targets`: what can be pinned, see `pinTargets`. */
  constructor({ store, registry, targets, bus }) {
    this.#store = store;
    this.#registry = registry;
    this.#targets = targets;
    this.#bus = bus;
  }

  /** Folders and pins of every workspace. A pin shows the current name of its thing; `gone` when that no longer exists. */
  list() {
    return { folders: this.#store.folders(), pins: this.#store.pins().map((pin) => this.#current(pin)) };
  }

  /** Pinning something twice gives the pin it already has. */
  pin({ kind, ref, folder_id: folderId = null }) {
    const key = String(ref ?? "");
    const target = this.#targets[kind]?.(key);
    if (!target) throw new UserError("There is nothing to pin here", 404);
    if (!target.workspace) throw new UserError("This belongs to no workspace, so it has no place in the menu");
    const workspace = this.#registry.requireWorkspace(target.workspace);
    const existing = this.#store.pinOf(kind, key);
    if (existing) return existing;
    const folder = this.#folderIn(workspace.id, folderId);
    const id = this.#store.addPin({ workspaceId: workspace.id, folderId: folder, kind, ref: key, title: target.title });
    this.#changed();
    return this.#store.pin(id);
  }

  /** Into a folder of the pin's own workspace, or out of every folder with null. */
  move(id, folderId) {
    const pin = this.#pin(id);
    this.#store.movePin(pin.id, this.#folderIn(pin.workspace_id, folderId));
    this.#changed();
  }

  unpin(id) {
    this.#store.removePin(this.#pin(id).id);
    this.#changed();
  }

  /** With a project, the folder collects the chats that work in it; the menu puts them there. */
  addFolder({ workspace_id: workspaceId, name, project_id: projectId }) {
    const workspace = this.#registry.requireWorkspace(workspaceId);
    const id = this.#store.addFolder(workspace.id, checkName(name), this.#projectIn(workspace.id, projectId));
    this.#changed();
    return { id };
  }

  updateFolder(id, { name, project_id: projectId }) {
    const folder = this.#folder(id);
    this.#store.updateFolder(folder.id, {
      name: name === undefined ? folder.name : checkName(name),
      projectId: projectId === undefined ? folder.project_id : this.#projectIn(folder.workspace_id, projectId),
    });
    this.#changed();
  }

  removeFolder(id) {
    this.#store.removeFolder(this.#folder(id).id);
    this.#changed();
  }

  #current(pin) {
    const target = this.#targets[pin.kind]?.(pin.ref);
    return { ...pin, title: target?.title || pin.title, gone: !target };
  }

  #pin(id) {
    const pin = this.#store.pin(Number(id));
    if (!pin) throw new UserError("Pin not found", 404);
    return pin;
  }

  #folder(id) {
    const folder = this.#store.folder(Number(id));
    if (!folder) throw new UserError("Folder not found", 404);
    return folder;
  }

  #projectIn(workspaceId, projectId) {
    if (projectId == null || projectId === "") return null;
    const project = this.#registry.projects(workspaceId).find((item) => item.id === Number(projectId));
    if (!project)
      throw new UserError("That project belongs to another workspace, so this folder cannot collect it", 403);
    return project.id;
  }

  #folderIn(workspaceId, folderId) {
    if (folderId == null || folderId === "") return null;
    const folder = this.#folder(folderId);
    if (folder.workspace_id !== workspaceId)
      throw new UserError("That folder belongs to another workspace, so this cannot go into it", 403);
    return folder.id;
  }

  #changed() {
    this.#bus.emit("change", { what: "pins" });
  }
}

function checkName(name) {
  const text = String(name ?? "").trim();
  if (!text) throw new UserError("Enter a name for the folder");
  return text.slice(0, NAME_LENGTH);
}
