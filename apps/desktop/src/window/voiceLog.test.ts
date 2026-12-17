// oxlint-disable-next-line effecttsgo/node-builtin-import -- Verify permissions and rotation on the actual file system.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Use a temporary OS directory for the test.
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { voiceLog } from "./voiceRuntime.ts";

it("orders concurrent events, masks common secrets and rotates private local logs", async () => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "voice-log-test-"));
  try {
    const file = NodePath.join(dir, "session");
    const log = voiceLog(file, 320);
    const entry = { session: "test", model: "apple", event: "speech.transcript" } as const;
    await Promise.all([
      log({ ...entry, turn: 1, detail: "password is sensitive" }),
      log({ ...entry, turn: 2, detail: "second" }),
      log({ ...entry, turn: 3, detail: "third" }),
    ]);
    const lines =
      (await NodeFSP.readFile(file + ".1", "utf8")) + (await NodeFSP.readFile(file, "utf8"));
    expect(lines).not.toContain("sensitive");
    expect(lines).toContain("[redacted]");
    expect(
      lines
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).turn),
    ).toEqual([1, 2, 3]);
    expect((await NodeFSP.stat(file)).mode & 0o777).toBe(0o600);
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});
