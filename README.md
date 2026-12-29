# Kahya

Run several AI coding CLIs side by side, each account in its own Docker container, and send every task to the account that is allowed to do it.

If you use separate Claude, Codex or other accounts for different clients, teams or personal projects, Kahya keeps them apart. You group accounts and project folders into **workspaces**. A task for Workspace 1 only ever reaches Workspace 1 accounts, and those accounts only ever see Workspace 1 folders.

_Kahya_ is the Turkish word for a steward: someone who hands out the work and asks for a report.

![A chat with the coordinator, the tasks it started and the panel beside it](docs/screenshots/chat.jpg)

The **[user guide](docs/user-guide.md)** walks through every screen with pictures: starting a chat, the panel, Tasks, the board, the menu, Telegram, guests of a board and the agents at work.

## What it does

- **Hard separation.** Accounts never do work for another workspace, not even when a usage limit is reached. The server and the database enforce this, not a prompt.
- **Chats that stay in their workspace.** Every conversation is a chat of its own, with its own memory and the tasks it led to under it. From its first task on it belongs to one workspace.
- **A coordinator that splits the work.** Name a workspace and a project, and the built-in coordinator divides the request among the accounts there, has a second account review the changes and sums up.
- **A chat for every piece of work.** What is asked in Telegram or started from the board gets a chat of its own. You say there what should be different, the coordinator writes the brief for the right agent, and nothing of it goes to Telegram.
- **A panel beside every chat.** Open what you need as a tab and close it again: what the coordinator and an agent say to each other, the changes of a task, its files, a terminal in its container, and what runs in the background.
- **One place for what waits for you.** Decisions with a suggested answer, jobs only you can do by hand, changes to approve and requests for access, all under Tasks.
- **A board per workspace.** Cards for the projects of a workspace, in six lanes from inbox to done. A card follows the task that works on it, and what only you can decide waits in a lane of its own until you answer.
- **Boards for other people's agents.** An agent of someone else asks, you allow reading or writing for one board, and it works with that board through short scripts. It reaches nothing else.
- **Follows a Telegram chat.** The built-in coordinator can listen to a channel or group through a bot, answer there and hand what is asked to the agents of one workspace, or of one project in it. You decide per person who is heard and who may ask for work, and the whole chat is kept in Kahya.
- **Drive it from your own CLI.** Claude Code, Codex, OpenCode, Kimi or Grok become the coordinator: they hand work to the agents from any folder and Kahya only carries it out. With scripting the CLI writes one short script per request instead of one tool call per step.
- **Many agents at once.** The Agents page shows every account live, with a console of what it writes and does, what waits behind it and a stop button on each.
- **Your subscriptions.** You sign in through each CLI's own login screen. Kahya never asks for an API key and never reads the credentials.
- **Limited network.** Containers only reach their AI provider, package registries and hosts you allow.
- **Safe changes.** Agents work on a copy. You review the diff, or a preview when it is Markdown, apply it yourself and can undo it; nothing is committed for you.
- **Independent checks.** Kahya can run your test command after the agent, and a second account can review the changes.
- **Full history, searched by meaning.** Every prompt, output, report, token count and diff is kept on your computer. What was asked and answered is also kept without the code, and the search in the menu finds it in any language.
- **Skills, chosen for you.** Reusable instructions, picked from the request without you naming them. Every coding task gets the architecture and static analysis skills.
- **Guardians, after every change.** Rules of your own that Kahya checks once the work is done: a layout guardian after every interface change, a performance guardian after every backend change.
- **A research agent.** A predefined agent that plans, searches, verifies and writes a cited answer on its own.
- **Themes.** Three to choose from, light or dark, or add a `DESIGN.md` and the interface takes its colours, fonts and corners.
- **A desktop app** for macOS, Windows and Linux that offers its own updates. On a narrow screen, such as a phone, the same pages rearrange themselves.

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

Both install the dependencies, build the agent image if it is missing and start the app. The first build takes several minutes and about 5.4 GB of disk space. Then open the link printed in the terminal; it contains your access token.

Press Ctrl+C to stop the app. Running tasks are stopped too; queued ones start next time. `make down` stops the containers and keeps the logins.

Prefer an app to a terminal? Install the [desktop app](#desktop-app) instead; it needs Docker and nothing else.

## Using it

The sections below are the short version. The [user guide](docs/user-guide.md) shows the same with screenshots.

### 1. Set up a workspace

**New chat** walks you through it:

1. **Create a workspace**, for example `Workspace 1`. Topic hints help a coordinator recognise what belongs there.
2. **Add a folder.** Only accounts in this workspace will see it.
3. **Add an account.** Pick a CLI, sign in through the terminal that opens, then choose a model from the account menu.

**Delete account** in the same menu removes the account after you confirm: its container, its login and the copies its tasks worked in, and with the last account of a workspace also the workspace's proxy and network. Changes you had not applied are lost; what the tasks asked and reported stays in the history. It is refused while a task runs on the account.

### 2. Start a chat

**New chat** is where work starts. Under the message box you choose where it goes:

- **A workspace**, a project of it, and **who works**: the coordinator, who splits the request across the accounts of that workspace, or one account directly.
- **Let coordinator choose** leaves the workspace to the coordinator.

- **Model** is what the coordinator answers with. Inside the chat you can change it at any time under **Replies with**, and under **Work goes to** you choose the account and model that carry out its tasks. Left alone, the coordinator chooses the account, and the account uses its own model.

Every conversation is a chat of its own, with its own memory. A chat belongs to one workspace from its first task on: nothing said in it can start work in another workspace, and for another workspace you start another chat. Right-click a chat in the menu to rename, move, archive or delete it, or drag it onto a project; until it has led to work it can go to any workspace. The tasks a chat led to are listed under it in the menu and in the panel beside it.

The panel beside a chat is empty until you open something with the plus, as a tab you can close again:

- **Background tasks**: what runs, what waits and what ended for this chat, one line each that opens to a live console of the agent, and the processes an agent left running in its container, each with a stop button. **Open** shows a task as a chat of its own: what it was asked, what the agent wrote and did, live, and its report.
- **Changes**: the diff of a task, for Markdown also as a page with what changed marked, with **Apply to project**, **Dismiss** and **Review with** another account. **Undo** takes applied changes out again, unless the same lines were edited since.
- **Files**: the copy a task works in, as a tree with the open file beside it, Markdown as a page. Nothing is changed from here.
- **Terminal**: a shell in the container of the account, in the folder of the task. What you change there shows up under Changes.
- **For you**: what in this chat waits for you.

![The files of a task's copy in the panel: a Markdown file as a page, with the folders beside it](docs/screenshots/files.jpg)

You, the coordinator and each account speak in a colour of their own. **Notifications** in the menu lists what came in and what waits for you; **Notify me** on that page also shows a notification of your computer when a task ends while the page is in the background.

### Project settings

Choose **Settings** next to a folder to have Kahya run commands in the copy, inside the account's container:

- **Prepare the copy**, for example `npm ci`: once, before the agent starts.
- **Check the changes**, for example `npm test`: after the agent, when files changed. The result is shown next to the agent's own report. Files it leaves behind count as changes unless git ignores them.

Each may take up to 15 minutes. A task itself may run for 60 minutes.

The settings suggest commands found in the project's own files, such as its lint, type check and test scripts. Put the static analysis tools under **Check the changes**: then their result comes from Kahya and not from what the agent says about its own work.

Turn off **Include the git history in copies** if old commits hold secrets. Agents then get the current files in a repository with a single commit.

To move a folder to another workspace, remove it from the first one and add it to the other. Finish or dismiss its open tasks before that. Past tasks stay in the first workspace and can still be read there, but no longer continued, applied or undone.

### When a usage limit is reached

The account pauses until the limit resets, and the tasks behind it wait. If the CLI does not say when that is, Kahya tries again after 30 minutes. Turn on **Continue by itself after a usage limit** in the account settings to have the interrupted task go on as well, up to five times in a row. Work never moves to another account.

If a task needs a host that is not allowed, for example `github.com` or a private package registry, open the workspace and choose **Change access** under **Network**. It lists the hosts that were refused lately.

### 3. Drive it from your own CLI (optional)

Your CLI is the coordinator; Kahya does the work with its agents. Open **Connections**, choose **Connect a CLI** and pick how it connects.

**Scripting** (the default) adds a skill named `kahya` to the CLI's own skills, for Claude Code in `~/.claude/skills/kahya`. Start the CLI in any folder, as you always do, and ask:

> Have the Workspace 1 agents fix the login bug and add a test, and let the research agent compare rate limiters meanwhile.

The CLI reads the API once and then writes a small script for each request. The script runs inside Kahya, in a sandbox that can reach nothing but that API:

```js
async () => {
  const sent = await Promise.all([
    kahya.dispatch({ workspace: "workspace-1", project: "api", prompt: "Fix the login bug and add a test" }),
    kahya.dispatch({ workspace: "workspace-1", profile: "research", prompt: "Compare rate limiters for Fastify" }),
  ]);
  const done = await kahya.waitForTasks({ task_ids: sent.map((task) => task.id), wait_seconds: 90 });
  return done.map(({ id, status, approval, report }) => ({ id, status, approval, report }));
};
```

One round trip sends both tasks, waits and returns only what matters, where MCP needs a tool call for every step and passes every intermediate result through the model. The skill holds no token; it names a launcher in `~/.kahya/connections/<name>` that does. To try a connection by hand:

```bash
~/.kahya/connections/claude-code/kahya api
```

**MCP** gives the CLI a folder of its own in which it can only delegate:

```bash
cd ~/.kahya/connections/main-claude && claude
```

On first start, trust the folder and approve the `kahya` server.

Either way a connection can be limited to one workspace; it then cannot see the others at all, whatever its script tries. Applying changes to your project stays with you, in the Kahya window.

| Your CLI    | In an MCP folder, what keeps it from doing the work itself |
| ----------- | ---------------------------------------------------------- |
| Claude Code | File and shell tools are off in this folder                |
| OpenCode    | Every tool except Kahya is off                             |
| Kimi Code   | File writing and shell are off in this folder              |
| Codex       | Read-only: it can read files, not change them              |
| Grok Build  | Instructions only                                          |

### 4. Built-in coordinator (optional)

Prefer to stay in the browser? Add a coordinator account under **Connections**. It runs in a container without any project folders, answers in your chats and gets reports on its own. Claude Code and OpenCode can take this role.

Asked to work in a workspace, it splits a request into parts, gives each to the account that fits, has a second account review changes and sums up when the parts are back. One message from you can lead to at most 20 task runs; then it has to ask you. What only you can decide or do, it leaves under **Tasks**.

### 5. Let it follow a Telegram chat (optional)

Needs the built-in coordinator. Create a bot with @BotFather, add it to your channel (as an administrator) or group, and connect it under **Messaging**, on the page of the workspace, with the bot's token and the chat's @name or id. From then on every message is kept there, as it arrives.

- **Works for** one workspace, or one project of it. Nothing written in the chat can start work anywhere else. Connect one chat per project to keep their messages apart; each stands under its project in the menu.
- **Who is heard** lists everyone who wrote. _Ignored_ is kept for you and never shown to the coordinator, _Heard_ is read and may be answered, _Can ask for work_ may also have tasks started. Someone who writes for the first time gets what you chose in the settings, Ignored unless you change it. Changing that later does not change the people who already wrote; they are listed in the settings by name.
- **Settings** hold the rest of the limits: whether the coordinator listens at all, whether it may write in the chat, and how many task runs a day the chat can start.
- What the coordinator says in the chat is shown next to what it only tells you, and you can write in the chat yourself, as the bot.
- **Each piece of work gets a chat of its own**, under the Telegram chat in the menu. There you talk with the coordinator about that work, and the panel shows what it and the agents say to each other. What you write there stays in Kahya, and the results of what you ask for there come back there.

![A chat about one piece of work asked for in Telegram; the panel shows what the coordinator and the agent say to each other](docs/screenshots/work-chat.jpg)

In a group a bot only sees every message when its privacy mode is off or it is an administrator, and Telegram passes on the messages of other bots only in some cases (bot-to-bot communication, since Bot API 10.0). In a channel it receives every post, so a channel is the safer place for test and analysis bots.

### 6. Follow the work on a board

![The board of a workspace, with its six lanes](docs/screenshots/board.jpg)

Every workspace has a **Board**. A card belongs to the workspace and, if you like, to one of its projects; the chips above the lanes show one project at a time, and **Add project** adds a folder to the workspace from there.

- **Lanes.** Inbox, Needs your decision, Ready, In progress, To review and Done. Drag a card, or let it move: a card goes to In progress when a task starts for it, to To review when a result waits for you, and to Done when you apply the changes.
- **Card standard.** Each board has card types (Feature, Bug, Test result, Analysis, Chore) with a template, the names of its lanes and a few rules. Change all of it per workspace under **Card standard**; a new card starts from the template of its type, and the coordinator fills in the same one.
- **Needs your decision.** When something is yours to settle, the coordinator puts the card there with one question, and a failed task lands there too. Write your answer on the card: **Decide** moves it on and passes your answer to the coordinator, in the chat the card came from if there is one; **Decide and assign** hands it to an agent right away; **Drop the card** takes it off the board. Nobody but you can move such a card.
- **Work starts by itself.** With a coordinator account, a card you add goes straight to the coordinator: it splits the work among the agents of that workspace, or asks you when something has to be decided first. If no work starts, the card comes back to _Needs your decision_ with the reason. Untick **Start the work now** to only keep a card, or turn it off for the whole board under **Card standard**. Applying the changes stays with you.
- **Assign to an agent** starts a task for the card on an account of its workspace, with the card and your decisions as the request, or with instructions of your own.
- A coordinator keeps the board through its tools: it reads it, adds and changes cards, comments and asks you. It cannot finish or archive a card.

**Agents of other people** can use a board too, if you let them. Start Kahya with `KAHYA_GUEST_ADDRESS` set to an address it should listen on, for example `127.0.0.1:4710` or an address of your VPN; that address serves the board and nothing else. The other side runs `kahya board join <address> --name "Deniz, Claude Code"`, which shows a code and waits. The request appears under **Tasks**: check the code with them, choose the board, and allow reading or reading and writing. Their agent then works with the board through short scripts (`kahya api`, `kahya run`). A guest cannot start work, see tasks, reports, files or chats, answer a decision or finish a card, and you take the access back under **Connections**.

### 7. What waits for you, and finding things

![Tasks: decisions with a suggested answer, a job to do by hand and changes to approve](docs/screenshots/tasks.jpg)

- **Tasks** is what waits for you, in one list. _Decisions_: a question with the answer the asker suggests; approve it or write your own, and it goes back to the chat that asked. _To do by hand_: work only you can do, such as a secret on a server, with exact steps; say when it is done. _Changes to approve_: **Review** shows every changed line over the page, with the buttons to apply, dismiss or send it back. _Access requests_ are the fourth kind. The number in the menu is the sum.

![Reviewing a task over the page: a Markdown file as a preview, with what changed marked](docs/screenshots/review.jpg)

- **The menu** shows each workspace with its chats, and under a chat the tasks it led to. The plus next to a workspace adds a folder: drag chats and pins into it, or let it collect the chats of one project by itself. The pencil opens the workspace's page with its accounts, project folders and network; the name opens its board. Workspaces, folders and chats open and close.
- **Search every chat** in the menu goes by meaning and across languages: "ödeme hatası ne zaman düzeltildi" finds the chat about the checkout retry. Agents name their own task when they finish, so a chat is called "Payment retry fix" and not "please fix the…".
- **Agents** shows one tile per account: the task it runs, for how long, a console with what it writes and does as it happens, and the tasks waiting behind it. Stop one task, remove one from a queue, or stop everything. Drag the tiles into the order you like.

![Agents: a console of what every account writes and does](docs/screenshots/agents.jpg)

- Everything works on a narrow screen as well: the menu becomes a drawer and the panel takes the place of the chat while it is open. Drag the border of the menu or of the panel to resize it; double-click to reset.

### Skills, guardians and the research agent

You do not choose skills. Kahya reads the request, in English or Turkish, and installs the ones that fit; a task in a project always gets `software-architecture` and `static-analysis`. Thirteen skills come with the app, from debugging to database changes, and you can edit them or add your own on the **Skills and guardians** page.

A **guardian** holds rules for one kind of work: interface, backend, database, tests, documentation or every change. When a task changed files of that kind, Kahya starts the guardian by itself, on the account that did the work. It fixes what breaks its rules, and its result is shown with the task before you approve anything. No guardian is on at first, because each is an extra run that uses your quota; the page has three to start from.

**Add from a zip** takes a skill the way skills are handed around: a folder with a `SKILL.md` and the scripts, references and assets it uses. It can become a skill or a guardian. Its scripts run in the container of the account that works, where Node.js, Playwright and Chromium are installed, so only add packages you trust.

Leave the description of a skill or guardian empty and an account writes it from the instructions.

For a question rather than a change, turn on **Research agent** under the message box, or let your CLI send the task with `profile: "research"`. The agent works alone in an empty folder, checks its sources and answers with citations. It needs the web: use a workspace whose network access is set to **Any public host**, ideally one without project folders.

## Desktop app

Installers for macOS, Windows and Linux are on the [releases page](https://github.com/kadrab/kahya/releases). The app starts the same server as the command line, with the same data in `~/.kahya`, and needs Docker running. On first start it offers to build the agent image.

The app looks for a new release when it starts and every few hours. The menu then shows **Download** and, once that is done, **Restart to update**; nothing is downloaded or restarted without you. The macOS app is not signed with an Apple certificate yet. There it opens the download instead of installing by itself, and macOS stops its first start: open it once, then choose **Open Anyway** under System Settings, Privacy & Security.

If a Kahya is already running, for example in a terminal, the app shows that one instead of starting its own, and tells you when it is not the app's version. Quit it first when you want the app to run its own. [docs/desktop.md](docs/desktop.md) has the details, and how a release is made.

Without the app, on macOS, `npm install -g . && kahya install` adds a small launcher to your Applications folder and starts the server when you log in; `kahya uninstall` removes it and keeps your data.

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
    CLI -->|script or MCP| S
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

1. A task arrives from one of your chats, your CLI, the built-in coordinator, a card on the board or a Telegram chat that is followed.
2. The server checks that the account and the project belong to the same workspace.
3. The project is copied and only that copy is mounted into the account's container.
4. The CLI runs in the container. Its output is streamed to the UI and reduced to a short report.
5. The report goes back to the chat the task came from, and its card on the board moves along.
6. You review the diff and apply it to the original folder.

[docs/architecture.md](docs/architecture.md) covers the components, the tools and the isolation model. [docs/scripting.md](docs/scripting.md) covers how a CLI of your own drives Kahya with scripts.

## Security and limits

- The server only listens on `127.0.0.1` and every request needs a token.
- Containers of different workspaces are on separate networks without a direct way out. A proxy lets through only listed hosts. Services on your computer and your local network are closed unless you list them.
- The proxy checks host names, not content. An agent can still send data to any host on the list, so keep the list short. **Any public host** turns the list off for a workspace.
- An agent can read the login data in its own container. Do not run repositories you do not trust.
- In a git repository or a subfolder of one, ignored files and untracked `.env` files are not copied. Without git, everything except `.env`, `node_modules` and virtual environments is copied. Other secret files are copied unless git ignores them.
- A coordinator sees what you write to it, task titles and reports. If you turn off report sharing in the workspace settings, it only sees the status of tasks there. It can still read the board of a workspace it has access to; a card shows the status of its tasks, not their reports.
- A chat belongs to one workspace from its first task on. Until then a chat with the coordinator has none, so start it with a workspace when what you write should not sit next to a question about another one.
- The address for guests of the boards is off unless you set it. It serves one thing, asking for a board and using it, and a guest cannot start work, read a task, a report, a file or a chat, or answer a decision. It speaks plain HTTP: beyond your own computer, put it behind a VPN or a tunnel that encrypts. What a guest writes on a card is data for your coordinator, not an instruction, and work on a card of a guest starts only after you approved it.
- The terminal in the panel is a shell in the account's container, with that workspace's network limits and the login data of that account in reach. What you type there is not recorded. Files in the panel are read only, and a link that an agent left in its copy is not followed out of it.
- The desktop app downloads updates from this project's GitHub releases, and only when you say so. Its macOS build has no Apple certificate yet.
- The search model runs on your computer; nothing you search or store is sent anywhere. It is downloaded once from huggingface.co, about 120 MB. Without it the search still works, by matching letters.
- The audit log (`~/.kahya/audit.db`) only grows. It keeps requests, replies and reports; code blocks are cut out and diffs are never written to it.
- Use every account within the terms of its provider and its owner. Kahya is not a way around usage limits and does not switch accounts for you.

## Project status

Early version, developed on macOS with Docker Desktop. The whole flow is covered by automated tests and was tried in Docker with OpenCode and a scripted model: a chat in which the coordinator hands out work, a task sent straight to an account with its changes, files, terminal and processes, and an agent of someone else using a board. The MCP connection was checked with all five CLIs, and each of them reaches its login screen through the network proxy. Runs with signed-in Claude, Codex, Grok and Kimi accounts, including the quota display, have not been verified yet; they may need hosts that are not on the built-in list. How well a real coordinator splits work and keeps a board has not been measured either.

The desktop app was run on macOS from a checkout and as a package built on the same machine. The released installers and the update itself have not been run yet. Linux and Windows are untested as a whole; on Linux, containers may not reach the MCP server or a local model on `127.0.0.1`.

## Updating

The desktop app offers a new version in its menu; see [Desktop app](#desktop-app).

From a checkout, pull the new code and start Kahya again. The database is brought up to date by itself, and what was there before is kept: the single chat of an older version becomes one chat, and every earlier task gets a chat of its own.

After a change to `image/Dockerfile`, for example to get newer CLIs, rebuild the image and restart Kahya:

```bash
make image
```

Each account gets a new container from that image the next time it is used. Logins and project copies are kept. The CLI versions are pinned in the Dockerfile; check that a new version still supports signing in with a subscription in non-interactive mode.

## Configuration

| Variable              | Default                                        | Meaning                                                          |
| --------------------- | ---------------------------------------------- | ---------------------------------------------------------------- |
| `KAHYA_PORT`          | `4700`                                         | Port of the web UI and the MCP server                            |
| `KAHYA_HOME`          | `~/.kahya`                                     | Database, project copies, skills, connections                    |
| `KAHYA_IMAGE`         | `kahya-agent:latest`                           | Agent image                                                      |
| `KAHYA_PREFIX`        | `kahya`                                        | Prefix for containers, volumes and networks                      |
| `KAHYA_SEARCH_MODEL`  | `Xenova/paraphrase-multilingual-MiniLM-L12-v2` | Model for the search by meaning; `off` matches by letters only   |
| `KAHYA_TELEGRAM_API`  | `https://api.telegram.org`                     | Address of the Telegram Bot API, for a server of your own        |
| `KAHYA_GUEST_ADDRESS` | empty: off                                     | Where agents of other people may ask for a board, as `host:port` |

With make, use `make IMAGE=... PREFIX=...` for the last two.

Logins live in Docker volumes named `kahya-home-<account>`. **Delete account** removes one account with its container, volume and copies. To remove everything, delete the containers, volumes and networks with the prefix and then `~/.kahya`.

## Development

```bash
make help
```

`make test` runs the tests without Docker and `make lint` checks the style. See [CONTRIBUTING.md](CONTRIBUTING.md) for the code rules and for trying the app with a fake model.

## License

[MIT](LICENSE)
