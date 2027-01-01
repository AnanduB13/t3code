import {
  findSpace,
  groupsInSpace,
  resolveSpaceForProject,
  spaceProjectKeys,
} from "@t3tools/client-runtime/state/spaces";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

import { GENERAL_CHATS_PROJECT_ID } from "../generalChats";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { buildProjectRefGroups, projectRefGroupOf } from "../spaceProjects";
import { spaceViewKey, useSpacesStore } from "../spacesStore";
import { useProjects } from "../state/entities";
import { threadRouteTargetKey, type ThreadRouteTarget } from "../threadRoutes";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { useUiStateStore } from "../uiStateStore";
import { useClientSettings } from "./useSettings";

const NO_REF_GROUPS: ReturnType<typeof buildProjectRefGroups> = [];

/**
 * The open Space and the projects it shows. A thread opened from history, a link, the palette or
 * a notification moves the sidebar to a Space that has its project. Render decides that move, so
 * the first frame of the new route already lists the thread, and an effect stores it.
 */
export function useSidebarSpace(input: {
  readonly routeTarget: ThreadRouteTarget | null;
  readonly routeProjectRef: ScopedProjectRef | null;
  readonly projectGroups: readonly SidebarProjectSnapshot[];
  readonly isSearching: boolean;
}) {
  const { routeTarget, routeProjectRef, projectGroups, isSearching } = input;
  const spaces = useSpacesStore((state) => state.spaces);
  const activeSpaceId = useSpacesStore((state) => state.activeSpaceId);
  const heldRouteKeys = useSpacesStore((state) => state.heldRouteKeys);
  const routeKey = threadRouteTargetKey(routeTarget);
  const hasSpaces = spaces.length > 0;

  const projects = useProjects();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const projectRefGroups = hasSpaces
    ? buildProjectRefGroups(projects, groupingSettings)
    : NO_REF_GROUPS;
  const routeProjectRefs =
    routeProjectRef === null || routeProjectRef.projectId === GENERAL_CHATS_PROJECT_ID
      ? null
      : projectRefGroupOf(projectRefGroups, routeProjectRef);
  // Search results replace the list, so the move waits until it returns.
  const followsRoute =
    hasSpaces &&
    routeKey !== null &&
    routeProjectRefs !== null &&
    !isSearching &&
    !heldRouteKeys.includes(routeKey);
  const openSpaceId = followsRoute
    ? resolveSpaceForProject(spaces, activeSpaceId, routeProjectRefs)
    : activeSpaceId;
  const switchArrived = heldRouteKeys.length > 1 && heldRouteKeys.at(-1) === routeKey;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores the Space a route change moved to; routes change from history, links and notifications, with no shared handler
  useEffect(() => {
    const store = useSpacesStore.getState();
    if (followsRoute) {
      if (openSpaceId !== store.activeSpaceId) {
        const uiState = useUiStateStore.getState();
        store.saveView(store.activeSpaceId, { projectScopeKeys: uiState.sidebarProjectScopeKeys });
        useThreadSelectionStore.getState().clearSelection();
        uiState.setSidebarProjectScopeKeys([]);
      }
      store.activateSpace(openSpaceId, [routeKey]);
      store.saveView(openSpaceId, { target: routeTarget });
    } else if (switchArrived) {
      // Going back to the thread the switch left is a new navigation from here on.
      store.activateSpace(store.activeSpaceId, [routeKey]);
    }
  }, [followsRoute, openSpaceId, routeKey, routeTarget, switchArrived]);

  const openSpace = findSpace(spaces, openSpaceId);
  return {
    spaces,
    openSpace,
    /** The stored project filter belongs to the Space this render is leaving. */
    movedSpace: openSpaceId !== activeSpaceId,
    /** A switch is still navigating to the thread it restores. */
    isSwitching: hasSpaces && heldRouteKeys.length > 1 && heldRouteKeys.includes(routeKey),
    /** Every project's checkouts, on hidden machines too. Empty without Spaces. */
    projectRefGroups,
    spaceGroups: groupsInSpace(
      projectGroups,
      openSpace,
      (group) => group.memberProjectRefs,
      projectRefGroups,
    ),
    spaceProjectKeys: openSpace && spaceProjectKeys(openSpace, projectRefGroups),
  };
}

/** Keeps a scroll position per Space. `spaceId` is undefined while the list shows no Space. */
export function useSpaceScroll(
  contentRef: RefObject<HTMLElement | null>,
  spaceId: string | null | undefined,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores and records the scroll position of a DOM viewport that outlives each Space
  useLayoutEffect(() => {
    const viewport = contentRef.current?.closest("[data-slot=scroll-area-viewport]");
    if (spaceId === undefined || !viewport) return;
    const store = useSpacesStore.getState();
    viewport.scrollTop = store.viewByKey[spaceViewKey(spaceId)]?.scrollTop ?? 0;
    // By the time a switch commits, the browser may have clamped the viewport to the next list.
    let scrollTop = viewport.scrollTop;
    const onScroll = () => {
      scrollTop = viewport.scrollTop;
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      viewport.removeEventListener("scroll", onScroll);
      store.saveView(spaceId, { scrollTop });
    };
  }, [contentRef, spaceId]);
}

/** Slides the list in from the side of the Space the user clicked or swiped to. */
export function useSpaceSlide(
  contentRef: RefObject<HTMLElement | null>,
  headingRef: RefObject<HTMLElement | null>,
) {
  const slide = useSpacesStore((state) => state.slide);
  const playedRef = useRef(slide.count);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays a Web Animations slide on DOM nodes after the new list commits
  useLayoutEffect(() => {
    if (playedRef.current === slide.count) return;
    playedRef.current = slide.count;
    if (slide.direction === 0) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const element of [contentRef.current, headingRef.current]) {
      element?.animate(
        [
          { opacity: 0, translate: reduceMotion ? "none" : `${slide.direction * 18}px 0` },
          { opacity: 1, translate: "none" },
        ],
        { duration: 190, easing: "cubic-bezier(.23,1,.32,1)" },
      );
    }
  }, [contentRef, headingRef, slide]);
}
