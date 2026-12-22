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
6. The report block at the end of the reply is extracted and the diff is counted.
7. The user applies or dismisses the changes. Applying patches the original folder and does not commit.

A follow-up goes to the same account, the same session and the same copy. When a limit is reached, the task stops with the status "Limit reached"; it is never moved.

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
- **Any other folder, including a subfolder of a repository:** files are copied, except `.git`, `node_modules`, `.venv`, `venv`, `.env` and `.DS_Store`.

Other secret files are copied unless Git ignores them. That includes `.env.local`, and an `.env` that is committed. Dependencies are usually missing, so the CLI may need to install them in the copy.

### 2. Work

The CLI edits files directly in the copy. Your editor, branch and running programs are not affected. Several accounts can work on the same project because each task has its own copy.

### 3. Diff

The server compares the copy with the starting state it recorded before the CLI ran. That record is outside the container, so the changes are found even if the CLI commits or rewrites the history in its copy. New files that match `.gitignore` are not part of the diff.

### 4. Apply

**Apply to project** runs on your computer:

1. `git apply --check` tests the whole patch against your folder as it is now.
2. If any part does not fit, nothing is written and you see the error.
3. Otherwise `git apply` edits, creates and deletes the files in your working folder.

Nothing is staged, committed or pushed, and commits made in the copy are not transferred. Edits you made in the meantime are kept, as long as they do not touch the same lines. There is no undo button; use Git to review or revert the result.

**Dismiss** leaves your folder as it is and keeps the copy. **Continue** works in the same copy, so it does not see edits you made to the project after the copy was created. Changes you already applied become the new starting state, so the next diff holds only what is new.

The code is in `src/runtime/project-copy.js`; the mount is set in `src/runtime/docker-runtime.js`.

## Isolation

| What         | How                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------- |
| Login        | One container and one volume per account                                                 |
| Code         | Only copies for that account are mounted, never the original folder                      |
| Tasks        | Composite foreign keys tie a task's account and project to its workspace                 |
| Network      | One Docker network per workspace                                                         |
| Git          | The host uses a separate git directory and ignores hooks and settings from the copy      |
| Coordinators | Every caller goes through the `Caller` contract, which decides what it can see and start |

Containers run without extra capabilities and with memory, CPU and process limits.

## Coordinators

### Your own CLI

Each connection has its own token and a folder in `~/.kahya/connections` with the MCP settings, instructions and as many tool restrictions as that CLI supports. Only a hash of the token is stored in the database. Disconnecting invalidates it at once.

A connection can cover all workspaces or just one. A connection to all workspaces sees reports from all of them in one conversation, so it could carry information from one to another. Use one connection per workspace when that matters.

### Built-in coordinator

It runs in a container without project folders and can only use the MCP tools, only while it is replying. A reply triggered by a report can start work in that report's workspace only.

### MCP tools

| Tool                                                            | Purpose                                                |
| --------------------------------------------------------------- | ------------------------------------------------------ |
| `list_workspaces`                                               | Workspaces, projects, accounts, load, quota and skills |
| `dispatch(workspace, project, account, prompt, skills, reason)` | Send a task                                            |
| `continue_task(task_id, prompt)`                                | Follow up in the same session                          |
| `recent_tasks(workspace)`                                       | Latest tasks and their reports                         |
| `get_task(task_id, wait_seconds)`                               | Status and report; external CLIs only                  |
| `cancel_task(task_id)`                                          | Stop a task; external CLIs only                        |

There is deliberately no tool to apply changes. That approval stays in the web UI.

## Adding a CLI

Users can define a simple CLI in the UI. For full support, add an adapter in `src/engines` that follows the contract in `engine.js` and list it in `index.js`. The contract tests pick it up automatically.

## Known gaps

- Containers have open network access, including to services on the host. An egress allow list would close this.
- The built-in coordinator uses one conversation for all workspaces.
- Its message queue is in memory, so undelivered reports are lost on restart. Tasks are not.
- Tasks do not resume by themselves after a limit resets.
- If the project changed in a conflicting way, the patch is rejected as a whole and there is no assisted merge.
- Old copies and idle containers are not cleaned up, and accounts and workspaces cannot be deleted in the UI.
