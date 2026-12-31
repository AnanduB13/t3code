import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg, useMessages } from "gt-react";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import {
  GENERAL_CHATS_PROJECT_ID,
  GENERAL_CHATS_PROJECT_TITLE,
  GENERAL_CHATS_WORKSPACE_ROOT,
  isGeneralChatsProjectAlreadyExistsError,
} from "../generalChats";
import { resolveDefaultProviderModelSelection } from "../providerInstances";
import { readProject, waitForProject } from "../state/entities";
import { readEnvironmentProviders } from "../state/environments";
import { projectEnvironment } from "../state/projects";
import { useAtomCommand } from "../state/use-atom-command";
import { readLocalStorageValue, writeLocalStorageValue } from "./useLocalStorage";

const LAST_CHAT_ENVIRONMENT_STORAGE_KEY = "t3code:chat-storage-environment-id";
const lastChatEnvironmentSchema = Schema.NullOr(EnvironmentId);

/** The machine last picked for a chat, where the next new chat starts. */
export function readLastChatEnvironmentId(): EnvironmentId | null {
  return readLocalStorageValue(LAST_CHAT_ENVIRONMENT_STORAGE_KEY, null, lastChatEnvironmentSchema);
}

export function rememberLastChatEnvironmentId(environmentId: EnvironmentId): void {
  writeLocalStorageValue(
    LAST_CHAT_ENVIRONMENT_STORAGE_KEY,
    environmentId,
    null,
    lastChatEnvironmentSchema,
  );
}

/**
 * Finds or creates a machine's Chats project, resolving once it is in the client store because
 * drafts key off its stored path. A failure shows `failureTitle` in a toast and resolves null.
 */
export function useOpenGeneralChatsProject() {
  const m = useMessages();
  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });

  return async (
    environmentId: EnvironmentId,
    failureTitle: string,
  ): Promise<EnvironmentProject | null> => {
    const projectRef = scopeProjectRef(environmentId, GENERAL_CHATS_PROJECT_ID);
    const existing = readProject(projectRef);
    if (existing) return existing;

    const reportFailure = (error: unknown) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: failureTitle,
          description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
        }),
      );
      return null;
    };
    const result = await createProject({
      environmentId,
      input: {
        projectId: GENERAL_CHATS_PROJECT_ID,
        title: GENERAL_CHATS_PROJECT_TITLE,
        workspaceRoot: GENERAL_CHATS_WORKSPACE_ROOT,
        createWorkspaceRootIfMissing: true,
        defaultModelSelection: resolveDefaultProviderModelSelection(
          readEnvironmentProviders(environmentId) ?? [],
          null,
        ),
      },
    });
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return null;
      const error = squashAtomCommandFailure(result);
      // Another client may have created it first; its project is on the way.
      if (!isGeneralChatsProjectAlreadyExistsError(error)) return reportFailure(error);
    }
    return waitForProject(projectRef).catch(reportFailure);
  };
}
