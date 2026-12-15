// @ts-check
import { fork } from "node:child_process";
import path from "node:path";

export const PDF_BYTES = 8 * 1024 * 1024;
export const PDF_TEXT_CHARS = 16_000;
export const PDF_TIMEOUT_MS = 5_000;
export const PDF_PENDING = 4;
export const PDF_IPC_TIMEOUT_MS = (PDF_PENDING + 1) * PDF_TIMEOUT_MS;
export const PDF_RSS_BYTES = 192 * 1024 * 1024;

const options = { execArgv: [], env: {} };

/** @typedef {{ bytes: Uint8Array; password?: string }} Input */
/** @typedef {{ once(event: "message", cb: (value: unknown) => void): unknown; once(event: "exit" | "error" | "spawn", cb: () => void): unknown; kill(signal?: NodeJS.Signals): unknown }} Child */
/** @typedef {(entry: string, options: typeof options) => { child: Child; send: (input: Input) => void }} Launch */

/** @type {Launch} */
function launchNode(entry, options) {
  // In a packaged app, execPath is Electron and run-as-Node is disabled.
  if (process.versions.electron) throw new Error("Statement PDF utility process unavailable");
  const child = fork(entry, [], { ...options, serialization: "advanced", stdio: ["ignore", "ignore", "ignore", "ipc"] });
  return { child, send: input => child.send(input, error => { if (error) child.kill("SIGKILL"); }) };
}

/**
 * Only one parser is alive at a time. Release its slot after exit, even when
 * the result arrived sooner. Keep contention from accumulating a large queue.
 * @param {Launch} [launch]
 * @param {string} [directory]
 */
export function createStatementPdfReader(launch = launchNode, directory = path.join(process.cwd(), "desktop")) {
  /** @type {Promise<unknown>} */
  let tail = Promise.resolve();
  let pending = 0;
  return (/** @type {Uint8Array} */ bytes, /** @type {string | undefined} */ password) => {
    if (!bytes || typeof bytes.byteLength !== "number" || !bytes.byteLength || bytes.byteLength > PDF_BYTES) {
      return Promise.resolve(undefined);
    }
    if (pending >= PDF_PENDING) return Promise.reject(new Error("Statement PDF reader is busy"));
    pending++;
    const result = tail.then(() => read({ bytes, password }, launch, path.join(directory, "statement-pdf-child.mjs"))).finally(() => { pending--; });
    tail = result.catch(() => {});
    return result;
  };
}

/** @param {Input} input @param {Launch} launch @param {string} entry @returns {Promise<string | undefined>} */
function read(input, launch, entry) {
  return new Promise((resolve, reject) => {
    const { child, send } = launch(entry, options);
    /** @type {string | undefined} */
    let result;
    let stopping = false;
    function stop() {
      stopping = true;
      child.kill("SIGKILL");
    }
    const timer = setTimeout(stop, PDF_TIMEOUT_MS);
    child.once("message", value => {
      if (stopping) return;
      if (typeof value === "string" && value.length <= PDF_TEXT_CHARS) result = value;
      stop();
    });
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(result);
    });
    child.once("error", () => {
      // Node can fail to spawn without emitting exit. Electron emits exit
      // after a fatal V8 error.
      if ("pid" in child && child.pid == null) {
        clearTimeout(timer);
        reject(new Error("Could not start statement PDF reader"));
      }
    });
    child.once("spawn", () => {
      if (stopping) { stop(); return; }
      try { send(input); } catch { stop(); }
    });
  });
}

/**
 * Server-side IPC client used by `desktop/server.mjs` to ask the main process
 * to parse one statement PDF, bounding concurrency and waiting time so an
 * unanswered IPC call cannot stall the background mail queue.
 * @param {{ on(event: "message", cb: (event: { data: any }) => void): unknown; removeListener(event: "message", cb: (event: { data: any }) => void): unknown; postMessage(message: unknown): void }} port
 * @param {number} [timeoutMs]
 */
export function createStatementPdfIpcClient(port, timeoutMs = PDF_IPC_TIMEOUT_MS) {
  let nextId = 0;
  let pending = 0;
  return (/** @type {Uint8Array} */ bytes, /** @type {string | undefined} */ password) => {
    if (!bytes || typeof bytes.byteLength !== "number" || !bytes.byteLength || bytes.byteLength > PDF_BYTES) {
      return Promise.resolve(undefined);
    }
    if (pending >= PDF_PENDING) return Promise.reject(new Error("Statement PDF reader is busy"));
    pending++;
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        port.removeListener("message", onResult);
      };
      const onResult = (/** @type {{ data: any }} */ event) => {
        const data = event?.data;
        if (settled || data?.type !== "statement-pdf-result" || data.id !== id) return;
        settled = true;
        cleanup();
        if (data.failed) reject(new Error("Statement PDF reader unavailable"));
        else resolve(data.text);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("Statement PDF reader timed out"));
      }, timeoutMs);
      port.on("message", onResult);
      try {
        port.postMessage({ type: "statement-pdf", id, bytes, password });
      } catch (error) {
        if (!settled) {
          settled = true;
          cleanup();
          reject(error);
        }
      }
    }).finally(() => { pending--; });
  };
}

export const readStatementPdf = createStatementPdfReader();
