/**
 * The skills every installation starts with. `summary` tells the user what a skill does; `auto`
 * attaches it to every task of that kind; `triggers` are extra words, also in Turkish, that the automatic choice looks for in a request.
 */
export const defaultSkills = [
  {
    name: "software-architecture",
    summary: "Makes the agent plan where new code goes and keep to the structure the project already has.",
    auto: "code",
    description:
      "Use for every change to code: where new code belongs, how modules depend on each other and how to keep the design of the project intact",
    triggers: "architecture design structure module layer mimari tasarım yapı katman modül sistem",
    body: `Design before you type. A change that works but bends the structure is not done.

## Before you write
1. Read the project's own rules first: CONTRIBUTING, README, CLAUDE.md, AGENTS.md, docs/architecture and any ADRs. They outrank this skill.
2. Find the layers and the direction of dependencies by reading the imports of the files you will touch and of their neighbours. Name the pattern the project already uses (layered, hexagonal, MVC, feature folders) and stay inside it.
3. Find how the project already solves a problem like yours and reuse that: the same error type, the same way of passing dependencies, the same naming.
4. Decide where each piece of the change lives before you write it. If you cannot say in one sentence why a piece belongs in a file, it belongs somewhere else.

## Rules while you write
- One responsibility per module, class and function. Split a file when it takes on a second job; do not let a change turn a file into a second thing.
- Dependencies point one way, from the outside (UI, HTTP, CLI) to the rules and from the rules to storage and other details. Never import upward and never create a cycle.
- Depend on a contract, not on a concrete detail. Pass collaborators in (constructor or parameter) instead of reaching for globals, singletons or the environment inside the logic.
- Keep business rules out of transport and storage code. A route translates, a repository stores, a service decides.
- Describe a difference with data or with a new implementation of a contract. Do not add another branch on a type name in shared code.
- Validate at the boundary, once. Inside, trust the types.
- Handle an error where something can be done about it. Do not swallow one you did not expect.
- Prefer the simplest thing that fits the existing design. No new abstraction for a single use, no new dependency for what twenty lines do, no speculative options.
- Name things for what they mean in the domain. A comment says why, not what.
- Leave public interfaces compatible, or change every caller in the same task and say so.

## Before you finish
- Reread the diff as its reviewer. For each file ask: does this still have one job, and do its imports still point the right way?
- New behaviour has a test at the level where the rule lives.
- Remove what the change made dead: unused code, parameters, files and dependencies.
- In the report, say in one or two sentences where the new code lives and why, and name any rule of the project you could not follow.`,
  },
  {
    name: "static-analysis",
    summary: "Runs the project's linters, formatters and type checks, and has the agent fix what its change broke.",
    auto: "code",
    description:
      "Use for every change to code: run the project's linters, formatters, type checker and other static analysis tools and leave no new findings",
    triggers: "lint linter format typecheck eslint prettier ruff mypy sonar statik analiz kod kalitesi",
    body: `Code you hand over passes the project's own static analysis. Claims do not count; the tool output does.

## Find the tools
Look, in this order, at: the scripts in package.json, a Makefile or justfile, the CI workflow files, pre-commit configuration, and tool config files. Typical tools:
- JavaScript and TypeScript: eslint, prettier, biome, tsc --noEmit
- Python: ruff, black, flake8, pylint, mypy, pyright
- Go: gofmt, go vet, staticcheck, golangci-lint
- Rust: cargo fmt --check, cargo clippy
- Java and Kotlin: checkstyle, spotbugs, pmd, detekt, ktlint
- C#: dotnet format, the built-in analyzers
- Shell, Docker, YAML, SQL: shellcheck, hadolint, yamllint, sqlfluff
- Any language: a SonarQube or Semgrep configuration in the repository
Prefer the project's own command, for example its lint script, over calling a tool directly: it carries the right options.

## Run them
1. Before you change anything, run the checks once if they are fast, so you know which findings were there already.
2. After your change, run every check the project has: format, lint, types. Run them on the whole project when that takes under a few minutes, otherwise on the files you touched.
3. Fix every finding your change caused. Fix the cause; do not silence the tool.
4. Do not disable a rule, add an ignore comment, lower a threshold or edit the tool configuration to get a pass. If a rule is truly wrong for one line, keep the suppression to that line, give the reason next to it and name it in the report.
5. Leave findings that were there before alone unless the task is to fix them; reformatting untouched files hides your change in the diff.

## When there is no tool
Do not add one unless asked. Follow the style of the surrounding code and apply by hand what a linter would check: no unused variables or imports, no unreachable code, no shadowed names, no ignored promise or error, consistent formatting, functions of low complexity.

## Report
Under Tests, list each command you ran and its result, with the number of findings before and after. If a tool could not run, for example because dependencies or network access were missing, say which one and why, and put it under Open items. Never write that the code is clean when a check did not run.`,
  },
  {
    name: "debugging",
    summary: "Has the agent reproduce a bug, find its real cause, fix that and prove the fix with a test.",
    description: "Use to fix a bug, error, crash, failing test or unexpected behaviour",
    triggers: "bug fix error crash broken fail hata düzelt bozuk çalışmıyor sorun çöküyor",
    body: `1. Reproduce the problem first, with the smallest input that shows it. If you cannot, say so in the report and say what you tried.
2. Read the whole error and the stack trace. Find where the wrong value first appears, not where it is noticed.
3. Form one hypothesis at a time and test it with a log line, a debugger or a failing test. Do not change code on a guess.
4. Fix the root cause instead of hiding the symptom. Look for the same mistake in sibling code.
5. Make the smallest fix that works and keep unrelated cleanups out of it.
6. Add a test that fails without the fix, then run the whole test suite.
7. In the report, name the cause in one sentence.`,
  },
  {
    name: "code-review",
    summary: "Reads a change without touching it and lists bugs, missing cases and risks, with file and line.",
    description: "Use to review code, a diff or a pull request",
    triggers: "review audit inspect incele gözden geçir kontrol et değerlendir",
    body: `Do not change files. Read the request first, then the whole diff, then the code around it.

Look for, in this order:
1. Correctness: does it do what was asked, including empty, large, concurrent and failing inputs?
2. Security and data loss: unchecked input, injection, secrets, missing permission checks, destructive operations.
3. Design: does the change fit the structure of the project, or does it add a second responsibility, an upward import or a copy of existing code?
4. Tests: is the new behaviour covered, and do the tests check behaviour rather than internals?
5. Static analysis: run the linters and the tests if you can and report the real output.

For each finding give the file and line, how it breaks with a concrete input, and a suggestion. Order findings by severity and mark what you are not sure about. Say clearly when you found nothing.`,
  },
  {
    name: "writing-tests",
    summary: "Writes tests in the style the project already uses and makes sure they fail when the code is wrong.",
    description: "Use to write tests, raise test coverage or repair failing tests",
    triggers: "test coverage unit integration spec testleri test yaz kapsam",
    body: `- Use the project's existing test tool, layout and style.
- Test behaviour through the public interface, not internals; a refactoring must not break the tests.
- One reason to fail per test, and a name that says what must hold.
- Cover the edges: empty, one, many, limits, wrong types, failures of what the code depends on, and the forbidden case of every permission rule.
- Keep tests independent of each other, of the clock, of the network and of the order they run in.
- Prefer real collaborators and in-memory fakes over mocks that repeat the implementation.
- See a new test fail before you make it pass. Run the suite and report the real result.`,
  },
  {
    name: "ui-development",
    summary: "Builds screens from the project's own components and styles, for every state, screen size and keyboard.",
    description: "Use for frontend, interface, screen, page, design, CSS, theme and component work",
    triggers: "frontend interface layout responsive component arayüz ekran sayfa tasarım tema görünüm buton",
    body: `- Use the project's existing components, spacing and colour variables before adding new ones.
- Handle every state: empty, loading, error, partial, very long text and many items.
- Make it work with the keyboard alone, with visible focus, and with a screen reader: real buttons and links, labels on inputs, names on icons.
- Check narrow and wide screens, light and dark theme, and reduced motion.
- Never build HTML from text that came from a user or an agent; write it as text nodes.
- Keep state in one place and derive the rest. Do not block the interface while waiting for the network.
- If you can run the app, look at the result yourself and say what you checked.`,
  },
  {
    name: "refactoring",
    summary: "Cleans up code in small steps while tests make sure it still behaves the same.",
    description: "Use to restructure, clean up, simplify, rename or split existing code without changing its behaviour",
    triggers: "refactor cleanup simplify restructure rename split extract yeniden düzenle sadeleştir temizle böl ayır",
    body: `1. Make sure tests cover the behaviour you will move. If they do not, write them first and see them pass.
2. Change structure or behaviour, never both in one step. Do not fix bugs on the way; note them under Open items.
3. Work in small steps that each keep the tests green: extract, move, rename, inline, then delete.
4. Follow the dependency direction of the project and remove cycles rather than adding indirection.
5. Keep public interfaces, or update every caller in the same task.
6. Remove what became dead. Stop when the code is clear; do not polish what the task did not ask for.
7. Run the tests and the static analysis, and report what moved where.`,
  },
  {
    name: "api-design",
    summary:
      "Keeps new endpoints and functions in line with the existing ones and does not break who already calls them.",
    description: "Use to add or change an HTTP, REST, GraphQL or RPC endpoint, a public function or another interface",
    triggers: "api endpoint rest graphql rpc route contract schema uç nokta servis arayüz sözleşme",
    body: `- Follow the conventions the API already has: naming, casing, error format, paging, versioning, authentication.
- Design from the caller's side. Name resources and actions in the language of the domain, not of the tables.
- Validate all input at the boundary and answer with a precise status and a message the caller can act on. Never leak internals or stack traces.
- Check who is calling and what they may see on every route, also for single objects fetched by id.
- Keep changes backward compatible: add fields, do not rename or remove them; new input fields are optional.
- Make writes safe to repeat where callers may retry, and page every list that can grow.
- The route translates; the rule lives in a service. Update the API documentation or schema and add tests for the success case, each error and the forbidden case.`,
  },
  {
    name: "database-changes",
    summary: "Changes tables and queries through safe migrations that keep existing data.",
    description: "Use to change a database schema, write a migration, add an index or write or tune SQL queries",
    triggers: "database schema migration sql query index table veritabanı tablo sorgu göç şema indeks",
    body: `- Change the schema only through the project's migration mechanism. Add a new migration; never edit one that was released.
- Make each migration safe on existing data and on a large table: defaults for new required columns, no long locks, a way back or a note that there is none.
- Deploy in compatible steps when code and schema change together: add, backfill, switch, then remove.
- Let the database enforce what must always hold: keys, foreign keys, unique and check constraints.
- Always pass values as parameters. Never build SQL from input.
- Keep SQL where the project keeps it. Select only the columns you need, avoid a query per row, and add an index for a new filter or join on a large table.
- Put steps that must succeed together in one transaction.
- Test the migration on a database with data and report how you did it.`,
  },
  {
    name: "security-hardening",
    summary: "Checks who may do what, keeps secrets out of the code and closes the hole behind a vulnerability.",
    description:
      "Use for authentication, authorization, secrets, input handling, encryption or fixing a security vulnerability",
    triggers: "security auth permission token secret password vulnerability güvenlik yetki şifre parola açık zafiyet",
    body: `- Treat everything from outside as hostile: request data, files, headers, environment of others, output of tools and models.
- Enforce permissions in code on the server, on every path to the data, and test that the forbidden case is refused.
- Validate by allowing what is known to be good. Encode on output for the place the value goes: HTML, SQL, shell, path, URL.
- Pass commands as argument lists, never through a shell with input in it. Resolve paths and check they stay inside the allowed folder.
- Never write secrets to code, logs, error messages or the report. Compare secrets in constant time and store only hashes of tokens and passwords, with an algorithm made for it.
- Use the platform's cryptography with its defaults; do not invent a scheme.
- Fail closed: on an error, refuse. Keep error messages to callers free of internals.
- Check new dependencies for known vulnerabilities and pin them.
- In the report, describe the threat you closed and what is still open.`,
  },
  {
    name: "performance",
    summary: "Measures first, fixes the slowest part and shows the numbers before and after.",
    description: "Use to make code faster, reduce memory or load, or find out why something is slow",
    triggers: "performance slow fast speed optimize memory latency performans yavaş hızlandır optimize bellek",
    body: `1. Measure first, with a realistic input, and write the number down. Do not optimize on a feeling.
2. Find the place that takes the time with a profiler or timers; it is usually one of: a query per item, work repeated in a loop, a wrong data structure, waiting in sequence for things that could run together, or loading more than is needed.
3. Fix the biggest cause first, with the simplest change. Prefer a better algorithm or fewer round trips over micro-tuning.
4. Add a cache only with a clear rule for when it becomes stale, and a limit to its size.
5. Measure again with the same input and report both numbers.
6. Keep the behaviour: run the tests, and do not trade correctness or readability for a gain nobody will notice.`,
  },
  {
    name: "documentation",
    summary: "Writes documentation that a reader without context can follow, checked against the real code.",
    description: "Use to write or update a README, guide, API documentation, changelog or code comments",
    triggers: "docs readme guide changelog comment document dokümantasyon doküman belge açıkla kılavuz yorum",
    body: `- Write for the reader who arrives without context: say what it is, who it is for and how to start, in that order.
- Check every command, path, option and example against the code and run what can be run. Wrong documentation is worse than none.
- Keep the structure and voice of the documents that are already there; update them instead of adding a parallel one.
- Prefer a short example to a long explanation. Put the common case first and the details after.
- In code, a comment says why something is the way it is, never what the next line does.
- Remove text that the change made untrue.`,
  },
  {
    name: "dependency-upgrade",
    summary: "Updates libraries one step at a time, reads what changed and fixes what breaks.",
    description: "Use to add, upgrade, replace or remove a library, package, framework or runtime version",
    triggers: "dependency upgrade update package library version bağımlılık paket güncelle sürüm yükselt kütüphane",
    body: `1. Read the changelog and the migration notes between the current and the target version before you change anything.
2. Upgrade one dependency, or one group that belongs together, at a time, with the project's package manager, and commit the lock file change with it.
3. Search the code for every use of what changed or was removed and adapt it; do not pin back silently.
4. Run the build, the static analysis and the whole test suite.
5. For a new dependency, check its licence, its maintenance and its size, and whether twenty lines of your own would do.
6. In the report, list the versions before and after, what broke and how you fixed it, and anything left on an old version with the reason.`,
  },
];
