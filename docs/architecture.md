# Architecture

## Goal

Each workspace has its own AI accounts and its own project folders, and the two never mix. The coordinator, whether it is your own CLI or the built-in chat, only suggests where a task goes. The server decides whether that is allowed.

## Components

```mermaid
flowchart TB
    UI[Web UI] -->|JSON, WebSocket| HTTP[http]
    CLI[Your own CLI] -->|MCP with its own token| MCP[mcp]
    COORD[Built-in coordinator container] -->|MCP, only during a reply| MCP
    HTTP --> SVC[services]
    MCP --> SVC
    SVC --> STORE[store: SQLite]
    SVC --> ENG[engines: CLI adapters]
    SVC --> RUN[runtime: Docker, git, project copies]
    RUN --> C1[Account container]
    RUN --> C2[Account container]
    C1 --> PROXY[Proxy container of the workspace]
    C2 --> PROXY
    PROXY --> NET[Listed hosts]
```

| Folder     | Responsibility                                                                         |
| ---------- | -------------------------------------------------------------------------------------- |
| `engines`  | One adapter per CLI: how to log in, run, parse output, read quota and connect over MCP |
| `services` | Rules for workspaces, accounts, tasks, skills, connections and the coordinator         |
| `store`    | SQLite access and versioned migrations                                                 |
| `runtime`  | Containers, isolated git and project copies                                            |
| `mcp`      | Tools offered to coordinators                                                          |
| `http`     | REST API, WebSockets, terminal and access checks                                       |
| `public`   | Web UI in plain JavaScript modules, without a build step                               |

The server runs directly on your computer and uses Node.js, Fastify, dockerode, the MCP SDK and SQLite.

## Life of a task

1. `TaskService.dispatch` resolves the workspace, project and account and rejects any mismatch.
2. The task is queued. Each account runs one task at a time.
3. `ProjectCopy` copies the project, including uncommitted changes, into the account's work folder.
4. Selected skills are installed in the container and the CLI starts.
5. The adapter turns the output into common events, which are stored and streamed to the UI.
6. The report is read and the diff is counted. Claude Code returns the report as fields that follow a schema; for other CLIs, and as a fallback, it is a labelled block at the end of the reply.
7. The user applies or dismisses the changes. Applying patches the original folder and does not commit.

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

### Container updates

A container carries the id of its image and a version of its options as labels. If either is out of date, it is replaced the first time the account is used after the server starts, never while the server runs, because a task or terminal could be active in it.

## Coordinators

### Your own CLI

Each connection has its own token and a folder in `~/.kahya/connections` with the MCP settings, instructions and as many tool restrictions as that CLI supports. Only a hash of the token is stored in the database. Disconnecting invalidates it at once.

A connection can cover all workspaces or just one. A connection to all workspaces sees reports from all of them in one conversation, so it could carry information from one to another. Use one connection per workspace when that matters.

### Built-in coordinator

It runs in a container without project folders and can only use the MCP tools, only while it is replying. A reply triggered by a report can start work in that report's workspace only.

Because such work leads to new reports, a chain could go on without the user. Every turn therefore stores the chat message it goes back to (`turns.request_id`). One reply can start 8 tasks and one message 20 runs in total, counted in the database, so a restart does not reset it. After that the coordinator has to ask the user.

### MCP tools

| Tool                                                            | Purpose                                                |
| --------------------------------------------------------------- | ------------------------------------------------------ |
| `list_workspaces`                                               | Workspaces, projects, accounts, load, quota and skills |
| `dispatch(workspace, project, account, prompt, skills, reason)` | Send a task                                            |
| `continue_task(task_id, prompt)`                                | Follow up in the same session                          |
| `review_task(task_id, account)`                                 | Have another account of the workspace review changes   |
| `recent_tasks(workspace)`                                       | Latest tasks and their reports                         |
| `get_task(task_id, wait_seconds)`                               | Status and report; external CLIs only                  |
| `cancel_task(task_id)`                                          | Stop a task; external CLIs only                        |

There is deliberately no tool to apply changes. That approval stays in the web UI.

## Adding a CLI

Users can define a simple CLI in the UI. For full support, add an adapter in `src/engines` that follows the contract in `engine.js` and list it in `index.js`. The contract tests pick it up automatically.

## Known gaps

- The proxy cannot tell what is sent to an allowed host, and only HTTP and HTTPS can leave; git over SSH does not work in a container.
- The built-in coordinator uses one conversation for all workspaces until the user starts a new one.
- Its message queue is in memory, so undelivered reports are lost on restart. Tasks are not.
- Only Claude Code and Codex say when a limit resets; other accounts are tried again after 30 minutes.
- If the project changed in a conflicting way, the patch is rejected as a whole and there is no assisted merge.
- Old copies and idle containers are not cleaned up, and accounts and workspaces cannot be deleted in the UI.
