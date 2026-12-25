# Contributing

Code quality matters here. The points below are rules, not suggestions.

## The one product rule

An account only does work for its own workspace. Limits and errors do not change that, and there is no switching between accounts. Code enforces the boundary (`TaskService`, `callers.js`, database constraints), never a prompt alone.

## Layers

`http`, `mcp`, `scripting`, `cli` → `tools` → `services` → `store`, `runtime`, `engines`. Dependencies only point in this direction.

- **engines/**: one file per CLI. The contract is in `engine.js`.
- **services/**: business rules. They do not talk to Docker directly. SQL belongs in `store/`, except for `Registry`, `ClientService` and `EngineCatalog`, which own their tables.
- **store/**: SQL. Append schema changes to `migrations.js` as a new version; never edit a released one.
- **tools/**: what a coordinator can do, each as a name, a zod input and a function bound to a `Caller`. Add a capability here, once.
- **http/, mcp/, scripting/**: translation only, no business rules. `mcp` offers the tools as MCP tools, `scripting` as a typed API for scripts.
- **runtime/**: everything that runs outside our own logic: Docker, git, the script sandbox, the search model, the Telegram Bot API.
- **cli/**: the `kahya` command. It talks to the server over HTTP like any other client.
- **desktop/**: the window around the server for macOS, Windows and Linux. It starts the server as a process of its own and knows nothing of its insides.
- **services/index.js**: the only place where objects are wired together.

## Code rules

- One responsibility per class and module. Split a file when it takes on a second job.
- Add a CLI by adding an adapter. Never branch on `engine === "claude"` in services or in the UI; describe the difference with an adapter field.
- Pass dependencies through the constructor.
- Answer permission questions through the `Caller` contract (`userCaller`, `ClientCaller`, `CoordinatorTurn`).
- Throw `UserError` for anything the user should read. Do not swallow unexpected errors.
- Treat agent output, reports, names agents give their tasks, the agent's git settings, scripts from a coordinator, whatever is written in a Telegram chat, what a coordinator or a guest writes on a card and the files in a task's copy as untrusted data.
- The audit log holds what was said, never code or diffs, and its rows are only added.
- Comments explain why, not what.

## Before you open a pull request

`make lint` and `make test` must pass. New behaviour comes with a test. If you touch the workspace boundary, also test that the forbidden case is rejected.

## Trying it without an account

`dev/fake-model.js` is an OpenAI-compatible model with a fixed script. It expects a workspace named `Workspace 1` and a project with an `add.js` file. Run it next to a separate instance:

```bash
node dev/fake-model.js
```

```bash
KAHYA_HOME=/tmp/kahya-dev KAHYA_PORT=4790 KAHYA_PREFIX=kahya-dev npm start
```

Then add an OpenCode account with the local model address `http://localhost:4811/v1` and choose the model `local/fake`.

`dev/fake-telegram.js` is a Telegram Bot API with one group in which a person and a test bot write every few seconds. Start it, add `KAHYA_TELEGRAM_API=http://localhost:4812` to the instance above, and connect a chat with the token `42:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` and the chat id `-1001`.

```bash
node dev/fake-telegram.js
```
