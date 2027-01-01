import {
  buildProjectGroups,
  type ProjectGroupingSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ScopedProjectRef } from "@t3tools/contracts";

import { excludeGeneralChatsProject } from "./generalChats";
import { getClientSettings } from "./hooks/useSettings";
import { readProjects } from "./state/entities";

/**
 * Each project's checkouts on every machine, also those the sidebar hides: a Space may know a
 * project by any one of them.
 */
export function buildProjectRefGroups(
  projects: ReadonlyArray<EnvironmentProject>,
  settings: ProjectGroupingSettings,
): ReadonlyArray<ReadonlyArray<ScopedProjectRef>> {
  return buildProjectGroups({
    projects: excludeGeneralChatsProject(projects),
    settings,
    groupScratchProjects: true,
  }).map((group) => group.memberProjectRefs);
}

/** The same, for an event handler. */
export function readProjectRefGroups() {
  return buildProjectRefGroups(readProjects(), selectProjectGroupingSettings(getClientSettings()));
}

/** Every checkout of the project `projectRef` belongs to. */
export function projectRefGroupOf(
  refGroups: ReadonlyArray<ReadonlyArray<ScopedProjectRef>>,
  projectRef: ScopedProjectRef,
): ReadonlyArray<ScopedProjectRef> {
  return (
    refGroups.find((refs) =>
      refs.some(
        (ref) =>
          ref.environmentId === projectRef.environmentId && ref.projectId === projectRef.projectId,
      ),
    ) ?? [projectRef]
  );
}
