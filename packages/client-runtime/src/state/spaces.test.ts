import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  groupsInSpace,
  isSpaceNameTaken,
  moveSpace,
  nextSpaceColor,
  parseSpaces,
  resolveAdjacentSpaceId,
  resolveSpaceForProject,
  setSpaceMembership,
  suggestSpaceIcon,
  type Space,
} from "./spaces.ts";

const ref = (environment: string, project: string) => ({
  environmentId: EnvironmentId.make(environment),
  projectId: ProjectId.make(project),
});
const space = (id: string, projectKeys: readonly string[] = []): Space => ({
  id,
  name: id,
  icon: "star",
  color: "blue",
  projectKeys,
});
const work = space("work", ["mac:api", "mac:shared"]);
const games = space("games", ["mac:drift", "mac:shared"]);
const spaces = [work, games];

describe("resolveSpaceForProject", () => {
  it("stays in the open Space when it has the project, and never leaves all projects", () => {
    expect(resolveSpaceForProject(spaces, "games", [ref("mac", "shared")])).toBe("games");
    expect(resolveSpaceForProject(spaces, null, [ref("mac", "api")])).toBeNull();
  });

  it("moves to a Space that has the project, or to all projects", () => {
    expect(resolveSpaceForProject(spaces, "games", [ref("mac", "api")])).toBe("work");
    expect(resolveSpaceForProject(spaces, "games", [ref("mac", "other")])).toBeNull();
  });
});

describe("membership", () => {
  it("adds and removes every checkout of a project and keeps keys it does not know", () => {
    const checkouts = [ref("mac", "api"), ref("linux", "api")];
    const added = setSpaceMembership(["offline:x", "mac:api"], checkouts, true);
    expect(added).toEqual(["offline:x", "mac:api", "linux:api"]);
    expect(setSpaceMembership(added, checkouts, false)).toEqual(["offline:x"]);
  });
});

describe("groupsInSpace", () => {
  it("keeps a project the Space knows by a checkout outside the listed environment", () => {
    const api = [ref("mac", "api"), ref("linux", "api")];
    const other = [ref("linux", "other")];
    expect(
      groupsInSpace([[ref("linux", "api")], other], work, (refs) => refs, [api, other]),
    ).toEqual([[ref("linux", "api")]]);
  });
});

describe("ordering", () => {
  it("steps through all projects and wraps", () => {
    expect(resolveAdjacentSpaceId(spaces, null, 1)).toBe("work");
    expect(resolveAdjacentSpaceId(spaces, "games", 1)).toBeNull();
    expect(resolveAdjacentSpaceId(spaces, null, -1)).toBe("games");
  });

  it("moves a Space and ignores positions outside the list", () => {
    expect(moveSpace(spaces, "games", 0).map(({ id }) => id)).toEqual(["games", "work"]);
    expect(moveSpace(spaces, "games", 2)).toBe(spaces);
    expect(moveSpace(spaces, "gone", 0)).toBe(spaces);
  });
});

describe("naming", () => {
  it("compares names without case or extra spaces", () => {
    expect(isSpaceNameTaken(spaces, "  WORK ", null)).toBe(true);
    expect(isSpaceNameTaken(spaces, "work", "work")).toBe(false);
  });

  it("suggests an icon from whole words", () => {
    expect(suggestSpaceIcon("Open Source")).toBe("git-branch");
    expect(suggestSpaceIcon("My games")).toBe("gamepad");
    expect(suggestSpaceIcon("Digital")).toBe("star");
  });
});

describe("parseSpaces", () => {
  it("keeps usable entries and repairs their unknown icons and colors", () => {
    const parsed = parseSpaces([
      { id: "a", name: " Work ", icon: "nope", projectKeys: ["mac:api", "mac:api", 3] },
      { id: "a", name: "Duplicate" },
      { id: "b", name: "   " },
      null,
      { id: "c", name: "Games", icon: "gamepad", color: "rose" },
    ]);
    expect(parsed).toEqual([
      { id: "a", name: "Work", icon: "star", color: "blue", projectKeys: ["mac:api"] },
      { id: "c", name: "Games", icon: "gamepad", color: "rose", projectKeys: [] },
    ]);
    expect(nextSpaceColor(parsed)).toBe("emerald");
    expect(parseSpaces("broken")).toEqual([]);
  });
});
