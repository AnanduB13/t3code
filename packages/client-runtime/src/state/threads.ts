import type {
  EnvironmentId as EnvironmentIdType,
  ScopedThreadRef,
  ThreadId as ThreadIdType,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom } from "effect/reactivity";

import { parseThreadKey, threadKey } from "./entities.ts";
import * as EnvironmentThreads from "./environmentThreads.ts";
import { EMPTY_ENVIRONMENT_THREAD_STATE, type EnvironmentThreadState } from "./threadState.ts";

export function createEnvironmentThreadStateAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentThreads.EnvironmentThreads | R, E>,
  options?: {
    /**
     * The thread's shell, or null when this client does not know the thread.
     * A thread read before it exists (such as a draft's reserved id) reads as
     * deleted and retries ever more slowly; its shell appearing retries at once.
     */
    readonly threadShellAtom?: (ref: ScopedThreadRef) => Atom.Atom<object | null>;
  },
) {
  const family = Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    return runtime
      .atom(
        (get) => {
          const shellAtom = options?.threadShellAtom?.(ref);
          if (shellAtom !== undefined) {
            get.subscribe(shellAtom, (shell) => {
              const current = Option.flatMap(
                get.self<AsyncResult.AsyncResult<EnvironmentThreadState, E>>(),
                AsyncResult.value,
              );
              if (shell !== null && Option.exists(current, ({ status }) => status === "deleted")) {
                get.refreshSelf();
              }
            });
          }
          return Stream.unwrap(
            Effect.map(EnvironmentThreads.EnvironmentThreads, (threads) => threads.changes(ref)),
          );
        },
        { initialValue: EMPTY_ENVIRONMENT_THREAD_STATE },
      )
      .pipe(Atom.setIdleTTL(0), Atom.withLabel(`environment-thread-state:${key}`));
  });

  return {
    stateAtom: (environmentId: EnvironmentIdType, threadId: ThreadIdType) =>
      family(threadKey({ environmentId, threadId })),
  };
}

export { threadErrorText } from "./environmentThreads.ts";
export * as EnvironmentThreads from "./environmentThreads.ts";
export * as ThreadCommandQueue from "./threadCommandQueue.ts";
export * as ThreadShellUpdates from "./threadShellUpdates.ts";
export * from "./archivedThreads.ts";
export * from "./checkpointDiff.ts";
export * as BoundedThreadSnapshotLoader from "./boundedThreadSnapshotHttp.ts";
export * as ThreadHistoryController from "./threadHistoryController.ts";
export type { ThreadHistoryLoadEarlierResult } from "./threadHistoryController.ts";
export * from "./threadHistoryAutoLoad.ts";
export * from "./threadHistoryMerge.ts";
export * from "./threadSnapshotHttp.ts";
export * from "./composerPathSearch.ts";
export * from "./threadCommands.ts";
export * from "./threadFeedback.ts";
export * from "./threadDetail.ts";
export * from "./threadFamilies.ts";
export * from "./olderSettledThreads.ts";
export * from "./threadShell.ts";
export * from "./threadState.ts";
export * from "./threadTagFilter.ts";
export * from "./idleThreadPages.ts";
