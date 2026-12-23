# Kahya

Run several AI coding CLIs side by side, each account in its own Docker container, and send every task to the account that is allowed to do it.

If you use separate Claude, Codex or other accounts for different clients, teams or personal projects, Kahya keeps them apart. You group accounts and project folders into **workspaces**. A task for Workspace 1 only ever reaches Workspace 1 accounts, and those accounts only ever see Workspace 1 folders.

_Kahya_ is the Turkish word for a steward: someone who hands out the work and asks for a report.

![Chat view](docs/screenshots/chat.jpg)

## What it does

- **Hard separation.** Accounts never do work for another workspace, not even when a usage limit is reached. The server and the database enforce this, not a prompt.
- **Drive it from your own CLI.** Connect Claude Code, Codex, OpenCode, Kimi or Grok over MCP and delegate from your terminal, or use the web UI.
- **Your subscriptions.** You sign in through each CLI's own login screen. Kahya never asks for an API key and never reads the credentials.
- **Limited network.** Containers only reach their AI provider, package registries and hosts you allow.
- **Safe changes.** Agents work on a copy. You review the diff, apply it yourself and can undo it; nothing is committed for you.
- **Independent checks.** Kahya can run your test command after the agent, and a second account can review the changes.
- **Full history.** Every prompt, output, report, token count and diff is kept on your computer.
- **Skills.** Reusable instructions, shared or limited to one workspace, installed only for the task that needs them.

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) (running), [Node.js](https://nodejs.org) 22 or newer, and git.

With make:

```bash
make
```

With npm:

```bash
npm ci && npm run up
```

Both install the dependencies, build the agent image if it is missing and start the app. The first build takes several minutes and about 4.3 GB of disk space. Then open the link printed in the terminal; it contains your access token.

Press Ctrl+C to stop the app. Running tasks are stopped too; queued ones start next time. `make down` stops the containers and keeps the logins.

## Using it

### 1. Set up a workspace

The Chat page walks you through it:

1. **Create a workspace**, for example `Workspace 1`. Topic hints help a coordinator recognise what belongs there.
2. **Add a folder.** Only accounts in this workspace will see it.
3. **Add an account.** Pick a CLI, sign in through the terminal that opens, then choose a model from the account menu.

### 2. Send a task

Pick a workspace under the message box, describe the task and press Enter. When it is done, open the task, read the report and the diff, then choose **Apply to project** or **Dismiss**. **Continue** sends a follow-up to the same account in the same session.

- **Undo** takes applied changes out of your project again, unless the same lines were edited since. It is available until you continue the task.
- **Review with** lets another account of the same workspace look at changes that wait for approval. It works on its own copy and cannot change them.
- **Notify me** in the menu shows a browser notification when a task ends while the page is in the background.

### Project settings

Choose **Settings** next to a folder to have Kahya run commands in the copy, inside the account's container:

- **Prepare the copy**, for example `npm ci`: once, before the agent starts.
- **Check the changes**, for example `npm test`: after the agent, when files changed. The result is shown next to the agent's own report. Files it leaves behind count as changes unless git ignores them.

Each may take up to 15 minutes. A task itself may run for 60 minutes.

Turn off **Include the git history in copies** if old commits hold secrets. Agents then get the current files in a repository with a single commit.

To move a folder to another workspace, remove it from the first one and add it to the other. Finish or dismiss its open tasks before that. Past tasks stay in the first workspace and can still be read there, but no longer continued, applied or undone.

### When a usage limit is reached

The account pauses until the limit resets, and the tasks behind it wait. If the CLI does not say when that is, Kahya tries again after 30 minutes. Turn on **Continue by itself after a usage limit** in the account settings to have the interrupted task go on as well, up to five times in a row. Work never moves to another account.

![Task with report and diff](docs/screenshots/task.jpg)

If a task needs a host that is not allowed, for example `github.com` or a private package registry, open the workspace and choose **Change access** under **Network**. It lists the hosts that were refused lately.

### 3. Drive it from your own CLI (optional)

Open **Connections**, choose **Connect a CLI** and run the command it gives you, for example:

```bash
cd ~/.kahya/connections/main-claude && claude
```

On first start, trust the folder and approve the `kahya` server. Then ask for work as usual:

> Fix the login bug in Workspace 1.

Your CLI finds the right workspace, delegates the task, waits for it and passes on the report. A connection can be limited to one workspace; it then cannot see the others at all.

| Your CLI    | What keeps it from doing the work itself      |
| ----------- | --------------------------------------------- |
| Claude Code | File and shell tools are off in this folder   |
| OpenCode    | Every tool except Kahya is off                |
| Kimi Code   | File writing and shell are off in this folder |
| Codex       | Read-only: it can read files, not change them |
| Grok Build  | Instructions only                             |

### 4. Built-in coordinator (optional)

Prefer to stay in the browser? Add a coordinator account under **Connections**. It runs in a container without any project folders, routes what you write in Chat and gets reports on its own. Claude Code and OpenCode can take this role.

It may start follow-up work when a report comes in. One message from you can lead to at most 20 task runs; then it has to ask you. **New conversation** makes it forget what was said before, which also keeps its context small.

## Supported worker CLIs

| CLI         | Quota shown     | Notes                                                       |
| ----------- | --------------- | ----------------------------------------------------------- |
| Claude Code | Plan usage      |                                                             |
| Codex       | 5-hour and week |                                                             |
| OpenCode    | Local counter   | Also runs local models through an OpenAI-compatible URL     |
| DeepSeek    | Local counter   | Runs through OpenCode; a DeepSeek account needs a key       |
| Grok Build  | CLI output      | Experimental                                                |
| Kimi Code   | Local counter   | Experimental                                                |
| Your own    | Local counter   | Define any CLI in the UI with a command like `cli {prompt}` |

For a local model, add an OpenCode account and enter its address, such as `http://localhost:11434/v1` for Ollama.

## How it works

```mermaid
flowchart LR
    You --> UI[Web UI]
    You --> CLI[Your own CLI]
    UI --> S[Kahya server]
    CLI -->|MCP| S
    S --> W1
    S --> W2
    subgraph W1[Workspace 1]
        A1[Claude container]
        A2[Codex container]
    end
    subgraph W2[Workspace 2]
        B1[Claude container]
        B2[OpenCode container]
    end
```

1. A task arrives from the UI, your CLI or the built-in coordinator.
2. The server checks that the account and the project belong to the same workspace.
3. The project is copied and only that copy is mounted into the account's container.
4. The CLI runs in the container. Its output is streamed to the UI and reduced to a short report.
5. You review the diff and apply it to the original folder.

[docs/architecture.md](docs/architecture.md) covers the components, the MCP tools and the isolation model.

## Security and limits

- The server only listens on `127.0.0.1` and every request needs a token.
- Containers of different workspaces are on separate networks without a direct way out. A proxy lets through only listed hosts. Services on your computer and your local network are closed unless you list them.
- The proxy checks host names, not content. An agent can still send data to any host on the list, so keep the list short. **Any public host** turns the list off for a workspace.
- An agent can read the login data in its own container. Do not run repositories you do not trust.
- In a git repository or a subfolder of one, ignored files and untracked `.env` files are not copied. Without git, everything except `.env`, `node_modules` and virtual environments is copied. Other secret files are copied unless git ignores them.
- A coordinator sees what you write to it, task titles and reports. If you turn off report sharing in the workspace settings, it only sees the status of tasks there.
- Use every account within the terms of its provider and its owner. Kahya is not a way around usage limits and does not switch accounts for you.

## Project status

Early version, developed on macOS with Docker Desktop. The whole flow is covered by automated tests and was tried in Docker with OpenCode and a scripted model. The MCP connection was checked with all five CLIs, and each of them reaches its login screen through the network proxy. Runs with signed-in Claude, Codex, Grok and Kimi accounts, including the quota display, have not been verified yet; they may need hosts that are not on the built-in list. Linux and Windows are untested; on Linux, containers may not reach the MCP server or a local model on `127.0.0.1`.

## Updating

After changing the code or `image/Dockerfile`, for example to get newer CLIs, rebuild the image and restart Kahya:

```bash
make image
```

Each account gets a new container from that image the next time it is used. Logins and project copies are kept. The CLI versions are pinned in the Dockerfile; check that a new version still supports signing in with a subscription in non-interactive mode.

## Configuration

| Variable       | Default              | Meaning                                       |
| -------------- | -------------------- | --------------------------------------------- |
| `KAHYA_PORT`   | `4700`               | Port of the web UI and the MCP server         |
| `KAHYA_HOME`   | `~/.kahya`           | Database, project copies, skills, connections |
| `KAHYA_IMAGE`  | `kahya-agent:latest` | Agent image                                   |
| `KAHYA_PREFIX` | `kahya`              | Prefix for containers, volumes and networks   |

With make, use `make IMAGE=... PREFIX=...` for the last two.

Logins live in Docker volumes named `kahya-home-<account>`. To remove everything, delete the containers, volumes and networks with the prefix and then `~/.kahya`.

## Development

```bash
make help
```

`make test` runs the tests without Docker and `make lint` checks the style. See [CONTRIBUTING.md](CONTRIBUTING.md) for the code rules and for trying the app with a fake model.

## License

[MIT](LICENSE)
