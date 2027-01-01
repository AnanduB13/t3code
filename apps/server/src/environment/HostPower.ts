import { HostPowerOffError } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ProcessRunner from "../processRunner.ts";

/**
 * The machine's owner installs this root helper and a sudo rule for it. Without arguments it
 * starts a clean power-off outside this server's own unit and returns; `--check` only proves that
 * it could. Clients offer no power-off for a machine without it.
 */
export const POWER_OFF_HELPER = "/usr/local/sbin/safe-poweroff";

const runHelper = (args: ReadonlyArray<string>) =>
  ProcessRunner.ProcessRunner.pipe(
    Effect.flatMap((processRunner) =>
      processRunner.run({
        command: "sudo",
        args: ["-n", POWER_OFF_HELPER, ...args],
        timeout: "10 seconds",
      }),
    ),
  );

/** Whether this server may power off its machine. */
export const detectPowerOffSupport = Effect.fn("HostPower.detectPowerOffSupport")(function* () {
  if ((yield* HostProcess.Platform) !== "linux") return false;
  const fileSystem = yield* FileSystem.FileSystem;
  // Looked up first, so other machines never log a refused sudo on every start.
  const installed = yield* fileSystem
    .exists(POWER_OFF_HELPER)
    .pipe(Effect.orElseSucceed(() => false));
  if (!installed) return false;
  return yield* runHelper(["--check"]).pipe(
    Effect.map((result) => result.code === 0),
    Effect.orElseSucceed(() => false),
  );
});

export class HostPower extends Context.Service<
  HostPower,
  {
    /** Starts a clean power-off and returns; the system then stops this server like any service. */
    readonly powerOff: Effect.Effect<void, HostPowerOffError>;
  }
>()("t3/environment/HostPower") {}

const make = Effect.gen(function* () {
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const powerOff = Effect.fn("HostPower.powerOff")(function* () {
    const result = yield* runHelper([]).pipe(
      Effect.provideService(ProcessRunner.ProcessRunner, processRunner),
      Effect.mapError((cause) => new HostPowerOffError({ exitCode: null, cause })),
    );
    if (result.code !== 0) return yield* new HostPowerOffError({ exitCode: result.code });
  });
  return HostPower.of({ powerOff: powerOff() });
});

export const layer = Layer.effect(HostPower, make).pipe(Layer.provide(ProcessRunner.layer));
