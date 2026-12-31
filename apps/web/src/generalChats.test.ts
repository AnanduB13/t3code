import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { Project } from "./types";
import {
  excludeGeneralChatsProject,
  GENERAL_CHAT_NEW_THREAD_OPTIONS,
  GENERAL_CHATS_PROJECT_ID,
  getGeneralChatNewThreadOptions,
  isGeneralChatsProjectAlreadyExistsError,
  isGeneralChatsProject,
  listChatMachines,
  resolveGeneralChatNewThreadOptions,
  resolveGeneralChatsStorageEnvironmentId,
} from "./generalChats";

const LOCAL_ENVIRONMENT_ID = EnvironmentId.make("local");
const REMOTE_ENVIRONMENT_ID = EnvironmentId.make("remote");

function makeProject(input: {
  readonly id: ProjectId;
  readonly environmentId?: EnvironmentId;
  readonly title?: string;
}): Project {
  return {
    id: input.id,
    environmentId: input.environmentId ?? LOCAL_ENVIRONMENT_ID,
    title: input.title ?? "Project",
    workspaceRoot: "/workspace",
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("general chats project", () => {
  it("recognizes the reserved project id", () => {
    expect(isGeneralChatsProject(makeProject({ id: GENERAL_CHATS_PROJECT_ID }))).toBe(true);
    expect(isGeneralChatsProject(makeProject({ id: ProjectId.make("regular") }))).toBe(false);
  });

  it("offers an unsent chat its own machine and every connected one", () => {
    const machine = (id: string, phase: "connected" | "offline") => ({
      environmentId: EnvironmentId.make(id),
      connection: { phase },
    });
    const machines = listChatMachines(
      [
        machine("current", "offline"),
        machine("without-chats", "connected"),
        machine("off", "offline"),
      ],
      [makeProject({ id: GENERAL_CHATS_PROJECT_ID, environmentId: EnvironmentId.make("current") })],
      EnvironmentId.make("current"),
    );
    expect(machines).toEqual([
      { environmentId: "current", projectId: GENERAL_CHATS_PROJECT_ID },
      { environmentId: "without-chats", projectId: null },
    ]);
  });

  it("keeps the selected chat home instead of falling back to the primary environment", () => {
    expect(
      resolveGeneralChatsStorageEnvironmentId(
        [{ environmentId: LOCAL_ENVIRONMENT_ID }, { environmentId: REMOTE_ENVIRONMENT_ID }],
        REMOTE_ENVIRONMENT_ID,
        LOCAL_ENVIRONMENT_ID,
      ),
    ).toBe(REMOTE_ENVIRONMENT_ID);
  });

  it("falls back when a previously selected chat home has been removed", () => {
    expect(
      resolveGeneralChatsStorageEnvironmentId(
        [{ environmentId: LOCAL_ENVIRONMENT_ID }],
        REMOTE_ENVIRONMENT_ID,
        LOCAL_ENVIRONMENT_ID,
      ),
    ).toBe(LOCAL_ENVIRONMENT_ID);
  });

  it("keeps the reserved project out of normal project lists", () => {
    const regularProject = makeProject({ id: ProjectId.make("regular") });
    const chatsProject = makeProject({ id: GENERAL_CHATS_PROJECT_ID });

    expect(excludeGeneralChatsProject([chatsProject, regularProject])).toEqual([regularProject]);
  });

  it("forces replacement drafts for chats to stay local", () => {
    expect(getGeneralChatNewThreadOptions(GENERAL_CHATS_PROJECT_ID)).toBe(
      GENERAL_CHAT_NEW_THREAD_OPTIONS,
    );
    expect(getGeneralChatNewThreadOptions(ProjectId.make("regular"))).toBeUndefined();
    expect(GENERAL_CHAT_NEW_THREAD_OPTIONS).toEqual({
      branch: null,
      worktreePath: null,
      envMode: "local",
      startFromOrigin: false,
      forceNewDraft: true,
    });
  });

  it("overrides contextual options for every new general chat", () => {
    expect(
      resolveGeneralChatNewThreadOptions(GENERAL_CHATS_PROJECT_ID, {
        branch: "feature/contextual-branch",
        worktreePath: "/workspace/contextual-worktree",
        envMode: "worktree",
        startFromOrigin: true,
      }),
    ).toEqual(GENERAL_CHAT_NEW_THREAD_OPTIONS);

    const regularOptions = { branch: "feature/regular", envMode: "worktree" } as const;
    expect(resolveGeneralChatNewThreadOptions(ProjectId.make("regular"), regularOptions)).toBe(
      regularOptions,
    );
  });

  it("recognizes only the exact duplicate general chats project invariant", () => {
    expect(
      isGeneralChatsProjectAlreadyExistsError({
        _tag: "OrchestrationCommandInvariantError",
        commandType: "project.create",
        detail: `Project '${GENERAL_CHATS_PROJECT_ID}' already exists and cannot be created twice.`,
      }),
    ).toBe(true);
    expect(
      isGeneralChatsProjectAlreadyExistsError({
        _tag: "OrchestrationCommandInvariantError",
        commandType: "project.create",
        detail: "Failed to create the workspace root.",
      }),
    ).toBe(false);
    expect(
      isGeneralChatsProjectAlreadyExistsError(
        new Error(
          `Orchestration command invariant failed (project.create): Project '${GENERAL_CHATS_PROJECT_ID}' already exists and cannot be created twice.`,
        ),
      ),
    ).toBe(true);
    expect(isGeneralChatsProjectAlreadyExistsError(new Error("already exists"))).toBe(false);
  });
});
