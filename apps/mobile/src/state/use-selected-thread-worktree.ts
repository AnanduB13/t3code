import * as Option from "effect/Option";
import { useThreadSelection } from "./use-thread-selection";
import { resolvePreferredThreadWorktreePath } from "../features/terminal/terminalLaunchContext";

export function useSelectedThreadWorktree() {
  return selectedThreadWorktree(useThreadSelection());
}

export function selectedThreadWorktree({
  selectedThread,
  selectedThreadProject,
  selectedThreadDetailState,
}: ReturnType<typeof useThreadSelection>) {
  const selectedThreadDetail = Option.getOrNull(selectedThreadDetailState.data);
  const selectedThreadWorktreePath = resolvePreferredThreadWorktreePath({
    threadShellWorktreePath: selectedThread?.worktreePath ?? null,
    threadDetailWorktreePath: selectedThreadDetail?.worktreePath ?? null,
  });

  return {
    selectedThreadWorktreePath,
    selectedThreadCwd: selectedThreadWorktreePath ?? selectedThreadProject?.workspaceRoot ?? null,
  };
}
