import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { startNewThreadFromContext, type ChatThreadActionContext } from "./chatThreadActions";

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");
const PROJECT_ID = ProjectId.make("project-1");
const FALLBACK_PROJECT_ID = ProjectId.make("project-2");

function createContext(overrides: Partial<ChatThreadActionContext> = {}): ChatThreadActionContext {
  return {
    activeDraftThread: null,
    activeThread: undefined,
    defaultProjectRef: scopeProjectRef(ENVIRONMENT_ID, FALLBACK_PROJECT_ID),
    handleNewThread: async () => {},
    ...overrides,
  };
}

describe("chatThreadActions", () => {
  it.each(["thread", "draft"] as const)(
    "creates in the selected sidebar project when an unrelated %s is open",
    async (kind) => {
      const handleNewThread = vi.fn<ChatThreadActionContext["handleNewThread"]>(async () => {});
      const unrelated = { environmentId: ENVIRONMENT_ID, projectId: PROJECT_ID };
      const selectedProjectRef = scopeProjectRef(
        EnvironmentId.make("remote-environment"),
        FALLBACK_PROJECT_ID,
      );

      await startNewThreadFromContext(
        createContext({
          activeThread: kind === "thread" ? unrelated : undefined,
          activeDraftThread: kind === "draft" ? unrelated : null,
          selectedProjectRef,
          handleNewThread,
        }),
      );

      expect(handleNewThread).toHaveBeenCalledExactlyOnceWith(selectedProjectRef);
    },
  );
});
