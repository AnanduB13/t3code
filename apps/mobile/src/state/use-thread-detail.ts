import { useAtomValue } from "@effect/atom-react";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type {
  EnvironmentThreadStructure,
  ThreadStructureVisibleTurnItem,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentThread } from "@t3tools/client-runtime/state/shell";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
  type ThreadSyncError,
} from "@t3tools/client-runtime/state/threads";
import type { OrchestrationV2ThreadProjection, ScopedThreadRef } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";

import { environmentThreadDetails } from "./threads";
import { useThreadSelection } from "./use-thread-selection";

// Resolving the route's selection is expensive, so these hooks take the ref a caller already has.

const EMPTY_THREAD_PROJECTION_ATOM = Atom.make<EnvironmentThread | null>(null).pipe(
  Atom.withLabel("mobile-thread-projection:empty"),
);
const EMPTY_THREAD_STRUCTURE_ATOM = Atom.make<EnvironmentThreadStructure | null>(null).pipe(
  Atom.withLabel("mobile-thread-structure:empty"),
);
const EMPTY_VISIBLE_TURN_ITEMS_ATOM = Atom.make<
  OrchestrationV2ThreadProjection["visibleTurnItems"]
>(Object.freeze([])).pipe(Atom.withLabel("mobile-thread-visible-turn-items:empty"));
const EMPTY_QUIET_VISIBLE_TURN_ITEMS_ATOM = Atom.make<
  ReadonlyArray<ThreadStructureVisibleTurnItem>
>(Object.freeze([])).pipe(Atom.withLabel("mobile-thread-quiet-visible-turn-items:empty"));
const EMPTY_THREAD_STATUS_ATOM = Atom.make<EnvironmentThreadState["status"]>(
  EMPTY_ENVIRONMENT_THREAD_STATE.status,
).pipe(Atom.withLabel("mobile-thread-status:empty"));
const EMPTY_THREAD_ERROR_ATOM = Atom.make<Option.Option<ThreadSyncError>>(Option.none()).pipe(
  Atom.withLabel("mobile-thread-error:empty"),
);
const EMPTY_THREAD_HISTORY_ATOM = Atom.make<EnvironmentThreadState["history"]>(
  EMPTY_ENVIRONMENT_THREAD_STATE.history,
).pipe(Atom.withLabel("mobile-thread-history:empty"));

export function useThreadDetailStatus(
  ref: ScopedThreadRef | null,
): EnvironmentThreadState["status"] {
  return useAtomValue(
    ref === null ? EMPTY_THREAD_STATUS_ATOM : environmentThreadDetails.statusAtom(ref),
  );
}

export function useThreadDetailError(ref: ScopedThreadRef | null): Option.Option<ThreadSyncError> {
  return useAtomValue(
    ref === null ? EMPTY_THREAD_ERROR_ATOM : environmentThreadDetails.errorOptionAtom(ref),
  );
}

export function useThreadDetailHistory(
  ref: ScopedThreadRef | null,
): EnvironmentThreadState["history"] {
  return useAtomValue(
    ref === null ? EMPTY_THREAD_HISTORY_ATOM : environmentThreadDetails.historyAtom(ref),
  );
}

/** Keeps its value through streamed text; runs, sessions, and item status still update. */
export function useQuietThreadStructure(
  ref: ScopedThreadRef | null,
): EnvironmentThreadStructure | null {
  return useAtomValue(
    ref === null ? EMPTY_THREAD_STRUCTURE_ATOM : environmentThreadDetails.quietThreadAtom(ref),
  );
}

export function useSelectedThreadProjection(): EnvironmentThread | null {
  const { selectedThreadDetailRef } = useThreadSelection();
  return useAtomValue(
    selectedThreadDetailRef === null
      ? EMPTY_THREAD_PROJECTION_ATOM
      : environmentThreadDetails.threadAtom(selectedThreadDetailRef),
  );
}

/** Keeps its value through streamed assistant text and reasoning deltas. */
export function useQuietVisibleTurnItems(
  ref: ScopedThreadRef | null,
): ReadonlyArray<ThreadStructureVisibleTurnItem> {
  return useAtomValue(
    ref === null
      ? EMPTY_QUIET_VISIBLE_TURN_ITEMS_ATOM
      : environmentThreadDetails.quietVisibleTurnItemsAtom(ref),
  );
}

/**
 * Keeps its value through streamed assistant and reasoning text; each streaming row reads
 * `assistantMessageTextAtom` or `reasoningTextAtom` directly.
 */
export function useTimelineVisibleTurnItems(
  ref: ScopedThreadRef | null,
): OrchestrationV2ThreadProjection["visibleTurnItems"] {
  return useAtomValue(
    ref === null
      ? EMPTY_VISIBLE_TURN_ITEMS_ATOM
      : environmentThreadDetails.isolatedTimelineVisibleTurnItemsAtom(ref),
  );
}

const EMPTY_WORKTREE_PATH_ATOM = Atom.make<string | null>(null);
const EMPTY_PENDING_REQUESTS_ATOM = Atom.make<PendingThreadRequests | null>(null);

export function useThreadWorktreePath(ref: ScopedThreadRef | null) {
  return useAtomValue(
    ref === null ? EMPTY_WORKTREE_PATH_ATOM : environmentThreadDetails.worktreePathAtom(ref),
  );
}

export function useThreadPendingRequests(ref: ScopedThreadRef | null) {
  return useAtomValue(
    ref === null ? EMPTY_PENDING_REQUESTS_ATOM : environmentThreadDetails.pendingRequestsAtom(ref),
  );
}
