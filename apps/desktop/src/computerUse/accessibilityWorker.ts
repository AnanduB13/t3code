// oxlint-disable effecttsgo/node-builtin-import -- macOS accessibility must run outside Electron's main process.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import type { ComputerUseActResult } from "@t3tools/contracts";
import type { BackgroundRequest } from "./backgroundActions.ts";
import type { VoiceRequest, VoiceResult } from "./voiceActions.ts";

export function runAccessibilityWorker(
  request: BackgroundRequest,
  signal: AbortSignal,
): Promise<ComputerUseActResult>;
export function runAccessibilityWorker(
  request: VoiceRequest,
  signal: AbortSignal,
): Promise<VoiceResult>;
export function runAccessibilityWorker(
  request: BackgroundRequest | VoiceRequest,
  signal: AbortSignal,
) {
  type Result = ComputerUseActResult | VoiceResult;
  signal.throwIfAborted();
  return new Promise<Result>((resolve, reject) => {
    const worker = NodeChildProcess.fork(
      NodePath.join(__dirname, "computerUse", "BackgroundWorker.cjs"),
      [],
      {
        execPath: process.execPath,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        execArgv: [],
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      },
    );
    let settled = false;
    const finish = (error?: Error, result?: Result) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      clearTimeout(timeout);
      worker.kill();
      if (result) resolve(result);
      else
        reject(error ?? new Error("Background worker exited. Verify the window before retrying."));
    };
    const abort = () => finish(new Error("Cancelled"));
    // oxlint-disable-next-line effecttsgo/global-timers -- Reap this child even if its native event loop hangs.
    const timeout = setTimeout(
      () => finish(new Error("Background worker timed out. Verify the window before retrying.")),
      "navigation" in request ? 6000 : 180_000,
    );
    signal.addEventListener("abort", abort, { once: true });
    worker.once("error", finish);
    worker.once("exit", () => finish());
    worker.once("message", (message: { result?: Result; error?: string }) =>
      finish(message.error ? new Error(message.error) : undefined, message.result),
    );
    worker.send(request, (error) => {
      if (error) finish(error);
    });
  });
}
