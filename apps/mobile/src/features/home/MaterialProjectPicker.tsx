import type { MenuAction } from "@react-native-menu/menu";
import { useGT } from "gt-react-native";
import { useMemo } from "react";
import { Pressable, View } from "react-native";

import { AndroidAnchoredMenu } from "../../components/ui/AndroidAnchoredMenu.android";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { MaterialSpacePicker } from "../spaces/MaterialSpacePicker";
import type { SpaceMenu } from "../spaces/useSpaceMenu";
import type { HomeListFilterMenuProject } from "./home-list-filter-menu";

/** Direct project and Space selection for both Android thread-list headers. */
export function MaterialProjectPicker(props: {
  readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
  readonly selectedProjectKey: string | null;
  readonly onProjectChange: (projectKey: string | null) => void;
  readonly spaceMenu: SpaceMenu;
}) {
  const gt = useGT();
  const { scale, smallIconSize } = useAndroidControlSizing();
  const projectByAction = useMemo(
    () => new Map(props.projects.map((project) => [`project:${project.key}`, project])),
    [props.projects],
  );
  const selectedProject =
    props.selectedProjectKey === null
      ? undefined
      : projectByAction.get(`project:${props.selectedProjectKey}`);
  const label = selectedProject?.label ?? gt`All projects`;
  const { spaceMenu } = props;
  // The first Space is created from here; then it has a picker of its own.
  const spaceEntries = spaceMenu.hasSpaces ? [] : spaceMenu.entries;
  const actions = useMemo<MenuAction[]>(
    () => [
      {
        id: "project:all",
        title: gt`All projects`,
        state: props.selectedProjectKey === null ? "on" : undefined,
      },
      ...props.projects.map((project) => ({
        id: `project:${project.key}`,
        title: project.label,
        state: props.selectedProjectKey === project.key ? ("on" as const) : undefined,
      })),
      ...spaceEntries.map((entry) => ({ id: entry.id, title: entry.title })),
    ],
    [gt, props.projects, props.selectedProjectKey, spaceEntries],
  );

  const picker = (
    <AndroidAnchoredMenu
      className="min-w-0 flex-1"
      actions={actions}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "project:all") {
          props.onProjectChange(null);
          return;
        }
        const entry = spaceEntries.find((candidate) => candidate.id === nativeEvent.event);
        if (entry) {
          spaceMenu.onSelect(entry);
          return;
        }
        const project = projectByAction.get(nativeEvent.event);
        if (project) props.onProjectChange(project.key);
      }}
      renderLeadingAction={(action) => {
        const project = action.id === undefined ? undefined : projectByAction.get(action.id);
        if (spaceEntries.some((entry) => entry.id === action.id)) {
          return <SymbolView name="plus" size={20} tintColorClassName="accent-icon-muted" />;
        }
        return project?.environmentId ? (
          <ProjectFavicon
            environmentId={project.environmentId}
            faviconPath={project.faviconPath}
            projectTitle={project.label}
            size={20}
            workspaceRoot={project.workspaceRoot}
          />
        ) : null;
      }}
    >
      {(open) => (
        <Pressable
          accessibilityLabel={gt`Filter by project: ${{ label }}`}
          accessibilityRole="button"
          accessibilityState={{ selected: selectedProject !== undefined }}
          onPress={open}
          className="min-h-12 justify-center active:opacity-70"
        >
          <View
            className={`flex-row items-center rounded-full ${selectedProject ? "bg-secondary" : "bg-subtle"}`}
            style={{ minHeight: 40 * scale, gap: 7 * scale, paddingHorizontal: 12 * scale }}
          >
            <AppText
              className="min-w-0 flex-1 font-t3-medium text-header-foreground"
              numberOfLines={1}
              style={{ fontSize: 14 * scale }}
            >
              {label}
            </AppText>
            <SymbolView
              name="chevron.down"
              size={smallIconSize}
              tintColorClassName="accent-header-foreground"
            />
          </View>
        </Pressable>
      )}
    </AndroidAnchoredMenu>
  );
  if (!spaceMenu.hasSpaces) return picker;
  return (
    <>
      <MaterialSpacePicker {...spaceMenu} />
      {picker}
    </>
  );
}
