import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import {
  moveSpace,
  parseSpaces,
  setSpaceMembership,
  spaceIncludesProject,
  type Space,
} from "@t3tools/client-runtime/state/spaces";
import { EnvironmentId, type ScopedProjectRef, ThreadId } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { DraftId } from "./composerDraftStore";
import { resolveStorage } from "./lib/storage";
import { randomUUID } from "./lib/utils";
import type { ThreadRouteTarget } from "./threadRoutes";

export const SPACES_STORAGE_KEY = "t3code:spaces:v1";

/** Where the user left one Space, or all projects. */
export interface SpaceView {
  readonly target: ThreadRouteTarget | null;
  /** The project filter inside the Space. */
  readonly projectScopeKeys: readonly string[];
  readonly scrollTop: number;
}

const EMPTY_SPACE_VIEW: SpaceView = { target: null, projectScopeKeys: [], scrollTop: 0 };
const ALL_PROJECTS_KEY = "all";

export const spaceViewKey = (spaceId: string | null) => spaceId ?? ALL_PROJECTS_KEY;

/** Popover in the sidebar, or dialog when opened from somewhere the sidebar may be hidden. */
export interface SpaceEditorState {
  readonly surface: "sidebar" | "dialog";
  /** Null creates a Space. */
  readonly spaceId: string | null;
}

interface SpacesState {
  spaces: readonly Space[];
  /** Null shows all projects. */
  activeSpaceId: string | null;
  viewByKey: Readonly<Record<string, SpaceView>>;
  /**
   * Routes the open Space already accounts for: the thread shown now, plus the one a switch is
   * navigating to. Any other route is a navigation the sidebar follows into its Space.
   */
  heldRouteKeys: readonly (string | null)[];
  /** Direction of the last pointer switch, for the list's slide; 0 changes it in place. */
  slide: { readonly direction: -1 | 0 | 1; readonly count: number };
  editor: SpaceEditorState | null;
  createSpace: (input: Omit<Space, "id">) => string;
  updateSpace: (spaceId: string, patch: Partial<Omit<Space, "id">>) => void;
  deleteSpace: (spaceId: string) => void;
  moveSpace: (spaceId: string, toIndex: number) => void;
  toggleProject: (spaceId: string, projectRefs: readonly ScopedProjectRef[]) => void;
  /** A project the user adds while a Space is open belongs to that Space. */
  addProjectToActiveSpace: (projectRef: ScopedProjectRef) => void;
  activateSpace: (
    spaceId: string | null,
    heldRouteKeys: readonly (string | null)[],
    direction?: -1 | 0 | 1,
  ) => void;
  saveView: (spaceId: string | null, patch: Partial<SpaceView>) => void;
  setEditor: (editor: SpaceEditorState | null) => void;
}

type PersistedSpacesState = Pick<SpacesState, "spaces" | "activeSpaceId" | "viewByKey">;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

function parseTarget(value: unknown): ThreadRouteTarget | null {
  if (!isRecord(value)) return null;
  if (value.kind === "draft" && isNonEmptyString(value.draftId)) {
    return { kind: "draft", draftId: DraftId.make(value.draftId) };
  }
  if (value.kind !== "server" || !isRecord(value.threadRef)) return null;
  const { environmentId, threadId } = value.threadRef;
  return isNonEmptyString(environmentId) && isNonEmptyString(threadId)
    ? {
        kind: "server",
        threadRef: {
          environmentId: EnvironmentId.make(environmentId),
          threadId: ThreadId.make(threadId),
        },
      }
    : null;
}

export function parsePersistedSpaces(value: unknown): PersistedSpacesState {
  const stored = isRecord(value) ? value : {};
  const spaces = parseSpaces(stored.spaces);
  const storedViews = isRecord(stored.viewByKey) ? stored.viewByKey : {};
  const viewByKey: Record<string, SpaceView> = {};
  for (const key of [ALL_PROJECTS_KEY, ...spaces.map((space) => space.id)]) {
    const view = storedViews[key];
    if (!isRecord(view)) continue;
    viewByKey[key] = {
      target: parseTarget(view.target),
      projectScopeKeys: Array.isArray(view.projectScopeKeys)
        ? view.projectScopeKeys.filter(isNonEmptyString)
        : [],
      scrollTop:
        typeof view.scrollTop === "number" && view.scrollTop > 0 && Number.isFinite(view.scrollTop)
          ? view.scrollTop
          : 0,
    };
  }
  return {
    spaces,
    activeSpaceId: spaces.find((space) => space.id === stored.activeSpaceId)?.id ?? null,
    viewByKey,
  };
}

const updateSpaces = (
  spaces: readonly Space[],
  spaceId: string | null,
  update: (space: Space) => Space,
) => spaces.map((space) => (space.id === spaceId ? update(space) : space));

export const useSpacesStore = create<SpacesState>()(
  persist(
    (set) => ({
      spaces: [],
      activeSpaceId: null,
      viewByKey: {},
      heldRouteKeys: [],
      slide: { direction: 0, count: 0 },
      editor: null,
      createSpace: (input) => {
        const id = randomUUID();
        set((state) => ({ spaces: [...state.spaces, { ...input, id }] }));
        return id;
      },
      updateSpace: (spaceId, patch) =>
        set((state) => ({
          spaces: updateSpaces(state.spaces, spaceId, (space) => ({ ...space, ...patch })),
        })),
      deleteSpace: (spaceId) =>
        set((state) => {
          const { [spaceId]: _removed, ...viewByKey } = state.viewByKey;
          return {
            spaces: state.spaces.filter((space) => space.id !== spaceId),
            activeSpaceId: state.activeSpaceId === spaceId ? null : state.activeSpaceId,
            viewByKey,
          };
        }),
      moveSpace: (spaceId, toIndex) =>
        set((state) => ({ spaces: moveSpace(state.spaces, spaceId, toIndex) })),
      toggleProject: (spaceId, projectRefs) =>
        set((state) => ({
          spaces: updateSpaces(state.spaces, spaceId, (space) => ({
            ...space,
            projectKeys: setSpaceMembership(
              space.projectKeys,
              projectRefs,
              !spaceIncludesProject(space, projectRefs),
            ),
          })),
        })),
      addProjectToActiveSpace: (projectRef) =>
        set((state) =>
          state.activeSpaceId === null
            ? state
            : {
                spaces: updateSpaces(state.spaces, state.activeSpaceId, (space) =>
                  space.projectKeys.includes(scopedProjectKey(projectRef))
                    ? space
                    : {
                        ...space,
                        projectKeys: setSpaceMembership(space.projectKeys, [projectRef], true),
                      },
                ),
              },
        ),
      activateSpace: (activeSpaceId, heldRouteKeys, direction = 0) =>
        set((state) => ({
          activeSpaceId,
          heldRouteKeys,
          slide:
            activeSpaceId === state.activeSpaceId
              ? state.slide
              : { direction, count: state.slide.count + 1 },
        })),
      saveView: (spaceId, patch) =>
        set((state) => {
          // The outgoing position is also saved after a delete, which must not bring the view back.
          if (spaceId !== null && !state.spaces.some((space) => space.id === spaceId)) return state;
          const key = spaceViewKey(spaceId);
          return {
            viewByKey: {
              ...state.viewByKey,
              [key]: { ...EMPTY_SPACE_VIEW, ...state.viewByKey[key], ...patch },
            },
          };
        }),
      setEditor: (editor) => set({ editor }),
    }),
    {
      name: SPACES_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: ({ spaces, activeSpaceId, viewByKey }): PersistedSpacesState => ({
        spaces,
        activeSpaceId,
        viewByKey,
      }),
      merge: (persisted, current) => ({ ...current, ...parsePersistedSpaces(persisted) }),
    },
  ),
);

/**
 * Takes over Spaces edited in another window. Every write stores the whole state, so a window
 * holding an old list would overwrite the edit. The open Space stays this window's own.
 */
export function applySpacesFromStorage(raw: string | null): void {
  if (raw === null) return;
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return;
  }
  const { spaces } = parsePersistedSpaces(isRecord(stored) ? stored.state : null);
  const current = useSpacesStore.getState();
  if (JSON.stringify(spaces) === JSON.stringify(current.spaces)) return;
  useSpacesStore.setState({
    spaces,
    activeSpaceId: spaces.find((space) => space.id === current.activeSpaceId)?.id ?? null,
  });
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (event) => {
    if (event.key === SPACES_STORAGE_KEY) applySpacesFromStorage(event.newValue);
  });
}
