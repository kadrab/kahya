// Runs one script in its own thread. Started by `CodeSandbox`, which answers the calls and ends the thread.
import { performance } from "node:perf_hooks";
import { parentPort, workerData } from "node:worker_threads";
import { newQuickJSWASMModule } from "quickjs-emscripten";

const MEMORY_BYTES = 64 * 1024 * 1024;
const STACK_BYTES = 1024 * 1024;
const ARROW = /^async\s*(?:\(|function\b|[A-Za-z_$][\w$]*\s*=>)/;
const { code, names, cpuMs } = workerData;

/** Models wrap code in a Markdown fence and write either a function or just its body. */
function asFunction(source) {
  const text = source
    .trim()
    .replace(/^```[a-z]*\n?/i, "")
    .replace(/\n?```$/, "")
    .trim();
  return ARROW.test(text) ? text.replace(/;+$/, "") : `async () => {\n${text}\n}`;
}

const prelude = `
const console = (() => {
  const show = (value) => (typeof value === "string" ? value : JSON.stringify(value));
  const write = (...values) => __log(values.map(show).join(" "));
  return { log: write, info: write, warn: write, error: write, debug: write };
})();
const kahya = Object.freeze({
${names.map((name) => `  ${name}: (input) => __call(${JSON.stringify(name)}, JSON.stringify(input ?? {})).then(JSON.parse),`).join("\n")}
});
`;

const quickjs = await newQuickJSWASMModule();
const runtime = quickjs.newRuntime();
const vm = runtime.newContext();
const waiting = new Map(); // calls the host has not answered yet
let computed = 0;
let sliceStart = 0;
let nextCall = 0;
let finished = false;

/** Only the time the script itself computes counts; waiting for an agent is free. */
function compute(step) {
  sliceStart = performance.now();
  try {
    return step();
  } finally {
    computed += performance.now() - sliceStart;
  }
}

function finish(outcome) {
  if (finished) return;
  finished = true;
  parentPort.postMessage({ type: "done", outcome });
}

function readError(handle) {
  const error = handle.consume((item) => vm.dump(item));
  if (error?.message === "interrupted")
    return `The script used more than ${cpuMs / 1000} seconds of computing time. Wait for results instead of looping.`;
  return typeof error === "object" && error ? [error.name, error.message].filter(Boolean).join(": ") : String(error);
}

/** Lets the script go on after something it waited for has settled. */
function resume() {
  const jobs = compute(() => runtime.executePendingJobs());
  if (jobs.error) finish({ error: readError(jobs.error) });
}

runtime.setMemoryLimit(MEMORY_BYTES);
runtime.setMaxStackSize(STACK_BYTES);
runtime.setInterruptHandler(() => computed + (performance.now() - sliceStart) > cpuMs);

const define = (name, fn) => vm.newFunction(name, fn).consume((handle) => vm.setProp(vm.global, name, handle));
define("__log", (text) => void parentPort.postMessage({ type: "log", text: vm.getString(text) }));
define("__call", (name, input) => {
  const deferred = vm.newPromise();
  const id = nextCall++;
  waiting.set(id, deferred);
  parentPort.postMessage({ type: "call", id, name: vm.getString(name), input: vm.getString(input) });
  return deferred.handle;
});

parentPort.on("message", ({ id, value, error }) => {
  const deferred = waiting.get(id);
  waiting.delete(id);
  const handle = error === undefined ? vm.newString(value) : vm.newError(error);
  handle.consume((settled) => deferred[error === undefined ? "resolve" : "reject"](settled));
  resume();
});

const script = `${prelude}\n(${asFunction(code)})().then((value) => JSON.stringify(value ?? null))`;
const started = compute(() => vm.evalCode(script));
if (started.error) finish({ error: readError(started.error) });
else {
  started.value
    .consume((promise) => vm.resolvePromise(promise))
    .then((settled) =>
      finish(
        settled.error
          ? { error: readError(settled.error) }
          : { result: JSON.parse(settled.value.consume((value) => vm.getString(value))) },
      ),
    );
  resume();
}
