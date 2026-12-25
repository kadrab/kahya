# Scripting

How a CLI of your own, such as Claude Code, hands work to Kahya's agents by writing a script. For the system as a whole, see [Architecture](architecture.md).

## In short

A coordinator connected by scripting does not call one tool per step. It reads the tools once, as a TypeScript declaration, and then writes one small JavaScript function per request. Kahya runs that function in a sandbox and returns only what the function returns. The idea and the wording of the instructions follow Cloudflare's Code Mode.

1. On the Connections page you create a scripting connection. Kahya writes a token, a launcher and a skill for the CLI.
2. When the CLI wants to delegate, the skill has it read the API with `kahya api`: 12 functions as a TypeScript declaration.
3. The CLI writes a script and sends it with `kahya run`. One script can start several tasks, wait for them and filter the results.
4. Kahya runs the script in a thread of its own, inside QuickJS. All the script can reach is the `kahya` object.
5. Every call goes to a tool on the server. The tool runs with the permissions of the connection; a script cannot widen them.
6. The return value and the log come back as JSON, 24,000 characters at most.

```js
async () => {
  const [workspace] = await kahya.listWorkspaces();
  const sent = await Promise.all([
    kahya.dispatch({ workspace: workspace.id, project: "api", prompt: "Fix the failing login test" }),
    kahya.dispatch({ workspace: workspace.id, profile: "research", prompt: "Which rate limiters fit a Fastify API?" }),
  ]);
  const done = await kahya.waitForTasks({ task_ids: sent.map((task) => task.id), wait_seconds: 90 });
  return done.map(({ id, status, approval, report, answer }) => ({ id, status, approval, report, answer }));
};
```

## Where it sits

Scripting is not a second way to get permissions. It is a second translation of the same tools: `mcp` offers them as MCP tools, `scripting` as a typed API.

```mermaid
flowchart TB
    CLI[Your own CLI, the coordinator] -->|kahya run, a script| CMD[cli: the kahya command]
    CLI -.->|MCP, the other connection type| MCP[mcp]
    CMD -->|POST /script with the token of the connection| ROUTE[http: script-route]
    ROUTE -->|types and rules for kahya api| SCR[scripting: tools as a TypeScript API]
    ROUTE -->|script and tools of this caller| RUNNER[services: ScriptRunner]
    RUNNER --> SANDBOX[runtime: CodeSandbox, one thread per script]
    SANDBOX -->|each call of the script| TOOLS[tools: 12 tools, each bound to a caller]
    MCP --> TOOLS
    TOOLS --> SVC[services: TaskService, AuditLog and others]
    SVC --> AGENTS[Agents, one container per account]
```

There is deliberately no tool that applies changes to a project. That approval stays with the user, in the web UI.

## Compared with MCP

The tools are the same. What differs is who runs the loop.

```mermaid
sequenceDiagram
    participant M as Model
    participant K as Kahya
    Note over M,K: MCP, every step passes through the model
    M->>K: list_workspaces
    K-->>M: every workspace
    M->>K: dispatch
    K-->>M: task summary
    M->>K: dispatch
    K-->>M: task summary
    M->>K: wait_for_tasks
    K-->>M: every result
    Note over M,K: Scripting, one script
    M->>K: script
    Note right of K: listWorkspaces()<br/>dispatch() twice, side by side<br/>waitForTasks()
    K-->>M: what the script chose to return
```

Four model turns with four raw results in the conversation become one turn with the fields the script picked. The API is read once per session: 12 functions with their rules and an example, a little under 7,000 characters (`GET /script/api`).

## Life of a script

```mermaid
sequenceDiagram
    participant C as Your CLI
    participant K as kahya command
    participant S as Kahya server, main thread
    participant Q as Sandbox, its own thread
    participant A as Agents in containers
    C->>K: kahya run, script on standard input
    K->>S: POST /script with the token of the connection
    S->>S: token to ClientCaller, tools bound to it
    S->>Q: start a thread with the code and the function names
    Q->>S: call dispatch, twice
    S->>A: check the input, queue the tasks
    S-->>Q: two task summaries
    Q->>S: call waitForTasks
    Note over Q: the script waits, its computing time does not run
    A-->>S: reports
    S-->>Q: task results
    Q->>S: done, with the result
    S->>S: end the thread, cut the answer to size
    S-->>K: ok, result, logs, calls
    K-->>C: JSON, exit code 0 or 1
```

1. The skill tells the CLI to run the launcher of its connection. `kahya api` prints the declaration and the rules, `kahya run` sends a script from a file or standard input.
2. `script-route.js` has `ClientService` turn the token into a `ClientCaller` and creates the tools for that caller.
3. `ScriptRunner` makes one function per tool. Each validates its input with the tool's zod schema, exactly as over MCP, and notes the call.
4. `CodeSandbox` starts a thread for the script and answers its calls. While a call is open the script only waits, so the server keeps serving everything else.
5. The return value, what was written with `console.log` and the names of the tools that were called come back as JSON. The command exits with 1 when the script failed.

## Sandbox

A script is code that a model wrote, so it is treated as untrusted. It runs inside three rings and reaches the outside through one channel that carries text.

```mermaid
flowchart LR
    subgraph MAIN["Kahya process, main thread"]
        FN["Tool functions<br/>bound to the caller of this request"]
        subgraph WORKER["Worker thread, one per script"]
            subgraph QJS["QuickJS compiled to WebAssembly"]
                SCRIPT["Script<br/>sees only kahya and console"]
            end
        end
    end
    SCRIPT -->|"call: id, name, JSON"| FN
    FN -->|"answer: id, JSON or an error"| SCRIPT
```

- **Interpreter.** QuickJS has no file system, network, timer, module loader or Node.js object. The script gets a frozen `kahya` object and a `console`; both are thin wrappers around two host functions, one that asks for a call and one that writes a log line. `node:vm` is not used because it is not a security boundary.
- **Thread.** Each script has a thread of its own. A script that never stops keeps only itself busy, and ending the thread ends it for certain.
- **Bridge.** Nothing but JSON text crosses between the thread and the server, so no object is shared. The server only calls a function whose name it handed out itself; a name such as `constructor`, which every object inherits, is refused.

| Limit                     | Value              | When it is reached                                                       |
| ------------------------- | ------------------ | ------------------------------------------------------------------------ |
| Length of a script        | 100,000 characters | The request is refused                                                   |
| Computing time            | 5 seconds          | The script is interrupted; waiting for agents does not count             |
| Overall time              | 110 seconds        | The thread is ended; `run --seconds` allows up to 590                    |
| Memory of the interpreter | 64 MB              | The script ends with an out-of-memory error                              |
| Heap of the thread        | 192 MB             | The thread ends and the error is reported                                |
| Log                       | 200 lines          | Further lines are dropped                                                |
| Size of the answer        | 24,000 characters  | The logs are cut first, then the result, and the answer says `truncated` |
| One call that waits       | 590 seconds        | Over MCP the same tool waits 45 seconds at most                          |

The default of 110 seconds stays below the two minutes most CLIs give a shell command.

## Permissions

A script decides nothing about permissions. The functions are bound to the caller before the script starts, and all the script can supply is their input.

```mermaid
flowchart LR
    T[Token in connection.json] --> H[Hash looked up in clients]
    H --> C[ClientCaller]
    C --> F[Tools bound to that caller]
    S[Script] -->|input only, checked with zod| F
    F --> TS[TaskService asks the caller]
    TS --> DB[(Composite foreign keys)]
    TS -->|workspace outside the connection| R[Refused with 403, nothing starts]
```

A script can therefore do exactly what its connection could do over MCP. The script of a connection limited to one workspace cannot start, read or stop a task in another one, and does not find that workspace's chats in the audit log.

## What a connection puts on disk

| File                                         | Holds                                                          | Mode    |
| -------------------------------------------- | -------------------------------------------------------------- | ------- |
| `~/.kahya/connections/<id>/connection.json`  | Address of the server and the token                            | 0600    |
| `~/.kahya/connections/<id>/kahya`            | Launcher: points at the file next to it and starts the command | 0700    |
| `~/<skill folder of the CLI>/kahya/SKILL.md` | When to delegate and the path of the launcher                  | default |

The skill folder comes from the adapter (`skillsDir`), for Claude Code `~/.claude/skills`. The skill holds neither the token nor the API, so it does not go stale; its `allowed-tools` line names the launcher. If a skill named `kahya` is already there, the new one is named after the connection. Disconnecting removes all three files, the skill only if it still names this launcher.

## Where the code is

| Layer       | File                                        | Job                                                                       |
| ----------- | ------------------------------------------- | ------------------------------------------------------------------------- |
| `cli`       | `main.js`, `connection.js`                  | `kahya api` and `kahya run`; reads the token and talks HTTP               |
| `http`      | `script-route.js`                           | `GET /script/api` and `POST /script`; turns the token into a caller       |
| `scripting` | `declarations.js`, `guide.js`               | TypeScript declaration from the zod schemas, and what a coordinator reads |
| `tools`     | `delegation.js`, `history.js`               | The 12 tools: name, zod input, return type, function bound to a caller    |
| `services`  | `script-runner.js`                          | Binds tools to functions, validates input, cuts the answer to size        |
| `services`  | `client-service.js`, `coordinator-skill.js` | Creates and removes a connection: token, launcher, skill                  |
| `services`  | `callers.js`                                | What each caller can see and start                                        |
| `runtime`   | `code-sandbox.js`                           | Main side: starts the thread, answers calls, keeps time, ends it          |
| `runtime`   | `code-sandbox-worker.js`                    | Thread side: QuickJS, the count of computing time, the `kahya` object     |

A new capability is added once, in `tools`, and appears over MCP and in scripts without further work.

## Tests

`test/scripting.test.js` covers the sandbox (nothing reachable but the given functions, a script that never stops is ended while the server keeps answering), one script that sends tasks to several agents and waits for them, the refusal of other workspaces for a limited connection, wrong input and long output, the skill and what disconnecting removes, and the command line. `test/registry.test.js` covers the stored name of the connection type.

## Not confirmed yet

- An end-to-end run with a signed-in account in Docker. The tests use a fake runtime.
- That a CLI picks up the skill by itself when asked to delegate.
- That a CLI runs `kahya run` with a script on standard input without asking. That depends on how it matches the skill's `allowed-tools` line.

A script that needs longer than its time limit is ended. Tasks it started keep running, and the coordinator looks at them again with a new script.
