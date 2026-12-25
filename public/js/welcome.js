import { h, api, app, act, go, accountsIn, projectsIn } from "./lib.js";
import { newAccount, newClient, newProject, newWorkspace } from "./dialogs.js";

/** Empty chat: shows the next setup step, or an example task once setup is done. */
export function welcome(areas, canChat) {
  const ready = areas.find((area) => accountsIn(area.id).length && projectsIn(area.id).length);
  return ready && canChat ? example(ready) : setup(areas);
}

const example = (area) =>
  h(
    ".welcome",
    {},
    h("h1", {}, "What should be done?"),
    h("p.mute", {}, `For example: “Fix the failing tests in ${projectsIn(area.id)[0].name} for ${area.name}.”`),
  );

function setup(areas) {
  const [first] = areas;
  const steps = [
    {
      title: "Create a workspace",
      text: "One for each client, team or personal topic.",
      done: !!first,
      action: ["Add workspace", newWorkspace],
    },
    {
      title: "Add a folder",
      text: "Only accounts in that workspace can see it.",
      done: areas.some((area) => projectsIn(area.id).length),
      blocked: !first,
      action: ["Add folder", () => newProject(first)],
    },
    {
      title: "Add a worker account",
      text: "Claude, Codex, DeepSeek, Kimi, Grok, OpenCode or a CLI you define.",
      done: areas.some((area) => accountsIn(area.id).length),
      blocked: !first,
      action: ["Add account", () => newAccount(first)],
    },
    {
      title: "Connect your own CLI",
      text: "Optional. Hand out tasks from Claude or Codex in your terminal.",
      action: ["Connect a CLI", () => (go("#/connections"), newClient())],
    },
  ];
  const next = steps.find((step) => !step.done);
  return h(
    ".welcome",
    {},
    imageNotice(),
    h("h1", {}, "Set up Kahya"),
    h("p.mute", {}, "After the first three steps you can start sending tasks."),
    h(
      "ol.steps",
      {},
      steps.map((step) => stepItem(step, step === next)),
    ),
  );
}

/** Every account runs in a container made from one image. Without it nothing starts, so it is asked for first. */
function imageNotice() {
  const { state, log = [], error } = app.state.image;
  if (state === "present") return null;
  const build = act(() => api("/image/build", {}));
  const notes = {
    unknown: "Docker does not answer. Start Docker, and Kahya goes on from here.",
    missing:
      "The agent image is not built yet. It holds the CLIs your accounts run, and is built once; that takes a few minutes.",
    building: "Building the agent image. You can go on setting up in the meantime.",
    failed: `The agent image was not built: ${error}`,
  };
  return h(
    "section.approve.image-notice",
    {},
    h("p", {}, h("strong", {}, state === "building" ? "Building… " : "One thing first. "), notes[state]),
    log.length > 0 && h("pre", {}, log.join("\n")),
    ["missing", "failed"].includes(state) &&
      h("button.main", { onclick: build }, state === "failed" ? "Try again" : "Build the image"),
  );
}

function stepItem({ title, text, done, blocked, action: [label, onclick] }, isNext) {
  return h(
    done ? "li.done" : "li",
    {},
    h(".grow", {}, h("strong", {}, title), h("p.mute", {}, text)),
    done
      ? h("span.status.ok", {}, "Done")
      : h(isNext ? "button.main" : "button", { onclick, disabled: !!blocked }, label),
  );
}
