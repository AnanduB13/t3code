import {
  scopedProjectKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { findSpace, spaceProjectKeys } from "@t3tools/client-runtime/state/spaces";
import type { EnvironmentId } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";

import { hasPendingKeys } from "./components/chat/pendingKeys";
import { sortScopedProjectsForSidebar } from "./components/Sidebar.logic";
import { composerDraftHasUserContent, useComposerDraftStore } from "./composerDraftStore";
import { getClientSettings } from "./hooks/useSettings";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { readProjectRefGroups } from "./spaceProjects";
import { useSpacesStore } from "./spacesStore";
import { readProjects, readThreadShell, readVisibleThreadShells } from "./state/entities";
import { readEnvironment, readPrimaryEnvironmentId } from "./state/environments";
import { environmentSummaries } from "./state/presentation";
import { resolveThreadRouteTarget } from "./threadRoutes";

/** The project whose draft the home page opens: in the open Space, unless that has none. */
export function pickHomeProject(input: {
  projects: ReadonlyArray<EnvironmentProject>;
  threads: ReadonlyArray<EnvironmentThreadShell>;
  connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
  primary: {
    readonly environmentId: EnvironmentId;
    readonly connection: { readonly phase: string };
  } | null;
  /** The open Space's projects, as `scopedProjectKey`s. Null outside a Space. */
  spaceKeys: ReadonlySet<string> | null;
}): EnvironmentProject | null {
  const openProjects = input.projects.filter((project) => project.archivedAt == null);
  const spaceProjects = openProjects.filter((project) =>
    input.spaceKeys?.has(scopedProjectKey(scopeProjectRef(project.environmentId, project.id))),
  );
  const recentProjects = sortScopedProjectsForSidebar(
    spaceProjects.length > 0 ? spaceProjects : openProjects,
    input.threads,
    "updated_at",
  );
  const phase = input.primary?.connection.phase ?? "available";
  const starting = phase === "available" || phase === "connecting";
  // Keep the primary's cached projects usable while it connects. If every
  // machine is offline, preserve the existing recency order.
  const availableProject = recentProjects.find(
    (project) =>
      input.connectedEnvironmentIds.includes(project.environmentId) ||
      (starting && project.environmentId === input.primary?.environmentId),
  );
  return availableProject ?? recentProjects[0] ?? null;
}

/** `pickHomeProject` for an event handler. */
export function readHomeProject(
  projects: ReadonlyArray<EnvironmentProject>,
  spaceKeys: ReadonlySet<string> | null,
) {
  const primaryId = readPrimaryEnvironmentId();
  return pickHomeProject({
    projects,
    threads: readVisibleThreadShells(),
    connectedEnvironmentIds: appAtomRegistry.get(environmentSummaries.connectedEnvironmentIdsAtom),
    primary: primaryId === null ? null : readEnvironment(primaryId),
    spaceKeys,
  });
}

/** Whether the open page is the empty draft that the home page would open. */
export function isHomeDraftOpen(router: AnyRouter): boolean {
  const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  if (target?.kind !== "draft") return false;
  const { spaces, activeSpaceId } = useSpacesStore.getState();
  const openSpace = findSpace(spaces, activeSpaceId);
  const project = readHomeProject(
    readProjects(),
    openSpace && spaceProjectKeys(openSpace, readProjectRefGroups()),
  );
  if (project === null) return false;
  const { getComposerDraft, getDraftSessionByLogicalProjectKey } = useComposerDraftStore.getState();
  const draft = getDraftSessionByLogicalProjectKey(
    deriveLogicalProjectKeyFromSettings(
      project,
      selectProjectGroupingSettings(getClientSettings()),
    ),
  );
  return (
    draft?.draftId === target.draftId &&
    // Grouped checkouts share a draft, and home moves it to the project it picked.
    draft.environmentId === project.environmentId &&
    draft.projectId === project.id &&
    draft.promotedTo == null &&
    readThreadShell(scopeThreadRef(draft.environmentId, draft.threadId)) === null &&
    !hasPendingKeys(target.draftId) &&
    !composerDraftHasUserContent(getComposerDraft(target.draftId))
  );
}
