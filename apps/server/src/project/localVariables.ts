// oxlint-disable-next-line effecttsgo/node-builtin-import -- A no-follow append and inode checks must use the same file handle.
import * as NodeFSP from "node:fs/promises";
import * as NodeUtil from "node:util";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import type { VcsProcess } from "../vcs/VcsProcess.ts";

const unsafe = { conflict: null, problem: "unsafe-file" } as const;
const maxFileSize = 1024 * 1024;

async function append(path: string, entries: Readonly<Record<string, string>>) {
  const lines: string[] = [];
  for (const [name, value] of Object.entries(entries)) {
    // Avoid interpolation, escaped delimiters and multiline syntax across dotenv loaders.
    if (/[\r\n'$\\]/.test(value)) return { conflict: null, problem: "invalid-value" } as const;
    lines.push(`${name}='${value}'`);
  }

  const before = await NodeFSP.lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (before && (!before.isFile() || before.nlink !== 1 || before.size > maxFileSize))
    return unsafe;
  const { constants } = NodeFSP;
  const flags = constants.O_RDWR | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0);
  const file = await NodeFSP.open(
    path,
    before ? flags : flags | constants.O_CREAT | constants.O_EXCL,
    0o600,
  );
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.size > maxFileSize ||
      (before && (stat.ino !== before.ino || stat.dev !== before.dev))
    )
      return unsafe;
    const source = new TextDecoder("utf-8", { fatal: true }).decode(await file.readFile());
    if (source.includes("\0")) return unsafe;
    const existing = NodeUtil.parseEnv(source);
    for (const name of Object.keys(entries)) {
      if (Object.hasOwn(existing, name)) return { conflict: name };
    }
    const newline = source.includes("\r\n") ? "\r\n" : "\n";
    const addition =
      (source && !source.endsWith("\n") ? newline : "") + lines.join(newline) + newline;
    if (stat.size + Buffer.byteLength(addition) > maxFileSize) return unsafe;
    const parsed = NodeUtil.parseEnv(source + addition);
    if (Object.entries(entries).some(([name, value]) => parsed[name] !== value)) return unsafe;
    const current = await NodeFSP.lstat(path);
    if (
      current.ino !== stat.ino ||
      current.dev !== stat.dev ||
      current.nlink !== 1 ||
      current.size !== stat.size ||
      current.mtimeMs !== stat.mtimeMs
    )
      return unsafe;
    await file.appendFile(addition);
    return { conflict: null };
  } finally {
    await file.close();
  }
}

export const appendLocalVariables = Effect.fnUntraced(function* (
  git: VcsProcess["Service"],
  root: string,
  entries: Readonly<Record<string, string>>,
) {
  const path = yield* Path.Path;
  // Without --no-index, tracked files fail this check even when an ignore rule matches.
  const ignored = yield* git
    .run({
      operation: "ProjectVariables.checkIgnore",
      command: "git",
      args: ["-c", "core.fsmonitor=false", "check-ignore", "--quiet", "--", ".env.local"],
      cwd: root,
      timeoutMs: 5000,
    })
    .pipe(Effect.isSuccess);
  if (!ignored) return { conflict: null, problem: "not-ignored" } as const;
  return yield* Effect.promise(() =>
    append(path.join(root, ".env.local"), entries).catch(() => unsafe),
  );
});
