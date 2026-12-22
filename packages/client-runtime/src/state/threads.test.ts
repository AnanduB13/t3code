import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import * as EnvironmentThreads from "./environmentThreads.ts";
import { createEnvironmentThreadStateAtoms } from "./threads.ts";
import { EMPTY_ENVIRONMENT_THREAD_STATE, type EnvironmentThreadStatus } from "./threadState.ts";

const ref = {
  environmentId: EnvironmentId.make("environment-1"),
  threadId: ThreadId.make("reserved-by-a-draft"),
};

/** The state atoms over a server whose answer for the thread is whatever `status` returns. */
const setup = Effect.fn(function* (status: () => EnvironmentThreadStatus) {
  let reads = 0;
  const shell = Atom.make<object | null>(null).pipe(Atom.keepAlive);
  const threads = createEnvironmentThreadStateAtoms(
    Atom.runtime(
      Layer.succeed(
        EnvironmentThreads.EnvironmentThreads,
        EnvironmentThreads.EnvironmentThreads.of({
          changes: () =>
            Stream.suspend(() => {
              reads += 1;
              return Stream.concat(
                Stream.make({ ...EMPTY_ENVIRONMENT_THREAD_STATE, status: status() }),
                Stream.never,
              );
            }),
          loadEarlier: () => Effect.succeed({ _tag: "noop" as const }),
          reconcilePendingWork: () => Effect.void,
          saveLatestPage: () => Effect.void,
        }),
      ),
    ),
    { threadShellAtom: () => shell },
  );
  const registry = yield* Effect.acquireRelease(
    Effect.sync(() => AtomRegistry.make()),
    (registry) => Effect.sync(() => registry.dispose()),
  );
  const state = threads.stateAtom(ref.environmentId, ref.threadId);
  yield* Effect.acquireRelease(
    Effect.sync(() => registry.mount(state)),
    (unmount) => Effect.sync(unmount),
  );
  const reaches = (expected: EnvironmentThreadStatus) =>
    AtomRegistry.toStream(registry, state).pipe(
      Stream.filter(
        (result) => AsyncResult.isSuccess(result) && result.value.status === expected,
      ),
      Stream.runHead,
    );
  return { registry, shell, reaches, reads: () => reads };
});

it.effect("reads a thread again as soon as its shell appears", () =>
  Effect.gen(function* () {
    let created = false;
    const thread = yield* setup(() => (created ? "live" : "deleted"));
    yield* thread.reaches("deleted");
    expect(thread.reads()).toBe(1);

    created = true;
    thread.registry.set(thread.shell, { id: ref.threadId });
    yield* thread.reaches("live");
    expect(thread.reads()).toBe(2);
  }),
);

it.effect("keeps a live thread's stream when its shell changes", () =>
  Effect.gen(function* () {
    const thread = yield* setup(() => "live");
    yield* thread.reaches("live");

    thread.registry.set(thread.shell, { id: ref.threadId });
    thread.registry.set(thread.shell, { id: ref.threadId, title: "Renamed" });
    yield* Effect.yieldNow;
    expect(thread.reads()).toBe(1);
  }),
);
