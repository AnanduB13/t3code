// oxlint-disable-next-line effecttsgo/node-builtin-import -- Native helper processes live in the Electron panel's lifetime.
import * as NodeChildProcess from "node:child_process";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The panel writes a private rotating diagnostic file.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Resolve OS paths outside the project.
import * as NodePath from "node:path";
import { voiceSession, type VoiceModel, type VoiceEvent } from "./voiceSession.ts";

function run(
  file: string,
  args: string[],
  input: string,
  timeout: number,
  signal?: AbortSignal,
  cwd?: string,
) {
  return new Promise<string>((resolve, reject) => {
    const child = NodeChildProcess.execFile(
      file,
      args,
      { signal, timeout, cwd, maxBuffer: 256 * 1024 },
      (error, out) => {
        if (error) {
          const reason = new Error("Voice helper failed");
          reason.name = error.killed ? "timeout" : "exit-" + String(error.code ?? error.signal);
          reject(reason);
        } else resolve(out.trim());
      },
    );
    child.stdin?.on("error", reject);
    child.stdin?.end(input);
  });
}

async function voiceAnswer(helper: string, model: VoiceModel, prompt: string, signal: AbortSignal) {
  if (model === "apple") return run(helper, ["local-answer"], prompt, 10000, signal);
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-voice-"));
  try {
    const options = [
      "exec",
      "--ephemeral",
      "--ignore-user-config",
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      ...[
        "shell_tool",
        "unified_exec",
        "apps",
        "plugins",
        "hooks",
        "multi_agent",
        "multi_agent_v2",
      ].flatMap((feature) => ["--disable", feature]),
      "-c",
      'web_search="disabled"',
      "-c",
      'model_reasoning_effort="low"',
      "-c",
      "project_doc_max_bytes=0",
      "-c",
      'developer_instructions="You are the T3 voice assistant using ' +
        model +
        '. Answer the latest spoken question briefly in plain speech. No tools, no file or app access, no actions. Never claim an action was taken."',
      "-m",
      model,
      "-",
    ];
    return await run("codex", options, prompt, 30000, signal, dir);
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
}

function redact(text: string) {
  return text
    .slice(0, 8192)
    .replace(/\b(?:bearer\s+|sk-|gh[pousr]_|github_pat_)[a-z0-9_.-]{8,}/gi, "[redacted]")
    .replace(
      /\b(password|passcode|api[ _-]?key|token|secret|verification code|pin)\b\s*(?:is\s+|[:=]\s*)?[^.,;\n]+/gi,
      "$1 [redacted]",
    );
}

// Serialize the size check, rotation and append so overlapping events stay in order.
export function voiceLog(file: string, limit = 2 * 1024 * 1024) {
  let writes = Promise.resolve();
  return (entry: VoiceEvent) => {
    const line =
      JSON.stringify({
        timestampUnixMs: Math.round(performance.timeOrigin + performance.now()),
        ...entry,
        detail: entry.detail && redact(entry.detail),
        request: entry.request && redact(entry.request),
        reply: entry.reply && redact(entry.reply),
      }) + "\n";
    const append = writes.then(async () => {
      const size = (await NodeFSP.stat(file).catch(() => undefined))?.size ?? 0;
      if (size && size + Buffer.byteLength(line) > limit) await NodeFSP.rename(file, file + ".1");
      await NodeFSP.appendFile(file, line, { mode: 0o600 });
    });
    writes = append.catch(() => {});
    return append;
  };
}

export function createMacVoiceSession(helper: string, appName: string, logFailed?: () => void) {
  const file = NodePath.join(NodeOS.homedir(), ".t3", "voice-session.ndjson");
  return voiceSession({
    appName,
    apps: () => run(helper, ["running-apps"], "", 3000),
    answer: (model, prompt, signal) => voiceAnswer(helper, model, prompt, signal),
    record: voiceLog(file),
    ...(logFailed && { logFailed }),
  });
}
