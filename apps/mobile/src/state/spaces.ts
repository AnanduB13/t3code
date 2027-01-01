import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  addProjectToSpace,
  findSpace,
  moveSpace,
  resolveAdjacentSpaceId,
  type Space,
} from "@t3tools/client-runtime/state/spaces";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { uuidv4 } from "../lib/uuid";
import type { Preferences } from "../persistence/mobile-preferences";
import { appAtomRegistry } from "./atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";

const NO_SPACES: readonly Space[] = [];

function spacesIn(preferences: Preferences) {
  const spaces = preferences.spaces ?? NO_SPACES;
  return { spaces, openSpace: findSpace(spaces, preferences.openSpaceId ?? null) };
}

function save(transform: (current: Preferences) => Partial<Preferences>) {
  void runAtomCommand(appAtomRegistry, saveMobilePreferences, { transform });
}

/** This device's Spaces. A null `openSpace` shows all projects. */
export function useSpaces() {
  const spaces = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences) ? spacesIn(preferences.value).spaces : NO_SPACES,
  );
  const openSpace = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences) ? spacesIn(preferences.value).openSpace : null,
  );
  return { spaces, openSpace };
}

/** The same, for an event handler. */
export function readSpaces() {
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  return spacesIn(AsyncResult.isSuccess(preferences) ? preferences.value : {});
}

/** Shows a Space's projects, or all of them for null. */
export function openSpace(spaceId: string | null) {
  save(() => ({ openSpaceId: spaceId }));
}

/** Steps to the next or previous Space, through all projects. */
export function openAdjacentSpace(step: 1 | -1) {
  save(({ spaces = NO_SPACES, openSpaceId = null }) => ({
    openSpaceId: resolveAdjacentSpaceId(spaces, findSpace(spaces, openSpaceId)?.id ?? null, step),
  }));
}

/** Adds the Space and opens it, or saves the edits to an existing one. */
export function saveSpace(spaceId: string | null, next: Omit<Space, "id">) {
  const id = spaceId ?? uuidv4();
  save(({ spaces = NO_SPACES }) =>
    spaceId === null
      ? { spaces: [...spaces, { ...next, id }], openSpaceId: id }
      : { spaces: spaces.map((space) => (space.id === id ? { ...next, id } : space)) },
  );
}

/** Its projects and threads stay. */
export function deleteSpace(spaceId: string) {
  save(({ spaces = NO_SPACES, openSpaceId }) => ({
    spaces: spaces.filter((space) => space.id !== spaceId),
    ...(openSpaceId === spaceId ? { openSpaceId: null } : {}),
  }));
}

/** Moves a Space one place, which also changes the order the shortcuts step through. */
export function shiftSpace(spaceId: string, step: 1 | -1) {
  save(({ spaces = NO_SPACES }) => ({
    spaces: moveSpace(spaces, spaceId, spaces.findIndex((space) => space.id === spaceId) + step),
  }));
}

/** A project the user adds while a Space is open belongs to that Space. */
export function addProjectToOpenSpace(projectRef: ScopedProjectRef) {
  if (readSpaces().openSpace === null) return;
  save(({ spaces = NO_SPACES, openSpaceId = null }) => ({
    spaces: addProjectToSpace(spaces, openSpaceId, projectRef),
  }));
}
