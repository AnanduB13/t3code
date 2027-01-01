import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  buildProjectGroups,
  pickableProjectGroups,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { spaceIncludesProject, type Space } from "@t3tools/client-runtime/state/spaces";
import { getThreadSortTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { ScopedProjectRef } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";

import { useComposerDraftStore } from "./composerDraftStore";
import { excludeGeneralChatsProject } from "./generalChats";
import { createNewThreadHandler } from "./hooks/useHandleNewThread";
import { getClientSettings } from "./hooks/useSettings";
import { spaceViewKey, useSpacesStore } from "./spacesStore";
import { readProjects, readThreadShell, readVisibleThreadShells } from "./state/entities";
import {
  buildThreadRouteParams,
  resolveThreadRouteTarget,
  threadRouteTargetKey,
  type ThreadRouteTarget,
} from "./threadRoutes";
import { useThreadSelectionStore } from "./threadSelectionStore";
import { useUiStateStore } from "./uiStateStore";

/** The project a route shows, or null once its thread or draft is gone. */
function readTargetProjectRef(target: ThreadRouteTarget | null): ScopedProjectRef | null {
  if (target === null) return null;
  if (target.kind === "draft") {
    const draft = useComposerDraftStore.getState().getDraftSession(target.draftId);
    return draft === null ? null : scopeProjectRef(draft.environmentId, draft.projectId);
  }
  const thread = readThreadShell(target.threadRef);
  return thread === null || thread.archivedAt !== null
    ? null
    : scopeProjectRef(thread.environmentId, thread.projectId);
}

/** Every open project checkout in the Space, or in all projects for null. */
function readSpaceProjectRefs(space: Space | null): readonly ScopedProjectRef[] {
  return pickableProjectGroups(
    buildProjectGroups({
      projects: excludeGeneralChatsProject(readProjects()),
      settings: selectProjectGroupingSettings(getClientSettings()),
      groupScratchProjects: true,
    }),
  )
    .filter((group) => space === null || spaceIncludesProject(space, group.memberProjectRefs))
    .flatMap((group) => group.memberProjectRefs);
}

/**
 * Opens a Space, or all projects for null, where the user left it: same thread, project filter
 * and scroll position. A Space without a remembered thread keeps the current one when it belongs
 * there, and otherwise opens its latest thread or a new draft. Choosing the open Space clears its
 * project filter. `direction` is the way the list slides; 0 for keyboard use.
 */
export async function switchSpace(
  router: AnyRouter,
  spaceId: string | null,
  direction: -1 | 0 | 1 = 0,
): Promise<void> {
  const store = useSpacesStore.getState();
  const uiState = useUiStateStore.getState();
  useThreadSelectionStore.getState().clearSelection();
  if (spaceId === store.activeSpaceId) {
    uiState.setSidebarProjectScopeKeys([]);
    return;
  }
  const findSpace = (id: string | null) => store.spaces.find((space) => space.id === id) ?? null;
  const space = findSpace(spaceId);
  if (spaceId !== null && space === null) return;

  const spaceRefs = readSpaceProjectRefs(space);
  const spaceKeys = new Set(spaceRefs.map(scopedProjectKey));
  const includesTarget = (keys: ReadonlySet<string>, target: ThreadRouteTarget | null) => {
    const projectRef = readTargetProjectRef(target);
    return projectRef !== null && keys.has(scopedProjectKey(projectRef));
  };
  const currentTarget = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  const leavingKeys = new Set(
    readSpaceProjectRefs(findSpace(store.activeSpaceId)).map(scopedProjectKey),
  );
  store.saveView(store.activeSpaceId, {
    projectScopeKeys: uiState.sidebarProjectScopeKeys,
    ...(includesTarget(leavingKeys, currentTarget) ? { target: currentTarget } : {}),
  });

  const view = store.viewByKey[spaceViewKey(spaceId)];
  const excluded = new Set(uiState.sidebarExcludedEnvironmentIds);
  const latestThread = () => {
    let latest: ThreadRouteTarget | null = null;
    let latestTimestamp = Number.NEGATIVE_INFINITY;
    for (const thread of readVisibleThreadShells()) {
      const { environmentId, projectId } = thread;
      if (thread.archivedAt !== null || excluded.has(environmentId)) continue;
      if (!spaceKeys.has(scopedProjectKey({ environmentId, projectId }))) continue;
      const timestamp = getThreadSortTimestamp(thread, "updated_at");
      if (timestamp <= latestTimestamp) continue;
      latestTimestamp = timestamp;
      latest = { kind: "server", threadRef: { environmentId, threadId: thread.id } };
    }
    return latest;
  };
  const target =
    [view?.target ?? null, currentTarget].find((candidate) =>
      includesTarget(spaceKeys, candidate),
    ) ??
    // All projects hides nothing, so it has no reason to leave a page such as Pull Requests.
    (space === null ? null : latestThread());

  const currentKey = threadRouteTargetKey(currentTarget);
  store.activateSpace(
    spaceId,
    target === null ? [currentKey] : [currentKey, threadRouteTargetKey(target)],
    direction,
  );
  uiState.setSidebarProjectScopeKeys(view?.projectScopeKeys ?? []);

  if (target !== null) {
    store.saveView(spaceId, { target });
    if (threadRouteTargetKey(target) === currentKey) return;
    await (target.kind === "server"
      ? router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(target.threadRef),
        })
      : router.navigate({ to: "/draft/$draftId", params: { draftId: target.draftId } }));
    return;
  }
  const newThreadRef =
    space === null ? undefined : spaceRefs.find((ref) => !excluded.has(ref.environmentId));
  if (newThreadRef !== undefined) await createNewThreadHandler(router)(newThreadRef);
}
