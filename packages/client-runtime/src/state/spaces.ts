import type { ProjectIconColor, ScopedProjectRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { type M, msg } from "gt-i18n";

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
const DEFAULT_SPACE_ICON: SpaceIconId = "star";

/** Each icon's spoken name, and its name in the sets mobile draws from: Lucide, and SF Symbols for iOS menus. */
export const SPACE_ICONS = {
  star: {
    label: msg({ context: "icon name" })`Star`,
    lucide: "star",
    symbol: "star",
  },
  briefcase: {
    label: msg({ context: "icon name" })`Briefcase`,
    lucide: "briefcase",
    symbol: "briefcase",
  },
  home: {
    label: msg({ context: "icon name" })`House`,
    lucide: "house",
    symbol: "house",
  },
  gamepad: {
    label: msg({ context: "icon name" })`Gamepad`,
    lucide: "gamepad-2",
    symbol: "gamecontroller",
  },
  "git-branch": {
    label: msg({ context: "icon name" })`Branch`,
    lucide: "git-branch",
    symbol: "arrow.triangle.branch",
  },
  rocket: {
    label: msg({ context: "icon name" })`Rocket`,
    lucide: "rocket",
    symbol: "paperplane",
  },
  flask: {
    label: msg({ context: "icon name" })`Flask`,
    lucide: "flask-conical",
    symbol: "flask",
  },
  palette: {
    label: msg({ context: "icon name" })`Palette`,
    lucide: "palette",
    symbol: "paintpalette",
  },
  book: {
    label: msg({ context: "icon name" })`Book`,
    lucide: "book-open",
    symbol: "book",
  },
  "graduation-cap": {
    label: msg({ context: "icon name" })`Graduation cap`,
    lucide: "graduation-cap",
    symbol: "graduationcap",
  },
  server: {
    label: msg({ context: "icon name" })`Server`,
    lucide: "server",
    symbol: "server.rack",
  },
  smartphone: {
    label: msg({ context: "icon name" })`Phone`,
    lucide: "smartphone",
    symbol: "iphone",
  },
  music: {
    label: msg({ context: "icon name" })`Music`,
    lucide: "music",
    symbol: "music.note",
  },
  plane: {
    label: msg({ context: "icon name" })`Plane`,
    lucide: "plane",
    symbol: "airplane",
  },
  heart: {
    label: msg({ context: "icon name" })`Heart`,
    lucide: "heart",
    symbol: "heart",
  },
  layers: {
    label: msg({ context: "icon name" })`Layers`,
    lucide: "layers",
    symbol: "square.stack.3d.up",
  },
} as const satisfies Record<SpaceIconId, object>;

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
export const Space = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  icon: Schema.Literals(SPACE_ICON_IDS),
  color: Schema.Literals(SPACE_COLORS),
  /** `scopedProjectKey` values. Keys of unreachable projects stay, so membership survives. */
  projectKeys: Schema.Array(Schema.String),
});
export type Space = typeof Space.Type;

export function findSpace(spaces: readonly Space[], spaceId: string | null): Space | null {
  return spaces.find((space) => space.id === spaceId) ?? null;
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
 * `scopedProjectKey`s of every checkout of the Space's projects. `refGroups` holds each project's
 * checkouts.
 */
export function spaceProjectKeys(
  space: Pick<Space, "projectKeys">,
  refGroups: ReadonlyArray<readonly ScopedProjectRef[]>,
): ReadonlySet<string> {
  return new Set([
    ...space.projectKeys,
    ...refGroups
      .filter((refs) => spaceIncludesProject(space, refs))
      .flatMap((refs) => refs.map(scopedProjectKey)),
  ]);
}

/**
 * The groups a list shows while `space` is open; null shows them all. When `groups` leave out
 * the checkouts of some environments, pass every project's checkouts as `refGroups`: the Space may
 * know a project by one of those.
 */
export function groupsInSpace<Group>(
  groups: readonly Group[],
  space: Pick<Space, "projectKeys"> | null,
  refsOf: (group: Group) => readonly ScopedProjectRef[],
  refGroups: ReadonlyArray<readonly ScopedProjectRef[]> = groups.map(refsOf),
): readonly Group[] {
  if (space === null) return groups;
  const keys = spaceProjectKeys(space, refGroups);
  return groups.filter((group) => refsOf(group).some((ref) => keys.has(scopedProjectKey(ref))));
}

/** A project picker's order: the open Space's projects first, the rest still reachable. */
export function groupsInSpaceFirst<Group>(
  groups: readonly Group[],
  space: Pick<Space, "projectKeys"> | null,
  refsOf: (group: Group) => readonly ScopedProjectRef[],
): readonly Group[] {
  if (space === null) return groups;
  const inSpace = new Set(groupsInSpace(groups, space, refsOf));
  return [...inSpace, ...groups.filter((group) => !inSpace.has(group))];
}

/** A project the user adds while a Space is open belongs to that Space. */
export function addProjectToSpace(
  spaces: readonly Space[],
  spaceId: string | null,
  projectRef: ScopedProjectRef,
): readonly Space[] {
  const space = findSpace(spaces, spaceId);
  if (space === null || spaceIncludesProject(space, [projectRef])) return spaces;
  const projectKeys = setSpaceMembership(space.projectKeys, [projectRef], true);
  return spaces.map((entry) => (entry === space ? { ...entry, projectKeys } : entry));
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

function normalizeSpaceName(name: string): string {
  // By code point, so the cut never splits an emoji.
  return [...name.trim().replace(/\s+/g, " ")].slice(0, MAX_SPACE_NAME_LENGTH).join("").trim();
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

/** What an editor has typed and picked so far. A null icon follows the name. */
export interface SpaceDraft {
  readonly name: string;
  readonly icon: SpaceIconId | null;
  readonly color: SpaceColor;
  readonly projectKeys: readonly string[];
}

export function spaceDraft(spaces: readonly Space[], edited: Space | null): SpaceDraft {
  return {
    name: edited?.name ?? "",
    icon: edited?.icon ?? null,
    color: edited?.color ?? nextSpaceColor(spaces),
    projectKeys: edited?.projectKeys ?? [],
  };
}

/** The Space a draft would save, and why it cannot be saved yet. */
export function resolveSpaceDraft(
  spaces: readonly Space[],
  draft: SpaceDraft,
  editedSpaceId: string | null,
) {
  const name = normalizeSpaceName(draft.name);
  const nameTaken = name !== "" && isSpaceNameTaken(spaces, name, editedSpaceId);
  return {
    next: {
      name,
      icon: draft.icon ?? suggestSpaceIcon(draft.name),
      color: draft.color,
      projectKeys: draft.projectKeys,
    } satisfies Omit<Space, "id">,
    nameTaken,
    canSave: name !== "" && !nameTaken,
  };
}

/** The stored project filter, which only holds in the Space it was picked in. */
export function projectFilterKeyInSpace(
  filters:
    | { readonly projectKey: string | null; readonly spaceId?: string | null | undefined }
    | undefined,
  openSpaceId: string | null,
): string | null {
  return filters !== undefined && (filters.spaceId ?? null) === openSpaceId
    ? filters.projectKey
    : null;
}

export type SpaceMenuEntry = {
  readonly id: string;
  readonly title: string;
  /** SF Symbol. */
  readonly symbol:
    | (typeof SPACE_ICONS)[SpaceIconId]["symbol"]
    | "square.grid.2x2"
    | "pencil"
    | "plus";
  readonly selected: boolean;
} & (
  | { readonly action: "open"; readonly space: Space | null }
  | { readonly action: "edit"; readonly space: Space }
  | { readonly action: "new" }
);

/** The rows of a mobile Space menu. Without Spaces, only the one that creates the first. */
export function spaceMenuEntries(
  spaces: readonly Space[],
  openSpace: Space | null,
  resolve: M,
): readonly SpaceMenuEntry[] {
  const create = {
    id: "space-new",
    title: resolve(msg("New Space…")),
    symbol: "plus",
    selected: false,
    action: "new",
  } as const;
  if (spaces.length === 0) return [create];
  return [
    {
      id: "space-all",
      title: resolve(msg("All Spaces")),
      symbol: "square.grid.2x2",
      selected: openSpace === null,
      action: "open",
      space: null,
    },
    ...spaces.map((space) => ({
      id: `space:${space.id}`,
      title: space.name,
      symbol: SPACE_ICONS[space.icon].symbol,
      selected: space.id === openSpace?.id,
      action: "open" as const,
      space,
    })),
    ...(openSpace === null
      ? []
      : [
          {
            id: "space-edit",
            title: resolve(msg`Edit ${{ space: openSpace.name }}…`),
            symbol: "pencil" as const,
            selected: false,
            action: "edit" as const,
            space: openSpace,
          },
        ]),
    create,
  ];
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
