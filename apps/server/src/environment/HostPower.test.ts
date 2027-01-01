import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProcessRunner from "../processRunner.ts";
import { detectPowerOffSupport, POWER_OFF_HELPER } from "./HostPower.ts";

const detect = (input: { readonly installed: boolean; readonly exitCode: number }) =>
  Effect.gen(function* () {
    const commands: string[][] = [];
    const runner = ProcessRunner.ProcessRunner.of({
      run: ({ command, args }) =>
        Effect.sync(() => {
          commands.push([command, ...args]);
          return {
            stdout: "",
            stderr: "",
            code: ChildProcessSpawner.ExitCode(input.exitCode),
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          };
        }),
    });
    const supported = yield* detectPowerOffSupport().pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(HostProcess.Platform, "linux"),
          FileSystem.layerNoop({
            exists: (path) => Effect.succeed(input.installed && path === POWER_OFF_HELPER),
          }),
          Layer.succeed(ProcessRunner.ProcessRunner, runner),
        ),
      ),
    );
    return { supported, commands };
  });

it.effect("offers a power-off only where the helper agrees, without ever starting one", () =>
  Effect.gen(function* () {
    const check = ["sudo", "-n", POWER_OFF_HELPER, "--check"];
    expect(yield* detect({ installed: true, exitCode: 0 })).toEqual({
      supported: true,
      commands: [check],
    });
    expect(yield* detect({ installed: true, exitCode: 1 })).toEqual({
      supported: false,
      commands: [check],
    });
    expect(yield* detect({ installed: false, exitCode: 0 })).toEqual({
      supported: false,
      commands: [],
    });
  }),
);
