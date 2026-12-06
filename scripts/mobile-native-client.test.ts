import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { FetchHttpClient } from "effect/http";
import { expect } from "vite-plus/test";

import {
  installedBinary,
  NativeClientError,
  nativeBuildMode,
  resolveArtifact,
} from "./mobile-native-client.ts";

const fingerprint = "b".repeat(40);
// No PATH and no shared cache: a build or Blacksmith dispatch that slips through fails fast.
const isolatedHome = (environment: Record<string, string> = {}, marker = false) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "native-client-home-" });
    if (marker) {
      yield* fs.makeDirectory(path.join(home, ".config/t3-task-cache"), { recursive: true });
      yield* fs.writeFileString(path.join(home, ".config/t3-task-cache/remote-only"), "");
    }
    const env = { HOME: home, PATH: "", T3_NATIVE_CLIENT_CACHE: "off", ...environment };
    return { fs, path, home, env };
  });

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer))(
  "remote-only builds",
  (it) => {
    it.effect("the marker wins over T3_NATIVE_CLIENT_BUILD=local", () =>
      Effect.gen(function* () {
        const mode = (environment: Record<string, string>, marker: boolean) =>
          isolatedHome(environment, marker).pipe(
            Effect.flatMap(({ home, env }) =>
              nativeBuildMode(home).pipe(Effect.provideService(HostProcess.Environment, env)),
            ),
            Effect.map((result) => result.mode),
          );
        assert.strictEqual(yield* mode({ T3_NATIVE_CLIENT_BUILD: "local" }, true), "remote");
        assert.strictEqual(yield* mode({ T3_NATIVE_CLIENT_BUILD: "remote" }, false), "remote");
        assert.strictEqual(yield* mode({ T3_NATIVE_CLIENT_BUILD: "local" }, false), "local");
        assert.strictEqual(yield* mode({}, false), "default");
      }),
    );

    it.effect("keeps local builds off if the marker cannot be checked", () =>
      Effect.gen(function* () {
        const { home, env, fs, path } = yield* isolatedHome({ T3_NATIVE_CLIENT_BUILD: "local" });
        yield* fs.writeFileString(path.join(home, ".config"), "not a directory");
        const result = yield* nativeBuildMode(home).pipe(
          Effect.provideService(HostProcess.Environment, env),
        );
        assert.strictEqual(result.mode, "remote");
      }),
    );

    it.effect("fails with next steps instead of building after a miss", () =>
      Effect.gen(function* () {
        const { env, home } = yield* isolatedHome({ T3_NATIVE_CLIENT_BUILD: "local" }, true);
        const error = yield* resolveArtifact(home, "android", "arm64-v8a", fingerprint).pipe(
          Effect.provideService(HostProcess.Environment, env),
          Effect.flip,
        );
        assert.instanceOf(error, NativeClientError);
        assert.include(error.message, "never builds one (~/.config/t3-task-cache/remote-only");
        assert.include(error.message, "bash infra/task-cache/install.sh");
        assert.include(error.message, "vp run mobile:install android --prepare --abi arm64-v8a");
      }),
    );

    it.effect("still uses a client that is already cached here", () =>
      Effect.gen(function* () {
        const { fs, path, env, home } = yield* isolatedHome({ T3_NATIVE_CLIENT_BUILD: "remote" });
        const directory = path.join(
          home,
          ".cache/t3code/native-clients/artifacts/android/development-x86_64",
          fingerprint,
        );
        yield* fs.makeDirectory(directory, { recursive: true });
        yield* fs.writeFileString(path.join(directory, "app-debug.apk"), "apk");
        const artifact = yield* resolveArtifact(home, "android", "x86_64", fingerprint).pipe(
          Effect.provideService(HostProcess.Environment, env),
        );
        assert.strictEqual(artifact.source, "local");
      }),
    );
  },
);

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("native client identity", (it) => {
  it.effect.each(["com.anandub13.t3code.afterdark.dev", "com.example.custom.dev"])(
    "finds and fingerprints the configured Android app %s",
    (androidPackage) =>
      Effect.gen(function* () {
        const calls: ReadonlyArray<string>[] = [];
        const result = yield* installedBinary("android", "emulator-5554", (_program, args) => {
          calls.push(args);
          if (args[0] === "--eval")
            return Effect.succeed(
              `config notice\nT3_NATIVE_APP_IDENTITY=${JSON.stringify({
                iosBundleIdentifier: "com.t3tools.t3code.dev",
                androidPackage,
                xcodeProjectName: "AfterDarkDev",
              })}`,
            );
          if (args.includes("list")) return Effect.succeed(`package:${androidPackage}\n`);
          if (args.includes("path"))
            return Effect.succeed("package:/data/app/after-dark/base.apk\n");
          return Effect.succeed(`${"a".repeat(64)}  /data/app/after-dark/base.apk`);
        });
        expect(result).toMatch(/^[a-f0-9]{64}$/);
        expect(calls).toContainEqual([
          "-s",
          "emulator-5554",
          "shell",
          "pm",
          "list",
          "packages",
          androidPackage,
        ]);
        expect(calls).toContainEqual([
          "-s",
          "emulator-5554",
          "shell",
          "pm",
          "path",
          androidPackage,
        ]);
      }),
  );

  it.effect("keeps the configured iOS bundle identity separate from Android", () =>
    Effect.gen(function* () {
      const calls: ReadonlyArray<string>[] = [];
      const result = yield* installedBinary("ios", "simulator-id", (_program, args) => {
        calls.push(args);
        if (args[0] === "--eval")
          return Effect.succeed(
            `T3_NATIVE_APP_IDENTITY=${JSON.stringify({
              iosBundleIdentifier: "com.t3tools.t3code.dev",
              androidPackage: "com.anandub13.t3code.afterdark.dev",
              xcodeProjectName: "AfterDarkDev",
            })}`,
          );
        return Effect.succeed('"com.anandub13.t3code.afterdark.dev"');
      });
      expect(result).toBeNull();
      expect(calls.at(-1)).toEqual(["simctl", "listapps", "simulator-id"]);
    }),
  );
});
