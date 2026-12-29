# Architecture

## Goal

Each workspace has its own AI accounts and its own project folders, and the two never mix. The coordinator, whether it is your own CLI or the built-in chat, only suggests where a task goes. The server decides whether that is allowed.

## Components

```mermaid
flowchart TB
    UI[Web UI] -->|JSON, WebSocket| HTTP[http]
    CLI[Your own CLI] -->|MCP with its own token| MCP[mcp]
    CLI -->|kahya run, a script| CMD[cli: the kahya command]
    CMD -->|POST /script with the token of the connection| SCR[scripting: one script per request, in a sandbox]
    COORD[Built-in coordinator container] -->|MCP, only during a reply| MCP
    TG[Telegram chat] -->|long polling, with the bot's token| RUN
    RUN -->|each message| SVC
    HTTP --> SVC[services]
    MCP --> TOOLS[tools]
    SCR -->|the script calls| TOOLS
    TOOLS --> SVC
    SVC --> STORE[store: kahya.db]
    SVC -->|what was said, through events| AUDIT[store: audit.db]
    SVC --> ENG[engines: CLI adapters]
    SVC --> RUN[runtime: Docker, git, project copies]
    RUN --> C1[Account container]
    RUN --> C2[Account container]
    C1 --> PROXY[Proxy container of the workspace]
    C2 --> PROXY
    PROXY --> NET[Listed hosts]
```

The web UI reaches the services directly. A coordinator, whichever it is and however it connects, only reaches them through `tools`.

| Folder      | Responsibility                                                                           |
| ----------- | ---------------------------------------------------------------------------------------- |
| `engines`   | One adapter per CLI: how to log in, run, parse output, read quota and connect over MCP   |
| `services`  | Rules for workspaces, accounts, tasks, skills, connections and the coordinator           |
| `store`     | SQLite access and versioned migrations                                                   |
| `runtime`   | Containers, isolated git, project copies, the script sandbox, the search model, Telegram |
| `tools`     | What a coordinator can do, defined once                                                  |
| `mcp`       | The tools as MCP tools                                                                   |
| `scripting` | The tools as a typed API that a script is written against                                |
| `cli`       | The `kahya` command: print the API, run a script, open the window, install as an app     |
| `http`      | REST API, WebSockets, terminal and access checks                                         |
| `public`    | Web UI in plain JavaScript modules, without a build step                                 |

The server runs directly on your computer and uses Node.js, Fastify, dockerode, the MCP SDK, SQLite, QuickJS (as WebAssembly) and, optionally, transformers.js.

## Life of a task

1. `TaskService.dispatch` resolves the workspace, project and account and rejects any mismatch. `SkillSelector` chooses the skills and the task gets a first name from its request.
2. The task is queued. Each account runs one task at a time.
3. `ProjectCopy` copies the project, including uncommitted changes, into the account's work folder.
4. The chosen skills are installed in the container and named in the request, a profile such as research adds its instructions, and the CLI starts.
5. The adapter turns the output into common events, which are stored and streamed to the UI. When files changed, the guardians of their area run next, then the check command of the project.
6. The report is read and the diff is counted. The report's Title line becomes the name of the task. Claude Code returns the report as fields that follow a schema; for other CLIs, and as a fallback, it is a labelled block at the end of the reply.
7. The user applies or dismisses the changes. Applying patches the original folder and does not commit.

`AuditLog` hears when a task is queued and when it finishes and keeps the request and the report; see [Audit log](#audit-log).

### Many tasks at once

Each account runs one task at a time and has its own queue, so the number of accounts is the number of tasks that run side by side. `FleetView` puts the current state together for the Agents page (`GET /api/fleet`): per account the running task with its last lines of output, the tasks that wait behind it and whether the account is paused by a usage limit, plus the tasks that settled last. Live output is not a second channel; the page adds the same WebSocket events the task page shows. A coordinator gets the same picture from `running_tasks` and stops a task with `cancel_task`.

A follow-up goes to the same account, the same session and the same copy. If the CLI reported no session, the earlier requests and reports are sent along. When a limit is reached, the task stops with the status "Limit reached"; it is never moved. Changes left by a task that stopped early still wait for approval. When the server stops, it stops running tasks as well.

## How local code is changed

A container never changes your folder. It works on a copy, and the Kahya server, which runs on your computer, patches the original after you approve.

```mermaid
sequenceDiagram
    participant P as Your folder
    participant S as Kahya server
    participant W as Task copy
    participant C as Account container
    S->>P: Read the project when the task starts
    S->>W: Create the copy and record its starting state
    C->>W: Edit files and run commands in /work/task-id
    S->>W: Compare with the starting state
    S-->>S: Show the diff and wait for approval
    Note over S: You choose "Apply to project"
    S->>P: Check the whole patch, then write it
```

### Where things are

| On your computer                                | In the container  | Who writes to it             |
| ----------------------------------------------- | ----------------- | ---------------------------- |
| Your project folder                             | Not mounted       | You, and the server on apply |
| `~/.kahya/work/<workspace>/<account>/task-<id>` | `/work/task-<id>` | The account's CLI            |
| `~/.kahya/git/task-<id>`                        | Not mounted       | The server                   |

The account's work folder is a bind mount, so both sides see the same files and nothing is sent back when the task ends. One account can see the copies of all its own tasks, but not those of another account.

### 1. Copy

The copy is made when the task starts running, not when it is queued.

- **Git repository:** the server clones it, including its history, then adds your uncommitted changes and untracked files. Files ignored by `.gitignore` and untracked `.env` files are left out. The `origin` remote is removed.
- **Git repository, history turned off in the project settings:** the same files, in a new repository with a single commit.
- **Subfolder of a repository:** only the files git lists there are copied, by the same rules and without the history.
- **Folder without git:** files are copied, except `.git`, `node_modules`, `.venv`, `venv`, `.env` and `.DS_Store`.

If copying is interrupted, the copy is made again before the task runs.

Other secret files are copied unless Git ignores them. That includes an `.env` that is committed. Dependencies are usually missing. A setup command stored with the project can install them; it runs once in the container, before the CLI, and what it leaves behind belongs to the starting state. If it fails, the task fails and the next attempt starts from a new copy.

### 2. Work

The CLI edits files directly in the copy. Your editor, branch and running programs are not affected. Several accounts can work on the same project because each task has its own copy.

### 3. Diff

The server compares the copy with the starting state it recorded before the CLI ran. That record is outside the container, so the changes are found even if the CLI commits or rewrites the history in its copy. New files that match `.gitignore`, also one above the project folder, are not part of the diff. Files that were in the copy from the start always are, even if they match. Files in a repository the CLI creates inside the copy count as normal files.

If the project has a check command and files changed, the server runs it in the container after the CLI. Its exit code is stored apart from the CLI's report, so a claim like "tests passed" does not hide a failed check. The commands are set by the user in the UI; no MCP tool can change them.

A **review** is a task of another account in the same workspace. Its copy is built from the recorded trees: the starting state as a commit and the changes as uncommitted work. It never has changes to apply.

### 4. Apply

**Apply to project** runs on your computer:

1. The server compares the copy with the version you reviewed. If it changed since then, nothing is applied and you review it again.
2. `git apply --check` tests the whole patch against your folder as it is now.
3. If any part does not fit, nothing is written and you see the error.
4. Otherwise `git apply` edits, creates and deletes the files in your working folder.

Nothing is staged, committed or pushed, and commits made in the copy are not transferred. Edits you made in the meantime are kept, as long as they do not touch the same lines.

**Undo** applies the same stored patch in reverse, with the same all-or-nothing check. It works without Git and on top of uncommitted work, until the task is continued.

**Dismiss** leaves your folder as it is and keeps the copy. **Continue** works in the same copy, so it does not see edits you made to the project after the copy was created. Changes you already applied become the new starting state, so the next diff holds only what is new.

The code is in `src/runtime/project-copy.js`; the mount is set in `src/runtime/docker-runtime.js`.

## Isolation

| What         | How                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------- |
| Login        | One container and one volume per account                                                 |
| Code         | Only copies for that account are mounted, never the original folder                      |
| Tasks        | Composite foreign keys tie a task's account and project to its workspace                 |
| Network      | One closed Docker network per workspace; a proxy is the only way out                     |
| Git          | The host uses a separate git directory and ignores hooks and settings from the copy      |
| Coordinators | Every caller goes through the `Caller` contract, which decides what it can see and start |
| Boards       | Composite foreign keys tie a card's project and tasks to the card's workspace            |

Containers run without extra capabilities and with memory, CPU and process limits.

### Network access

Account containers join an internal Docker network that has no route to the internet, your computer or other workspaces. The only other member is a proxy container (`src/runtime/egress`). Because there is no route around it, a program that ignores its proxy settings simply gets no connection.

- **Listed hosts.** The hosts of the workspace's own CLIs (`hosts` in the adapter), common package registries, and what the user adds. A rule is `host`, `*.host` or `host:port`; without a port it covers 80 and 443. An unlisted host gets a 403 with an explanation.
- **Any public host.** Optional per workspace. Private addresses stay closed.
- **Private addresses.** The proxy resolves the name itself and connects to that address. An address in a private range is refused unless the host is listed by its exact name, so a public name cannot lead into the local network.
- **Services on this computer.** A local model or, for the built-in coordinator, the MCP server is reached at `http://kahya-proxy:3128/host/<port>/<path>`. Each needs a route for that port and path; accounts cannot reach the Kahya UI or its MCP server.

`NetworkService` works out the rules and the runtime writes them to `~/.kahya/network/<workspace>/policy.json`. The proxy reads that file for every request, so a change applies at once. Encrypted traffic is not opened: the rules look at host names, not at what is sent.

### Usage limits

When a CLI reports a limit, `UsageLimits` pauses the account until the earliest reset of a used-up limit, and `TaskRunner` skips it. The queue is looked at every minute, so a pause also ends correctly after the computer slept. With `auto_resume`, the interrupted task is queued again on the same account; after five interruptions in a row it is given back to the user.

### Projects that move

A folder can be active in one workspace only. Removing a project that has past tasks marks it as removed instead of deleting it, so the composite foreign keys of those tasks stay valid. `TaskService` refuses to continue, review, apply or undo them, because the folder may belong to another workspace by then. Copies made earlier stay with the first workspace's account.

### Deleting an account

`AccountRemoval` deletes an account with everything that exists only for it: `DockerRuntime.remove` takes the container, the volume with the login and the account's work folder, and each of its tasks loses its copy and git directory. With the last account of a workspace, the workspace's proxy and networks are removed as well; they are built again when an account is added. It refuses while a task of the account is queued or running, and Docker is asked first, so a failure leaves the account whole. Tasks keep their rows, prompts and reports: an account with past tasks stays in `accounts` with `removed_at` and is no longer listed, and its tasks can only be read, like those of a removed project. Changes that were not applied are gone with the copies, so those tasks leave the approval list. An id is never given out twice while a row has it.

### Container updates

A container carries the id of its image and a version of its options as labels. If either is out of date, it is replaced the first time the account is used after the server starts, never while the server runs, because a task or terminal could be active in it.

## Coordinators

### Your own CLI

Each connection has its own token and a folder in `~/.kahya/connections`. Only a hash of the token is stored in the database. Disconnecting invalidates it at once and removes the files that hold or use it.

A connection is one of two types, and both offer the same tools:

- **Scripting.** A skill in the CLI's own skill folder, so the CLI can delegate from any folder. It writes one script per request; see [Scripting](#scripting).
- **MCP.** The connection folder holds the MCP settings, instructions and as many tool restrictions as that CLI supports. The CLI is started in that folder and calls one tool per step.

A connection can cover all workspaces or just one. A connection to all workspaces sees reports from all of them in one conversation, so it could carry information from one to another. Use one connection per workspace when that matters.

### Built-in coordinator

It runs in a container without project folders and can only use the MCP tools, only while it is replying. A reply triggered by a report can start work in that report's workspace only.

Because such work leads to new reports, a chain could go on without the user. Every turn therefore stores the chat message it goes back to (`turns.request_id`). One reply can start 8 tasks and one message 20 runs in total, counted in the database, so a restart does not reset it. A card made in such a turn keeps the same message (`board_cards.request_id`): the agent works from the brief the coordinator wrote, and `CardOrigin` shows the owner the original next to it. After that the coordinator has to ask the user.

### Tools

Defined once in `src/tools`, each bound to the `Caller` it is created for.

| Tool                                                                     | Purpose                                                |
| ------------------------------------------------------------------------ | ------------------------------------------------------ |
| `list_workspaces`                                                        | Workspaces, projects, accounts, load, quota and skills |
| `dispatch(workspace, project, account, prompt, profile, skills, reason)` | Send a task                                            |
| `continue_task(task_id, prompt)`                                         | Follow up in the same session                          |
| `review_task(task_id, account)`                                          | Have another account of the workspace review changes   |
| `recent_tasks(workspace)`                                                | Latest tasks and their reports                         |
| `get_task(task_id, wait_seconds)`                                        | Status and report; external CLIs only                  |
| `wait_for_tasks(task_ids, wait_seconds)`                                 | The same for several tasks at once; external CLIs only |
| `running_tasks`                                                          | What runs or waits right now; external CLIs only       |
| `cancel_task(task_id)`                                                   | Stop a task; external CLIs only                        |
| `search_history(query)`, `list_chats`, `get_chat(chat_id)`               | Read the audit log; external CLIs only                 |
| `reply_in_channel(text, reply_to)`                                       | Write in the Telegram chat a reply belongs to          |
| `get_board(workspace)`, `get_card(card)`                                 | The board with its standard; one card with its notes   |
| `add_card`, `update_card`, `comment_on_card`                             | Keep the board                                         |
| `ask_owner(card, question, suggestion)`                                  | Put a card in front of the user for a decision         |
| `ask_owner_to_do(workspace, title, why, steps)`                          | Leave the user a job only a person can do by hand      |

`dispatch` also takes `card`: the task then starts in the card's workspace and the card follows it.

There is deliberately no tool to apply changes. That approval stays in the web UI.

## Telegram chats

The built-in coordinator can follow a Telegram channel or group through a bot. People there are not the user, so the chat is a third kind of sender next to the user and the reports, with limits of its own.

```mermaid
sequenceDiagram
    participant T as Telegram
    participant P as TelegramPoller
    participant B as TelegramBridge
    participant C as Coordinator
    participant A as Agents of the chat's workspace
    P->>T: getUpdates from the stored offset, held open
    T-->>P: a message, the moment it is written
    P->>B: receive, then store the new offset
    B->>B: store it, look up what the sender may do
    Note over B: Ignored: kept, and that is all
    B->>C: tell, as a channel_message block
    C->>C: one reply for all that waits, limited to the chat
    C->>A: dispatch, only in that workspace
    C->>T: reply_in_channel
    A-->>C: report, back into the same conversation
```

- **Listening.** One open `getUpdates` request per bot returns as soon as something is written (long polling), so nothing has to reach the computer from outside. The offset is stored after every message (`settings`), which is how a message is fetched once and a restart continues where it stopped. A bot that is in several connected chats still has one request.
- **Everything is kept.** Each message goes to `telegram_messages` with its sender and what Kahya did with it, also when the sender is ignored. What the coordinator and the user post is stored when it is sent. The Messaging pages read only this table and the coordinator's notes, never Telegram.
- **Who is heard.** `telegram_participants` holds one row per sender with a level: `ignore` (kept, never shown to the coordinator), `listen` (read, may be answered) or `command` (may also ask for work). Someone new gets the level the user chose for the chat, `ignore` unless changed. A person or bot is known by the id of the account; a post in a channel has none and is told apart by its signature, which is a display name.
- **One workspace, and one project if the user says so.** A chat belongs to one workspace and that cannot be changed. With `telegram_channels.project_id` its replies work in that project unless told otherwise, and `TaskService` refuses any other; two triggers keep the project inside the chat's workspace. A reply to it is a `CoordinatorTurn` limited to that workspace, so `list_workspaces` shows nothing else and a `dispatch` elsewhere is refused, exactly as for a report.
- **A conversation of its own.** Each chat has its own session of the coordinator's CLI and its own rows in `chat` (`conversation`). What the user said in the UI, or what another workspace reported, is therefore not in the memory that answers the chat. Reports of work the chat started return to that conversation through `turns.request_id`.
- **Who may start work.** Messages that arrive while the coordinator is busy are answered in one reply. That reply can start tasks only if one of them came from a sender with `command`; otherwise its budget is zero. On top of the limits of every reply, a chat has a number of task runs per 24 hours, counted in the database.
- **Writing in the chat.** `reply_in_channel` exists only in a reply to a chat and posts only there, at most three times per reply, and not at all when the user turned replies off (`Caller.authorizePost`). The final text of such a reply is not posted; it is a note for the user. The user can also write in the chat, as the bot.
- **Work gets a chat of its own.** A task for a card from a followed chat or from the board is listed in a chat about that card (`threads.card_id`, `CardChats`), which stands under the followed chat (`parent_id`). It shares the conversation `card:<id>` with what the coordinator does for the card. A reply there has no `channelId`, so the tool for writing in Telegram does not exist in it and `authorizePost` refuses. When the user writes, `cardChatBrief` hands over what is known of the work as data: the card, the original request, its tasks and the last reply. What the coordinator notes for the user in the followed chat is stored in the chat of the work it is about (`placeOfNote`); an answer to the user is not noted on the card, which guests can read.
- **The user's own words.** They follow a `[USER]` line, also in the followed chat itself, and are stored in `chat` with the role `user`. The workspace limit stays; the daily number does not apply, because the request is the user's (`Coordinator`, by the role of the message in `turns.request_id`). Such marks are taken out of what people write in Telegram (`channel-message.js`). A message can name a task of the same chat; any other is refused.
- **The token.** It is checked with Telegram when the chat is connected, kept in `~/.kahya/telegram/<id>.token` with mode 0600, never in the database or an answer of the API, and deleted when the chat is disconnected.

The rules of a chat are put in front of every turn rather than into the system prompt, so they hold for every CLI. They are still a prompt: what a sender with `listen` writes is in the same memory as a later request from someone with `command`. What code guarantees is the rest: the workspace, who can trigger a reply that starts work, how much, and where the coordinator can write. Applying changes stays with the user in the UI.

| Layer      | File                           | Job                                                             |
| ---------- | ------------------------------ | --------------------------------------------------------------- |
| `runtime`  | `telegram-api.js`              | The four calls of the Bot API; errors never carry the token     |
| `store`    | `telegram-store.js`            | Chats, senders and messages                                     |
| `services` | `telegram-channels.js`         | Settings and limits of a chat, who is heard, the token file     |
| `services` | `telegram-poller.js`           | One listening loop per bot, the offset, the connection state    |
| `services` | `telegram-bridge.js`           | Stores what arrives, hands it to the coordinator, posts replies |
| `services` | `coordinator.js`, `callers.js` | Conversations from outside and what a reply to one may do       |
| `tools`    | `channel.js`                   | `reply_in_channel`                                              |

## Boards

Each workspace has one board. A card is the unit the user follows: a request, a failure a bot reported, a question. It belongs to the workspace and optionally to one of its projects, and the page filters by project.

```mermaid
sequenceDiagram
    participant T as Telegram chat
    participant C as Coordinator
    participant B as Board
    participant U as User
    participant A as Agents of the workspace
    T->>C: a request or a bot's report
    C->>B: add_card, or ask_owner with one question
    U->>B: answers on the card
    B->>C: owner_decision, in that chat's conversation
    C->>A: dispatch with card
    A-->>B: the card moves with the task
```

- **Stages.** Six, with a fixed meaning because code moves cards by it: `inbox`, `decision`, `ready`, `doing`, `review`, `done`. `BoardProgress` listens to `task-queued`, `task-finished` and task changes and places a card by the tasks linked to it: a live task means `doing`, changes that wait for approval mean `review`, applied changes mean `done`, a failed task means `decision` with a question written by Kahya. It notes that a task ended and how, never what the agent wrote, so the report sharing setting keeps its meaning.
- **The standard.** Per workspace: the names of the six lanes, the card types with a template each, and rules in plain text (`board_standards`, one JSON document). A workspace without one gets the default. `get_board` returns it with the cards, which is how a coordinator learns the form a card should have. A type keeps its id when it is renamed.
- **Who may do what** is asked through the `Caller` contract. `canSee` decides whose board a caller reads and writes, so a reply to a Telegram chat only reaches the board of the chat's workspace. `authorizeCard` limits one reply of the built-in coordinator to twelve changes. `decides` is true for the user alone: only the user answers a card in `decision`, moves it out of there, sets `doing`, `review` or `done` by hand, archives a card or changes the standard. Everyone else can put a card in `inbox` or `ready`, edit it, comment and ask.
- **Work for a card.** `BoardService.start` dispatches through `TaskService`, so every limit of a task applies, and it refuses a workspace other than the card's. The link is a row in `board_card_tasks` whose two composite foreign keys make the database refuse a card and a task of different workspaces.
- **Decisions.** `ask_owner` stores the question on the card and as a note. The user's answer is a note of kind `decision`; `card-decided` is announced, and `TelegramBridge` hands it to the coordinator in the conversation of the chat the card came from, as an `<owner_decision>` block that may start work. The same words are stripped from what people write in the chat, so nobody there can write such a block. For a card without a chat `BoardFlow` passes it on, unless the owner assigns the card themselves.
- **Work starts by itself.** `BoardFlow` listens to `card-added`. A card the owner adds is handed to the coordinator in a conversation of its own (`card:<id>`), bound to the card's workspace and project; the limits of one request apply. If the reply leaves the card in `inbox` or `ready`, Kahya asks the owner, with what the coordinator said as the reason, once until the owner answered and always after an error. A card of a guest is not handed over: Kahya asks for approval first, and an answer to a question the guest wrote does not count as one. Cards of the coordinator and of the user's CLI are left to them. The switch is `auto` in the board's standard, on by default.
- **Work from a chat has a card.** `BoardService.dispatch` gives a task that a Telegram chat asked for a card when the coordinator names none, and a task from a reply about a card belongs to that card.
- **Notes** are only added. They hold what was said about a card and what happened to it.

| Layer      | File                  | Job                                                           |
| ---------- | --------------------- | ------------------------------------------------------------- |
| `store`    | `board-store.js`      | Cards, notes, links to tasks and the standard of a workspace  |
| `services` | `board-standard.js`   | The stages, the default standard and what a valid one is      |
| `services` | `board-service.js`    | Rules for reading and changing cards, deciding, starting work |
| `services` | `board-progress.js`   | Moves cards as their tasks change                             |
| `services` | `board-flow.js`       | Hands new cards and decisions to the coordinator              |
| `tools`    | `board.js`            | The board tools of a coordinator                              |
| `public`   | `board.js`, `card.js` | The lanes and the open card; `board-dialogs.js` for the forms |

## Chats

Every conversation is a chat (`threads`), with the tasks it led to under it (`tasks.thread_id`). There are three kinds: with the coordinator, with one account directly (the chat then stands for one task and its follow-ups), and a Telegram chat that is followed.

- **One workspace per chat.** A chat started for a workspace is bound to it. One that leaves the choice to the coordinator is bound by the first task it starts: `CoordinatorTurn` takes that workspace for the rest of the reply (`binds`), `ThreadService` writes it to the chat, and every later reply is created with it. Three triggers hold the database to the same rule: a task cannot be inserted into or moved to a chat of another workspace, and the workspace of a chat with tasks or cards cannot change.
- **Moving.** A chat that led to nothing can go to another workspace (`ChatService.move`). The coordinator's session for it is dropped then, so what it read in one workspace is not in the memory that works in the next. Archiving hides a chat; deleting removes its messages and session and leaves its tasks without a chat.
- **Models.** `threads.model` is what the coordinator answers with. `threads.work_account_id` and `work_model` are the user's choice of who works; they travel in the `CoordinatorTurn` and outrank what the coordinator passes to `dispatch`. `tasks.model` keeps the model of a task for its follow-ups.
- **A memory per chat.** The coordinator keeps one CLI session per conversation (`thread:<id>`, `telegram:<id>`), so what was said in one chat is not in the memory that answers another. The rules of a chat (`chatBrief`) go in front of every turn, and a `[USER]` line keeps them apart from what the user wrote.
- **Tasks find their chat.** A task started by a reply carries the chat of that reply. One for a card goes to the chat about that card, unless it was started in a chat of the user. One that comes without either, from a CLI of the user or without a coordinator, gets a chat with its account, and a review joins the chat of what it reviews (`ThreadService`, on `task-queued`).
- **Answers go back.** A decision on a card and a job done by hand are handed to the coordinator in the chat they came from, as `<owner_decision>` and `<owner_done>` blocks (`ChatService`); for a Telegram chat the bridge does it, with that chat's limits.
- **The update of an older database** turns the single chat there was into one chat, gives every Telegram chat one, and gives every other task a chat of its own.

### What waits for the user

`OwnerInbox` gathers four lists and settles none of them itself: cards in `decision` (`BoardService`), jobs to do by hand (`OwnerJobs`, table `owner_jobs`), tasks whose changes wait for approval, and agents that ask for a board (`GuestService`). A card carries the answer its asker suggests (`board_cards.suggestion`), so approving is one click. Only the user settles any of them (`Caller.decides`).

### Beside a chat

The panel is the page's own: which tabs are open is kept in the browser. What it shows comes from a few calls. `GET /api/tasks/:id/files` and `/file` read a task's copy through `copy-files.js`, which resolves a path first and refuses one that ends up outside the copy, since an agent can leave a link there. `/tty/:account?mode=shell&task=` opens a shell in the container of the account that ran the task, in that task's folder. `GET /api/accounts/:id/processes` lists what runs in a container without starting it, and a process is ended with `kill` inside the container.

### Guests of the boards

`createGuestApp` is a second server with four routes, started only when `KAHYA_GUEST_ADDRESS` is set. An agent asks (`POST /join`) and gets a code to read to the owner and a secret, of which only a hash is stored. Until the owner allows it, for one workspace and for reading or also writing, the secret opens nothing; a request nobody answers ends after 15 minutes. A granted guest acts as a `GuestCaller`: it sees one workspace, cannot start work or read a task, a report or a chat, and never decides. It gets the board tools only, bound to its workspace (`guestTools`), through the same script sandbox as a connected CLI.

## The menu

The menu shows each workspace with its chats, in folders the user made (`pin_folders`), and the things they pinned (`pins`). A chat is in the folder the user put it in, or else in the folder that collects its project (`pin_folders.project_id`). A chat and a pin stay under their own workspace and go only into a folder of it, which composite foreign keys repeat in the database. What can be pinned is a list of lookups by kind in `pin-targets.js`. The accounts of a workspace are on its own page; the menu says in a word when one runs or needs a login. The search asks the audit log, and a found conversation leads to its chat.

## Themes

`app.css` uses a variable for every colour of the interface, each with a light and a dark value (`light-dark()`). The standard theme is those values. Any other theme is a design file: the shipped ones are in `services/default-themes`, the user's own are kept as text in `themes`, and both take the same way:

1. `design-file.js` reads names with colours, fonts and corner sizes from the front matter or the text.
2. `theme-palette.js` gives the names their roles, works out what is missing and the version the file does not describe, and corrects contrast.
3. `theme-css.js` writes the result as `GET /theme.css`, loaded after `app.css`. A design with a frame of its own sets the same variables again for `#nav`.

A design file is untrusted: only parsed colours, plain font names and clamped sizes get into the style sheet. The choice is in `settings` and part of `/api/state`, so every open window follows it. To ship another theme, add its file and a line in `theme-service.js`.

## Scripting

A coordinator connected by scripting reads the tools once, as a TypeScript declaration (`GET /script/api`), and then writes one small JavaScript function per request (`POST /script`) instead of calling one tool per step. The idea follows Cloudflare's Code Mode.

- **Isolation.** `CodeSandbox` runs each script in a thread of its own, inside a QuickJS interpreter compiled to WebAssembly. There is no file system, network, timer or Node.js object inside.
- **Time.** A script may compute for five seconds and run for 110 seconds, or up to 590 when asked. Waiting for agents does not count as computing, and the server keeps answering meanwhile.
- **Permissions.** The only things a script can reach are functions made from the tools, each bound to the caller of the request. A script can do exactly what its connection could do over MCP.
- **Results.** The return value and the log come back, cut to 24,000 characters.

The full design, with the path of a script, the sandbox, the limits, the permission chain and the files involved, is in [Scripting](scripting.md).

## Audit log

`AuditLog` listens to `task-queued`, `task-finished` and `chat-message` and writes what was said to `audit.db`, a database of its own so that it never waits for the working one.

- **What is kept.** Requests with who sent them, replies and reports with which account wrote them, and errors. Code blocks are replaced by a note, and diffs, tool calls and logs are never written. Rows are only added.
- **Chats.** A task is one chat; so is each conversation with the built-in coordinator, and each Telegram chat with everything written in it. A chat carries the name of its task.
- **Search.** Every message gets a vector from the `Embedder`, in the background. A search joins two rankings by reciprocal rank fusion: words (SQLite FTS5, without accents, long words by their start) and meaning (cosine similarity over the vectors, read straight from the table). The default embedder is a multilingual sentence model running locally through transformers.js; without it `NgramEmbedder` compares letter groups, which needs nothing but knows no meaning.
- **Who reads it.** The user reads everything. A coordinator reads a chat only if it can see the workspace and reports are shared there (`Caller.canReadChats`); chats with the built-in coordinator and Telegram chats are for the user alone.

## Skills, guardians and profiles

`SkillSelector` puts together the skills of a task from three sources: what the sender named, skills marked `kahya-auto` for this kind of task (`software-architecture` and `static-analysis` for every task in a project), and skills whose description or trigger words appear in the request. The marks live under `metadata` in a skill's front matter, which CLIs pass over.

A guardian is a file of the same shape in `guardians/`. `GuardianRunner` runs after the agent and before the project's check command:

1. `ProjectCopy.changedSinceGuarded` lists the files that changed since the guardians last finished, so a follow-up is only checked for what it changed, and work whose guardian was cut off is checked next time.
2. `work-areas.js` tells the area of a file by its path. The words of the request do not matter. A guardian can name more folders.
3. Each guardian with files in its area runs once, on the same account, in the same copy, with a fresh session. That it runs is decided in code and not by a prompt.
4. Whether it changed something is read from the copy; that something is left open comes from its report. A guardian that fails does not undo the work, but the task shows it.

Either kind can come as a zip (`InstructionService.add`): `zip-archive.js` unpacks it in memory and refuses paths that leave the archive, links and more than 30 MB; `instruction-pack.js` finds the one `SKILL.md` and what lies next to it. The whole folder is installed in the container: a skill with the others of the task, a guardian in their place while it works. The agent image has Playwright and Chromium for scripts that look at an interface, because a container may not reach the hosts a browser is downloaded from.

`InstructionService` saves both kinds. A description that was left empty is written by `DescriptionWriter` in the background: by an account of the workspace the item belongs to, or for shared items by the coordinator's account, between two of its replies, when Kahya's tools are closed to it.

A profile (`agent-profiles.js`) is a predefined agent: instructions that are written into the request, so that every CLI receives them, and a few facts such as whether it needs a project. `research` is the first one.

## Running as an app

`kahya install` (macOS) writes a login service to `~/Library/LaunchAgents`, which starts the server when you log in, and `~/Applications/Kahya.app`, whose only job is to open the window. Both point at this checkout and the data stays in `KAHYA_HOME`; `kahya uninstall` removes them and leaves the data. The web UI also carries a manifest, so a browser can install it as an app.

## Adding a CLI

Users can define a simple CLI in the UI. For full support, add an adapter in `src/engines` that follows the contract in `engine.js` and list it in `index.js`. The contract tests pick it up automatically.

## Known gaps

- The proxy cannot tell what is sent to an allowed host, and only HTTP and HTTPS can leave; git over SSH does not work in a container.
- A chat with the coordinator that has not started a task yet belongs to no workspace, so until then its memory could hold a question about any of them. From its first task on it is bound.
- A task that is running cannot be written to; the user can stop it and write once it ended.
- The address for guests of the boards is set when Kahya starts (`KAHYA_GUEST_ADDRESS`) and speaks plain HTTP. Anything beyond the own computer or a private network needs a tunnel or a VPN that encrypts.
- The desktop app has no Apple certificate, so macOS does not let it install its own updates, and its installers and Windows and Linux as a whole were not run yet (see [desktop.md](desktop.md)).
- Telegram messages that wait for the coordinator when the server stops are kept and shown, but not answered afterwards. Edited messages are not followed and files are not fetched; a photo is noted as `[photo]` with its caption.
- In a group, Telegram decides what a bot sees: all messages only without privacy mode or as an administrator, and those of other bots only in some cases (bot-to-bot communication, since Bot API 10.0). A channel delivers every post.
- A bot that is connected for the first time delivers what was written in the last 24 hours, as if it were new.
- The coordinator answers one conversation at a time, so a busy chat delays the user's own chat with it.
- A new card or a decision on one reaches the coordinator only while a coordinator account exists; like every waiting message it is lost when the server stops first. The card and the decision stay on the board, and the card can be assigned by hand.
- A board has no order of its own inside a lane (cards are sorted by priority, then by the latest change), no due dates and no lanes beyond the six. Cards do not appear in the audit log, except a decision that is passed to a chat.
- Whether a coordinator keeps the board up to date is a matter of its prompt. What code guarantees is which board it can reach, that it cannot settle a decision or finish a card, and where a card's work runs.
- Its message queue is in memory, so undelivered reports are lost on restart. Tasks are not.
- Only Claude Code and Codex say when a limit resets; other accounts are tried again after 30 minutes.
- If the project changed in a conflicting way, the patch is rejected as a whole and there is no assisted merge.
- Old copies and idle containers are not cleaned up, and a workspace cannot be deleted in the UI. Deleting an account is the way to remove its container, its login and its copies.
- The search by meaning compares a query with every stored vector. That takes milliseconds for tens of thousands of messages; far beyond that it needs an index.
- The audit log has no retention setting, and what an agent says outside a code block is kept even if it quotes code.
- The area of a file is guessed from its path. A project with unusual folders has to name them in the guardian.
- What a guardian wrote is kept with the task but not in the audit log.
- Skills are matched by words, in English and Turkish. A request in another language only gets the skills that belong to every task of its kind.
- Installing as an app is only implemented for macOS.
- Whether a CLI runs `kahya run` with a script on standard input without asking depends on how it matches the skill's `allowed-tools` line. That has not been confirmed for every CLI.
- A script that needs longer than its time limit is ended; tasks it started keep running, and the coordinator has to look at them again with a new script.
