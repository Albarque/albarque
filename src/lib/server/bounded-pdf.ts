import { fork } from "node:child_process";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { ReviewAttachment } from "./sent-review-attachments";
type Result = Pick<ReviewAttachment, "sections" | "status" | "truncated"> & { blankPages?: number[]; pixels?: Uint8Array };
const limited = (): Result => ({ sections: [], status: "too_large" });
const deadlineMs = 8_000;
const maxAllocationBytes = 64 * 1024 * 1024;
// Share the admission limit even if Next bundles this module into multiple routes.
const globals = globalThis as typeof globalThis & { albarquePdfQueue?: { pending: number; tail: Promise<void> } };
const queue = globals.albarquePdfQueue ??= { pending: 0, tail: Promise.resolve() };
export async function extractBoundedPdf(bytes: Buffer, maxText: number, renderPage?: number): Promise<Result> {
  if (queue.pending >= 5) return limited();
  queue.pending++;
  try {
    const result = queue.tail.then(() => parsePdf(bytes, maxText, renderPage));
    queue.tail = result.then(() => {}, () => {});
    return await result;
  } finally {
    queue.pending--;
  }
}
const unreadable = (): Result => ({ sections: [], status: "unreadable" });
function parsePdf(bytes: Buffer, maxText: number, renderPage?: number) {
  const file = join(process.env.ALBARQUE_APP_DIR ?? process.cwd(), "desktop/pdf-extraction-worker.mjs");
  const input = { bytes: Uint8Array.from(bytes), maxText, maxAllocationBytes, renderPage };
  return process.versions.electron ? parseInThread(file, input) : parseInProcess(file, input);
}
type Input = { bytes: Uint8Array; maxText: number; maxAllocationBytes: number; renderPage?: number };
async function parseInProcess(file: string, input: Input): Promise<Result> {
  const child = fork(file, {
    env: { NODE_ENV: "production" },
    execArgv: ["--max-old-space-size=64", "--max-semi-space-size=5"],
    serialization: "advanced",
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  const closed = new Promise<void>((resolve) => child.once("close", resolve));
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Result>((resolve) => {
      timeout = setTimeout(() => resolve(limited()), deadlineMs);
      child.once("message", message => resolve(message as Result));
      child.once("error", () => resolve(unreadable()));
      child.once("exit", (_code, signal) => resolve(signal ? limited() : unreadable()));
      child.send(input, error => { if (error) resolve(unreadable()); });
    });
  } finally {
    clearTimeout(timeout);
    child.kill("SIGKILL");
    await closed;
  }
}
async function parseInThread(file: string, input: Input): Promise<Result> {
  const worker = new Worker(file, {
    workerData: input,
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
    execArgv: [],
    env: {},
    stdout: true,
    stderr: true,
  });
  worker.stdout.resume();
  worker.stderr.resume();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Result>((resolve) => {
      timeout = setTimeout(() => resolve(limited()), deadlineMs);
      worker.once("message", resolve);
      worker.once("error", (error: NodeJS.ErrnoException) => resolve(
        error.code === "ERR_WORKER_OUT_OF_MEMORY" ? limited() : unreadable(),
      ));
      worker.once("exit", () => resolve(unreadable()));
    });
  } finally {
    clearTimeout(timeout);
    await worker.terminate();
  }
}
