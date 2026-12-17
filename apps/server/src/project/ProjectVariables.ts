// oxlint-disable-next-line effecttsgo/node-builtin-import -- AES-GCM with project-bound authenticated data requires Node cipher primitives.
import * as NodeCrypto from "node:crypto";
import {
  type ProjectId,
  ProjectVariableName,
  ProjectVariablesError,
  type ProjectVariablesInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import { appendLocalVariables } from "./localVariables.ts";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";

const keyName = "project-variables-key";
const resource = (id: ProjectId) =>
  "project-variables-" + NodeCrypto.createHash("sha256").update(id).digest("hex");
const variablesJson = Schema.fromJsonString(Schema.Record(ProjectVariableName, Schema.String));
const decode = Schema.decodeSync(variablesJson);
const encode = Schema.encodeSync(variablesJson);
const unavailable = () =>
  new ProjectVariablesError({ message: "Could not access project variables." });

export const make = Effect.gen(function* () {
  const store = yield* ServerSecretStore;
  const git = yield* VcsProcess.VcsProcess;
  const lock = yield* Semaphore.make(1);
  const versions = new Map<ProjectId, number>();
  const version = (id: ProjectId) => versions.get(id) ?? 0;

  const read = Effect.fnUntraced(function* (id: ProjectId) {
    const stored = yield* store.get(resource(id));
    if (Option.isNone(stored)) return {};
    const key = yield* store.get(keyName);
    if (Option.isNone(key)) return yield* unavailable();
    return yield* Effect.try({
      try: () => {
        const bytes = stored.value;
        const cipher = NodeCrypto.createDecipheriv("aes-256-gcm", key.value, bytes.subarray(0, 12));
        cipher.setAAD(Buffer.from(id));
        cipher.setAuthTag(bytes.subarray(12, 28));
        return decode(
          Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString(),
        );
      },
      catch: unavailable,
    });
  }, Effect.mapError(unavailable));

  const removeProject = (id: ProjectId) =>
    lock.withPermits(1)(
      store.remove(resource(id)).pipe(
        Effect.tap(() => Effect.sync(() => versions.delete(id))),
        Effect.mapError(unavailable),
      ),
    );

  const manage = ({ projectId, action }: ProjectVariablesInput, workspaceRoot?: string) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const current: Readonly<Record<string, string>> = yield* read(projectId);
        const names = Object.keys(current).toSorted();
        if (action.type === "list") return { names, conflict: null };
        const next: Record<string, string> = action.type === "storeLocal" ? {} : { ...current };
        if (action.type === "remove") {
          if (!Object.hasOwn(next, action.name)) return { names, conflict: null };
          delete next[action.name];
        } else {
          for (const entry of action.entries) {
            if (Object.hasOwn(next, entry.name)) return { names, conflict: entry.name };
            const value = Redacted.value(entry.value);
            if (!value || value.includes("\0") || Buffer.byteLength(value) > 16384) {
              return yield* new ProjectVariablesError({
                message: "Invalid project variable value.",
              });
            }
            next[entry.name] = value;
          }
        }
        if (action.type === "storeLocal") {
          if (!workspaceRoot) return yield* unavailable();
          const result = yield* appendLocalVariables(git, workspaceRoot, next);
          return { names, ...result };
        }
        if (Object.keys(next).length === 0) {
          yield* store.remove(resource(projectId)).pipe(Effect.mapError(unavailable));
        } else {
          const key = yield* store
            .getOrCreateRandom(keyName, 32)
            .pipe(Effect.mapError(unavailable));
          const encrypted = yield* Effect.try({
            try: () => {
              const iv = NodeCrypto.randomBytes(12);
              const cipher = NodeCrypto.createCipheriv("aes-256-gcm", key, iv);
              cipher.setAAD(Buffer.from(projectId));
              const data = cipher.update(encode(next));
              const tail = cipher.final();
              return Buffer.concat([iv, cipher.getAuthTag(), data, tail]);
            },
            catch: unavailable,
          });
          yield* store.set(resource(projectId), encrypted).pipe(Effect.mapError(unavailable));
        }
        versions.set(projectId, version(projectId) + 1);
        return { names: Object.keys(next).toSorted(), conflict: null };
      }),
    );

  return { read, manage, version, removeProject };
});

export class ProjectVariables extends Context.Service<
  ProjectVariables,
  Effect.Success<typeof make>
>()("t3/project/ProjectVariables") {}
export const layer = Layer.effect(ProjectVariables, make).pipe(Layer.provide(VcsProcess.layer));
