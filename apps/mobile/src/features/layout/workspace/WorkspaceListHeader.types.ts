import type { AppBarMenuItem } from "../../../components/ui/AppBar.types";
import type { SpaceMenu } from "../../spaces/useSpaceMenu";
import type { HomeListFilterMenuProject } from "../../home/home-list-filter-menu";

/** The header of the workspace thread list, on Home and in the sidebar column. */
export interface WorkspaceListHeaderProps {
  /** Spoken for the brand title, such as "T3 Code, Threads". */
  readonly accessibilityLabel: string;
  /** The connection status beside the brand opens environment settings. */
  readonly onOpenEnvironments: () => void;
  readonly search: {
    readonly value: string;
    readonly onChangeText: (value: string) => void;
    readonly onActiveChange?: (active: boolean) => void;
    readonly placeholder: string;
    readonly accessibilityLabel: string;
  };
  readonly filter: {
    readonly customized: boolean;
    readonly items: ReadonlyArray<AppBarMenuItem>;
  };
  /** Android: project and Space chips beside the brand; the filter menu then leaves both out. */
  readonly projectPicker?: {
    readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
    readonly selectedProjectKey: string | null;
    readonly onProjectChange: (projectKey: string | null) => void;
    readonly spaceMenu: SpaceMenu;
  };
  /** iOS: a settings button. Android reaches Settings from the workspace navigation. */
  readonly onOpenSettings?: () => void;
  /**
   * Set when the list is the workspace's sidebar column, which draws its own bar on iOS. Without
   * it the iOS workspace root's toolbar draws the list's bar and search.
   */
  readonly sidebar?: {
    readonly width: number;
    readonly visible: boolean;
    readonly onRequestVisibility: () => void;
  };
}

export function workspaceListFilterIcon(customized: boolean) {
  return customized
    ? "line.3.horizontal.decrease.circle.fill"
    : "line.3.horizontal.decrease.circle";
}
