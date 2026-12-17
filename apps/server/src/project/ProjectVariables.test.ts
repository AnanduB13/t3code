import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProjectId, ProjectVariablesInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Path from "effect/Path";
import * as ServerConfig from "../config.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as ProjectVariables from "./ProjectVariables.ts";

const dependencies = ServerSecretStore.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-variables-test-" })),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const projectId = ProjectId.make("project-one");
const decodeInput = Schema.decodeSync(ProjectVariablesInput);
const input = decodeInput({
  projectId,
  action: { type: "store", entries: [{ name: "TEST_API_KEY", value: "sample-credential" }] },
});

it.layer(dependencies)("project variables", (it) => {
  it.effect("appends only to an ignored, untracked file and never replaces a batch conflict", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const git = yield* VcsProcess.VcsProcess;
      const run = (...args: string[]) =>
        git.run({ operation: "test", command: "git", cwd: root, args });
      const variables = yield* ProjectVariables.make;
      const save = (entries: readonly { name: string; value: string }[]) =>
        variables.manage(decodeInput({ projectId, action: { type: "storeLocal", entries } }), root);
      const file = path.join(root, ".env.local");
      const entries = [{ name: "LOCAL_KEY", value: "fake # value" }];
      yield* run("init", "--quiet");
      assert.deepEqual(yield* save(entries), { names: [], conflict: null, problem: "not-ignored" });
      assert.isFalse(yield* fs.exists(file));
      yield* fs.writeFileString(path.join(root, ".gitignore"), ".env.local\n");
      assert.deepEqual(yield* save(entries), { names: [], conflict: null });
      assert.equal(yield* fs.readFileString(file), "LOCAL_KEY='fake # value'\n");
      assert.deepEqual(yield* variables.read(projectId), {});
      assert.equal(variables.version(projectId), 0);
      const original = "# keep this\r\nexport OLD_KEY=existing";
      yield* fs.writeFileString(file, original);
      assert.equal(
        (yield* save([...entries, { name: "OLD_KEY", value: "new" }])).conflict,
        "OLD_KEY",
      );
      assert.equal(yield* fs.readFileString(file), original);
      assert.deepEqual(yield* save([{ name: "BAD_KEY", value: "a\nNEW_KEY=b" }]), {
        names: [],
        conflict: null,
        problem: "invalid-value",
      });
      const results = yield* Effect.all([save(entries), save(entries)], {
        concurrency: "unbounded",
      });
      assert.deepEqual(results.map((result) => result.conflict).sort(), ["LOCAL_KEY", null]);
      const expected = original + "\r\nLOCAL_KEY='fake # value'\r\n";
      assert.equal(yield* fs.readFileString(file), expected);
      yield* run("add", "-f", ".env.local");
      assert.deepEqual(yield* save(entries), { names: [], conflict: null, problem: "not-ignored" });
      assert.equal(yield* fs.readFileString(file), expected);
    }),
  );

  it.effect("refuses linked files without touching their targets", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const git = yield* VcsProcess.VcsProcess;
      yield* git.run({ operation: "test", command: "git", cwd: root, args: ["init", "--quiet"] });
      yield* fs.writeFileString(path.join(root, ".gitignore"), ".env.local\n");
      const target = path.join(root, "target");
      yield* fs.writeFileString(target, "untouched");
      const file = path.join(root, ".env.local");
      yield* fs.link(target, file);
      const variables = yield* ProjectVariables.make;
      const save = variables.manage(
        decodeInput({
          projectId,
          action: { type: "storeLocal", entries: [{ name: "LOCAL_KEY", value: "sample" }] },
        }),
        root,
      );
      assert.deepEqual(yield* save, { names: [], conflict: null, problem: "unsafe-file" });
      if ((yield* HostProcess.Platform) !== "win32") {
        yield* fs.remove(file);
        yield* fs.symlink(target, file);
        assert.deepEqual(yield* save, { names: [], conflict: null, problem: "unsafe-file" });
      }
      assert.equal(yield* fs.readFileString(target), "untouched");
    }),
  );

  it.effect(
    "keeps values out of responses and files, isolates projects and survives reopening",
    () =>
      Effect.gen(function* () {
        const variables = yield* ProjectVariables.make;
        const result = yield* variables.manage(input);
        assert.deepEqual(result, { names: ["TEST_API_KEY"], conflict: null });
        assert.equal(variables.version(projectId), 1);
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const store = yield* ServerSecretStore.ServerSecretStore;
        const directory = store.directory!;
        for (const file of yield* fs.readDirectory(directory)) {
          assert.isFalse(
            Buffer.from(yield* fs.readFile(path.join(directory, file))).includes(
              "sample-credential",
            ),
          );
        }
        const reopened = yield* ProjectVariables.make;
        assert.deepEqual(yield* reopened.read(projectId), { TEST_API_KEY: "sample-credential" });
        assert.deepEqual(yield* reopened.read(ProjectId.make("other")), {});
        assert.equal((yield* variables.manage(input)).conflict, "TEST_API_KEY");
        assert.equal(variables.version(projectId), 1);
        yield* variables.manage({ projectId, action: { type: "remove", name: "TEST_API_KEY" } });
        assert.equal(variables.version(projectId), 2);
        assert.deepEqual(yield* variables.read(projectId), {});
      }),
  );

  it.effect("serializes edits and removes all secrets when the project is deleted", () =>
    Effect.gen(function* () {
      const variables = yield* ProjectVariables.make;
      const requests = ["FIRST_KEY", "SECOND_KEY"].map((name) =>
        decodeInput({
          projectId,
          action: { type: "store", entries: [{ name, value: "example" }] },
        }),
      );
      yield* Effect.forEach(requests, (request) => variables.manage(request), {
        concurrency: "unbounded",
      });
      assert.deepEqual((yield* variables.manage({ projectId, action: { type: "list" } })).names, [
        "FIRST_KEY",
        "SECOND_KEY",
      ]);
      yield* variables.removeProject(projectId);
      assert.deepEqual(yield* variables.read(projectId), {});
    }),
  );
});
