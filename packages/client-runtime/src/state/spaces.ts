import type { ProjectIconColor, ScopedProjectRef } from "@t3tools/contracts";

import { scopedProjectKey } from "../environment/scoped.ts";

export const SPACE_ICON_IDS = [
  "star",
  "briefcase",
  "home",
  "gamepad",
  "git-branch",
  "rocket",
  "flask",
  "palette",
  "book",
  "graduation-cap",
  "server",
  "smartphone",
  "music",
  "plane",
  "heart",
  "layers",
] as const;
export type SpaceIconId = (typeof SPACE_ICON_IDS)[number];
export const DEFAULT_SPACE_ICON: SpaceIconId = "star";

export const SPACE_COLORS = [
  "blue",
  "emerald",
  "violet",
  "orange",
  "rose",
  "cyan",
  "amber",
] as const satisfies readonly ProjectIconColor[];
export type SpaceColor = (typeof SPACE_COLORS)[number];

export const MAX_SPACE_NAME_LENGTH = 40;

/** A named set of projects. Threads follow their project, and a project can be in several Spaces. */
export interface Space {
  readonly id: string;
  readonly name: string;
  readonly icon: SpaceIconId;
  readonly color: SpaceColor;
  /** `scopedProjectKey` values. Keys of unreachable projects stay, so membership survives. */
  readonly projectKeys: readonly string[];
}

/** True when any of a logical project's checkouts belongs to the Space. */
export function spaceIncludesProject(
  space: Pick<Space, "projectKeys">,
  projectRefs: readonly ScopedProjectRef[],
): boolean {
  return projectRefs.some((ref) => space.projectKeys.includes(scopedProjectKey(ref)));
}

/** Adds or removes every checkout of a logical project. */
export function setSpaceMembership(
  projectKeys: readonly string[],
  projectRefs: readonly ScopedProjectRef[],
  included: boolean,
): readonly string[] {
  const refKeys = projectRefs.map(scopedProjectKey);
  return included
    ? [...new Set([...projectKeys, ...refKeys])]
    : projectKeys.filter((key) => !refKeys.includes(key));
}

/**
 * The Space to show once navigation opened a project: the open one if it has the project,
 * else the first that does, else all projects (`null`), which never narrows by itself.
 */
export function resolveSpaceForProject(
  spaces: readonly Space[],
  activeSpaceId: string | null,
  projectRefs: readonly ScopedProjectRef[],
): string | null {
  if (activeSpaceId === null) return null;
  const matches = spaces.filter((space) => spaceIncludesProject(space, projectRefs));
  return (matches.find((space) => space.id === activeSpaceId) ?? matches[0])?.id ?? null;
}

/** Steps through all projects and then each Space, wrapping at both ends. */
export function resolveAdjacentSpaceId(
  spaces: readonly Space[],
  activeSpaceId: string | null,
  step: 1 | -1,
): string | null {
  const ids = [null, ...spaces.map((space) => space.id)];
  return ids[(ids.indexOf(activeSpaceId) + step + ids.length) % ids.length] ?? null;
}

export function moveSpace(
  spaces: readonly Space[],
  spaceId: string,
  toIndex: number,
): readonly Space[] {
  const fromIndex = spaces.findIndex((space) => space.id === spaceId);
  if (fromIndex < 0 || toIndex < 0 || toIndex >= spaces.length || toIndex === fromIndex) {
    return spaces;
  }
  const next = [...spaces];
  next.splice(toIndex, 0, ...next.splice(fromIndex, 1));
  return next;
}

export function normalizeSpaceName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, MAX_SPACE_NAME_LENGTH).trim();
}

export function isSpaceNameTaken(
  spaces: readonly Space[],
  name: string,
  exceptSpaceId: string | null,
): boolean {
  const normalized = normalizeSpaceName(name).toLowerCase();
  return spaces.some(
    (space) => space.id !== exceptSpaceId && space.name.toLowerCase() === normalized,
  );
}

const ICON_WORDS: ReadonlyArray<readonly [SpaceIconId, RegExp]> = [
  ["gamepad", /\b(game|gaming|play)/i],
  ["git-branch", /\b(open.?source|oss|git|contrib)/i],
  ["briefcase", /\b(work|job|office|client|business|freelance)/i],
  ["home", /\b(home|personal|life|family|private)/i],
  ["graduation-cap", /\b(school|study|university|college|class|course|learn)/i],
  ["flask", /\b(lab|test|experiment|research|sandbox)/i],
  ["palette", /\b(design|art|creative)/i],
  ["server", /\b(server|infra|ops|devops|backend|homelab)/i],
  ["smartphone", /\b(mobile|phone|ios|android|apps?)\b/i],
  ["music", /\b(music|audio|sound)/i],
  ["book", /\b(book|blog|docs?|writing|notes?)\b/i],
  ["plane", /\b(travel|trip)/i],
  ["rocket", /\b(startup|launch|side|ship)/i],
];

/** Picks the icon a name suggests, so most Spaces need no icon choice. */
export function suggestSpaceIcon(name: string): SpaceIconId {
  return ICON_WORDS.find(([, words]) => words.test(name))?.[0] ?? DEFAULT_SPACE_ICON;
}

/** The first color no Space uses, then the palette again in order. */
export function nextSpaceColor(spaces: readonly Space[]): SpaceColor {
  return (
    SPACE_COLORS.find((color) => !spaces.some((space) => space.color === color)) ??
    SPACE_COLORS[spaces.length % SPACE_COLORS.length]!
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

/** Reads stored Spaces, dropping only the entries that cannot be used. */
export function parseSpaces(value: unknown): readonly Space[] {
  if (!Array.isArray(value)) return [];
  const spaces: Space[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || !isNonEmptyString(entry.id) || !isNonEmptyString(entry.name)) continue;
    const name = normalizeSpaceName(entry.name);
    if (name === "" || spaces.some((space) => space.id === entry.id)) continue;
    spaces.push({
      id: entry.id,
      name,
      icon: SPACE_ICON_IDS.find((icon) => icon === entry.icon) ?? DEFAULT_SPACE_ICON,
      color: SPACE_COLORS.find((color) => color === entry.color) ?? nextSpaceColor(spaces),
      projectKeys: Array.isArray(entry.projectKeys)
        ? [...new Set(entry.projectKeys.filter(isNonEmptyString))]
        : [],
    });
  }
  return spaces;
}
