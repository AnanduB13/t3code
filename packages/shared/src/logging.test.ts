// oxlint-disable effecttsgo/node-builtin-import -- reads back the log files the logger wrote in a temp dir, synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { RotatingFileSink, makeAsyncRotatingFileSink } from "./logging.ts";

const tempDirectories: string[] = [];

const makeTempDirectory = (): string => {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3code-logging-"));
  tempDirectories.push(directory);
  return directory;
};

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
});

effectIt.layer(NodeServices.layer)("rotating file sinks", (it) => {
  it.effect("serializes concurrent appends across rotation and resumes an existing file", () =>
    Effect.gen(function* () {
      const directory = makeTempDirectory();
      const filePath = NodePath.join(directory, "async.log");
      NodeFS.writeFileSync(`${filePath}.50`, "obsolete");
      const lines = Array.from(
        { length: 100 },
        (_, index) => `${index.toString().padStart(3, "0")}\n`,
      );
      const sink = yield* makeAsyncRotatingFileSink({ filePath, maxBytes: 32, maxFiles: 20 });
      yield* Effect.forEach(lines, (line) => sink.write(line), {
        concurrency: "unbounded",
        discard: true,
      });
      const resumed = yield* makeAsyncRotatingFileSink({ filePath, maxBytes: 32, maxFiles: 20 });
      yield* resumed.write("100\n");
      expect(NodeFS.existsSync(`${filePath}.50`)).toBe(false);
      const backups = NodeFS.readdirSync(directory)
        .filter((name) => name.startsWith("async.log."))
        .sort((a, b) => Number(b.slice(10)) - Number(a.slice(10)));
      const contents = [...backups, "async.log"].map((name) =>
        NodeFS.readFileSync(NodePath.join(directory, name), "utf8"),
      );
      expect(contents.every((chunk) => Buffer.byteLength(chunk) <= 32)).toBe(true);
      expect(contents.join("")).toBe(lines.join("") + "100\n");
    }),
  );
  it.effect("keeps every backup across rotations and restarts when keepForever is enabled", () =>
    Effect.gen(function* () {
      const directory = makeTempDirectory();
      const filePath = NodePath.join(directory, "forever.log");
      NodeFS.writeFileSync(`${filePath}.50`, "older\n");
      const options = { filePath, maxBytes: 4, maxFiles: 1, keepForever: true };
      const sink = yield* makeAsyncRotatingFileSink(options);
      for (const line of ["aaa\n", "bbb\n", "ccc\n"]) yield* sink.write(line);
      const resumed = yield* makeAsyncRotatingFileSink(options);
      yield* resumed.write("ddd\n");
      expect(NodeFS.readFileSync(`${filePath}.50`, "utf8")).toBe("older\n");
      expect(
        ["51", "52", "53"].map((suffix) => NodeFS.readFileSync(`${filePath}.${suffix}`, "utf8")),
      ).toEqual(["aaa\n", "bbb\n", "ccc\n"]);
      expect(NodeFS.readFileSync(filePath, "utf8")).toBe("ddd\n");
    }),
  );
});

describe("RotatingFileSink", () => {
  it("keeps every backup across rotations and restarts when keepForever is enabled", () => {
    const directory = makeTempDirectory();
    const filePath = NodePath.join(directory, "log.ndjson");
    NodeFS.writeFileSync(`${filePath}.1`, "recent legacy backup");
    NodeFS.writeFileSync(`${filePath}.99`, "older legacy backup");
    const options = { filePath, maxBytes: 1, maxFiles: 1, keepForever: true };
    const sink = new RotatingFileSink(options);
    sink.write("a");
    sink.write("b");
    sink.write("c");

    const restarted = new RotatingFileSink(options);
    restarted.write("d");

    expect(NodeFS.readFileSync(`${filePath}.1`, "utf8")).toBe("recent legacy backup");
    expect(NodeFS.readFileSync(`${filePath}.99`, "utf8")).toBe("older legacy backup");
    expect(NodeFS.readFileSync(`${filePath}.100`, "utf8")).toBe("a");
    expect(NodeFS.readFileSync(`${filePath}.101`, "utf8")).toBe("b");
    expect(NodeFS.readFileSync(`${filePath}.102`, "utf8")).toBe("c");
    expect(NodeFS.readFileSync(filePath, "utf8")).toBe("d");
  });
});
