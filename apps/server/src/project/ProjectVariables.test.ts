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
import * as ProjectVariables from "./ProjectVariables.ts";

const dependencies = ServerSecretStore.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-variables-test-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const projectId = ProjectId.make("project-one");
const decodeInput = Schema.decodeSync(ProjectVariablesInput);
const input = decodeInput({
  projectId,
  action: { type: "store", entries: [{ name: "TEST_API_KEY", value: "sample-credential" }] },
});

it.layer(dependencies)("project variables", (it) => {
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
      yield* Effect.forEach(requests, variables.manage, { concurrency: "unbounded" });
      assert.deepEqual((yield* variables.manage({ projectId, action: { type: "list" } })).names, [
        "FIRST_KEY",
        "SECOND_KEY",
      ]);
      yield* variables.removeProject(projectId);
      assert.deepEqual(yield* variables.read(projectId), {});
    }),
  );
});
