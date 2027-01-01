import { useAtomValue } from "@effect/atom-react";
import {
  buildHomeProjectScopes,
  sortHomeProjectScopes,
} from "@t3tools/client-runtime/state/home-project-scopes";
import {
  isPickableProjectMember,
  pickableProjectGroups,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  addProjectToSpace,
  findSpace,
  groupsInSpace,
  moveSpace,
  resolveAdjacentSpaceId,
  type Space,
} from "@t3tools/client-runtime/state/spaces";
import type { ScopedProjectRef } from "@t3tools/contracts";

import { randomUUID } from "../platform/native.ts";
import { preferencesAtom, readPreferences, savePreferences } from "./preferences.ts";
import { appAtomRegistry } from "./registry.ts";
import { connectedEnvironmentIdsAtom } from "./threadList.ts";
import { environmentProjects, environmentThreadShells } from "./threads.ts";

/** This device's Spaces. A null `openSpace` shows all projects. */
export function useSpaces() {
  const spaces = useAtomValue(preferencesAtom, (preferences) => preferences.spaces);
  const openSpace = useAtomValue(preferencesAtom, (preferences) =>
    findSpace(preferences.spaces, preferences.openSpaceId),
  );
  return { spaces, openSpace };
}

/** The same, for an event handler. */
export function readSpaces() {
  const { spaces, openSpaceId } = readPreferences();
  return { spaces, openSpace: findSpace(spaces, openSpaceId) };
}

/** Shows a Space's projects, or all of them for null. */
export function openSpace(spaceId: string | null): void {
  void savePreferences({ openSpaceId: spaceId });
}

/** Steps to the next or previous Space, through all projects. */
export function openAdjacentSpace(step: 1 | -1): void {
  const { spaces, openSpace: current } = readSpaces();
  openSpace(resolveAdjacentSpaceId(spaces, current?.id ?? null, step));
}

/** Adds the Space and opens it, or saves the edits to an existing one. */
export function saveSpace(spaceId: string | null, next: Omit<Space, "id">): void {
  const { spaces } = readPreferences();
  if (spaceId === null) {
    const id = randomUUID();
    void savePreferences({ spaces: [...spaces, { ...next, id }], openSpaceId: id });
  } else {
    void savePreferences({
      spaces: spaces.map((space) => (space.id === spaceId ? { ...next, id: spaceId } : space)),
    });
  }
}

/** Its projects and threads stay. */
export function deleteSpace(spaceId: string): void {
  const { spaces, openSpaceId } = readPreferences();
  void savePreferences({
    spaces: spaces.filter((space) => space.id !== spaceId),
    openSpaceId: openSpaceId === spaceId ? null : openSpaceId,
  });
}

/** Moves a Space one place, which also changes the order the shortcuts step through. */
export function shiftSpace(spaceId: string, step: 1 | -1): void {
  const { spaces } = readPreferences();
  const index = spaces.findIndex((space) => space.id === spaceId);
  void savePreferences({ spaces: moveSpace(spaces, spaceId, index + step) });
}

/** A project the user adds while a Space is open belongs to that Space. */
export function addProjectToOpenSpace(projectRef: ScopedProjectRef): void {
  const { spaces, openSpace: current } = readSpaces();
  if (current === null) return;
  void savePreferences({ spaces: addProjectToSpace(spaces, current.id, projectRef) });
}

/**
 * Where a new thread starts: `preferred` when the open Space has it, else that Space's most
 * recently used project. Without an open Space, or in an empty one, `preferred` stands.
 */
export function newThreadProjectInOpenSpace<Ref extends ScopedProjectRef>(
  preferred: Ref | undefined,
): Ref | ScopedProjectRef | undefined {
  const { openSpace: current } = readSpaces();
  if (current === null) return preferred;
  const scopes = groupsInSpace(
    pickableProjectGroups(
      buildHomeProjectScopes({
        projects: appAtomRegistry.get(environmentProjects.projectsAtom),
        environmentId: null,
        projectGroupingMode: readPreferences().projectGroupingMode,
      }),
    ),
    current,
    (scope) => scope.projectRefs,
  );
  const inSpace = scopes.some((scope) =>
    scope.projectRefs.some(
      (ref) =>
        ref.environmentId === preferred?.environmentId && ref.projectId === preferred.projectId,
    ),
  );
  if (inSpace) return preferred;
  const recentProjects = sortHomeProjectScopes({
    scopes,
    threads: appAtomRegistry.get(environmentThreadShells.navigationThreadShellsAtom),
    pendingTasks: [],
    projectSortOrder: "updated_at",
  })
    .flatMap((scope) => [scope.representative, ...scope.projects])
    .filter(isPickableProjectMember);
  const connected = appAtomRegistry.get(connectedEnvironmentIdsAtom);
  const recent =
    recentProjects.find((project) => connected.includes(project.environmentId)) ??
    recentProjects[0];
  return recent ? { environmentId: recent.environmentId, projectId: recent.id } : preferred;
}
