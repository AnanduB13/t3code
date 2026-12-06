import * as Workspace from "@t3tools/client-runtime/state/workspace";

import { m } from "../../i18n/messages";
import type { WorkspaceState } from "../../state/workspaceModel";
import type { MobileHomeMode } from "../layout/adaptive-workspace-context";

export type { HomeEmptyState } from "@t3tools/client-runtime/state/workspace";

export function deriveHomeEmptyState(
  catalogState: WorkspaceState,
  projectCount: number,
  resolve = m,
  mode: MobileHomeMode = "projects",
) {
  return Workspace.deriveHomeEmptyState(catalogState, projectCount, resolve, mode);
}
