import { useNavigation } from "@react-navigation/native";
import {
  groupsInSpace,
  type Space,
  spaceMenuEntries,
  type SpaceMenuEntry,
} from "@t3tools/client-runtime/state/spaces";
import { useMessages } from "gt-react-native";
import { useMemo } from "react";

import { useProjects } from "../../state/entities";
import { openSpace as showSpace, useSpaces } from "../../state/spaces";
import type { ResolvedHomeListOptions } from "../home/home-list-options";
import { buildHomeProjectScopes, type HomeProjectScope } from "../home/homeThreadList";

export interface SpaceMenu {
  readonly openSpace: Space | null;
  /** False leaves only the entry that creates the first Space. */
  readonly hasSpaces: boolean;
  readonly entries: readonly SpaceMenuEntry[];
  readonly onSelect: (entry: SpaceMenuEntry) => void;
}

/** What every Space picker lists, and what its rows do. */
export function useSpaceMenu(): SpaceMenu {
  const navigation = useNavigation();
  const m = useMessages();
  const { spaces, openSpace } = useSpaces();
  return {
    openSpace,
    hasSpaces: spaces.length > 0,
    entries: spaceMenuEntries(spaces, openSpace, m),
    onSelect: (entry) => {
      if (entry.action === "open") showSpace(entry.space?.id ?? null);
      else
        navigation.navigate(
          "SpaceEdit",
          entry.action === "edit" ? { spaceId: entry.space.id } : {},
        );
    },
  };
}

/** The project scopes a thread list shows in the open Space. */
export function useSpaceProjectScopes(
  projectScopes: readonly HomeProjectScope[],
  openSpace: Space | null,
  options: Pick<ResolvedHomeListOptions, "selectedEnvironmentId" | "projectGroupingMode">,
): readonly HomeProjectScope[] {
  const projects = useProjects();
  const { selectedEnvironmentId, projectGroupingMode } = options;
  return useMemo(
    () =>
      groupsInSpace(
        projectScopes,
        openSpace,
        (scope) => scope.projectRefs,
        (openSpace === null || selectedEnvironmentId === null
          ? projectScopes
          : buildHomeProjectScopes({ projects, environmentId: null, projectGroupingMode })
        ).map((scope) => scope.projectRefs),
      ),
    [projectScopes, openSpace, projects, selectedEnvironmentId, projectGroupingMode],
  );
}
