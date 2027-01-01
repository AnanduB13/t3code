import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import type {
  EnvironmentId,
  EnvironmentMachineKind,
  ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { part, plural, T, useGT } from "gt-react";
import type { Space } from "@t3tools/client-runtime/state/spaces";
import {
  CheckIcon,
  ChevronDownIcon,
  CircleDashedIcon,
  FolderIcon,
  LayersIcon,
  PencilIcon,
  SettingsIcon,
} from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
  useReducer,
  useRef,
  useState,
} from "react";

import { useOrderWhileOpen } from "~/hooks/useOrderWhileOpen";
import { useProjectPin } from "~/hooks/useProjectGroupUpdate";
import { shortcutLabelForCommand } from "~/keybindings";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { textDirection } from "~/textDirection";
import { SidebarEnvironmentFilter } from "./SidebarEnvironmentFilter";
import { ProjectRowActions } from "../ProjectComboboxRow";
import { ProjectEnvironmentBadge } from "../ProjectEnvironmentBadge";
import { ProjectFavicon } from "../ProjectFavicon";
import { isProjectPinShortcut, ProjectPinButton } from "../ProjectPinButton";
import {
  aggregateProjectActivity,
  buildProjectActivityByPhysicalKey,
  type ProjectScopeActivity,
} from "../ProjectScopeActivity.logic";
import { reduceSidebarProjectScopeMenuState } from "../Sidebar.logic";
import { useVirtualizedCombobox, VirtualizedComboboxList } from "../VirtualizedComboboxList";
import { Button } from "../ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import { TooltipScrollDismissArea } from "../ui/tooltip";
import { SpaceIcon } from "../spaces/SpaceIcon";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

const ALL_PROJECTS_SCOPE_VALUE = "all";

const EMPTY_PROJECT_GROUP_MAP: ReadonlyMap<string, SidebarProjectSnapshot> = new Map();
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const EMPTY_PROJECT_ACTIVITY_MAP: ReadonlyMap<string, ProjectScopeActivity> = new Map();
const NO_PROJECT_ACTIVITY: ProjectScopeActivity = { runningCount: 0, unreadCount: 0 };

function identityKey(value: string) {
  return value;
}

function ProjectScopeRowIcon(props: {
  readonly isSelected: boolean;
  readonly children: ReactNode;
}) {
  return (
    <span className="relative flex shrink-0">
      {props.children}
      {props.isSelected ? (
        <span className="pointer-events-none absolute -right-1 -bottom-1 grid size-3 place-items-center rounded-full bg-primary ring-2 ring-popover">
          <CheckIcon className="size-2 text-primary-foreground" strokeWidth={4} aria-hidden />
        </span>
      ) : null}
    </span>
  );
}

function ProjectActivityIndicators({ activity }: { activity: ProjectScopeActivity }) {
  const gt = useGT();
  if (activity.runningCount === 0 && activity.unreadCount === 0) return null;

  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {activity.runningCount > 0 ? (
        <span
          className="inline-flex items-center gap-0.5 text-info"
          role="img"
          aria-label={gt`${plural(
            { count: activity.runningCount },
            {
              one: part`${{ count: activity.runningCount }} task running`,
              other: part`${{ count: activity.runningCount }} tasks running`,
            },
          )}`}
          data-project-running-count={activity.runningCount}
        >
          <CircleDashedIcon className="size-3.5" />
          {activity.runningCount > 1 ? (
            <span className="text-3xs tabular-nums">{activity.runningCount}</span>
          ) : null}
        </span>
      ) : null}
      {activity.unreadCount > 0 ? (
        <span
          className="size-2 rounded-full bg-info"
          role="img"
          aria-label={gt`${plural(
            { count: activity.unreadCount },
            {
              one: part`${{ count: activity.unreadCount }} unread completed task`,
              other: part`${{ count: activity.unreadCount }} unread completed tasks`,
            },
          )}`}
          data-project-unread-count={activity.unreadCount}
        />
      ) : null}
    </span>
  );
}

export interface SidebarProjectScopeMenuProps {
  /** The popup matches this element's width, so it stays inside the sidebar. */
  readonly anchor: RefObject<HTMLDivElement | null>;
  readonly environments: readonly { environmentId: EnvironmentId; label: string }[];
  readonly excludedEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly onChangeEnvironmentFilter: (next: ReadonlySet<EnvironmentId>) => void;
  readonly scopeGroups: readonly SidebarProjectSnapshot[];
  readonly scopedProjectGroups: readonly SidebarProjectSnapshot[];
  readonly projectScopeKeys: readonly string[];
  readonly showProjectEnvironments: boolean;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly environmentMachineById: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>;
  readonly keybindings: ResolvedKeybindingsConfig;
  /** Feeds each row's running and unread counts, which are only computed while the menu is open. */
  readonly threads: readonly EnvironmentThreadShell[];
  readonly lastVisitedAtByThreadKey: Readonly<Record<string, string>>;
  readonly onSetProjectScopeKeys: (keys: readonly string[]) => void;
  readonly onToggleProjectScopeKey: (key: string) => void;
  readonly onOpenProjectSettings: (projectGroup: SidebarProjectSnapshot) => void;
  /**
   * Set once Spaces exist: the trigger is then the list's heading and names the open Space, or
   * all projects for null.
   */
  readonly heading?: { readonly space: Space | null } | undefined;
  /** Edits the open Space, or creates one when none is open. */
  readonly onEditSpace: (spaceId: string | null) => void;
}

/**
 * Isolated sidebar project scope dropdown. Keeps transient open/search state and virtualized
 * list work out of `Sidebar` so opening or filtering never re-renders thread rows.
 */
export function SidebarProjectScopeMenu({
  anchor,
  environments,
  excludedEnvironmentIds,
  onChangeEnvironmentFilter,
  scopeGroups,
  scopedProjectGroups,
  projectScopeKeys,
  showProjectEnvironments,
  primaryEnvironmentId,
  environmentMachineById,
  keybindings,
  threads,
  lastVisitedAtByThreadKey,
  onSetProjectScopeKeys,
  onToggleProjectScopeKey,
  onOpenProjectSettings,
  heading,
  onEditSpace,
}: SidebarProjectScopeMenuProps) {
  const space = heading?.space ?? null;
  const gt = useGT();
  const selected = environments.filter(
    (environment) => !excludedEnvironmentIds.has(environment.environmentId),
  );
  const filtered = selected.length < environments.length;
  const showEnvironmentFilter = environments.length > 1 || filtered;
  const environmentLabel = !filtered
    ? gt`All environments`
    : selected.length === 0
      ? gt`No environments`
      : selected.length === 1
        ? selected[0]!.label
        : gt`${plural(
            { count: selected.length },
            {
              one: part`${{ count: selected.length }} environments`,
              other: part`${{ count: selected.length }} environments`,
            },
          )}`;

  const projectLabel =
    scopedProjectGroups.length > 0
      ? gt`Projects: ${{ projects: scopedProjectGroups.map((project) => project.displayName).join(", ") }}`
      : gt`Projects`;
  const [menuState, dispatchMenu] = useReducer(reduceSidebarProjectScopeMenuState, {
    open: false,
    query: "",
  });
  const [popupMounted, setPopupMounted] = useState(false);
  const hasPopupContent = menuState.open || popupMounted;
  const baseFilter = ComboboxPrimitive.useFilter();
  const { canPinProjectGroup, toggleProjectGroupPin } = useProjectPin();
  const combobox = useVirtualizedCombobox();
  // Safari may click after Ctrl+click opens settings; suppress that selection until the picker reopens.
  const suppressNextScopeChangeRef = useRef(false);
  // The editor opens after this popup has closed, or handing focus back would close it again.
  const editSpaceAfterCloseRef = useRef(false);

  // Keeping string keys available while closed lets Base UI track selectedIndex before open
  // without allocating row maps or search sets.
  const baseKeys: readonly string[] = [
    ALL_PROJECTS_SCOPE_VALUE,
    ...scopeGroups.map((project) => project.projectKey),
  ];
  const projectGroupByScopeKey: ReadonlyMap<string, SidebarProjectSnapshot> = hasPopupContent
    ? new Map(scopeGroups.map((project) => [project.projectKey, project] as const))
    : EMPTY_PROJECT_GROUP_MAP;
  const projectActivityByPhysicalKey = hasPopupContent
    ? buildProjectActivityByPhysicalKey({ threads, lastVisitedAtByThreadKey })
    : EMPTY_PROJECT_ACTIVITY_MAP;
  const projectActivityByScopeKey: ReadonlyMap<string, ProjectScopeActivity> = hasPopupContent
    ? new Map(
        scopeGroups.map(
          (project) =>
            [
              project.projectKey,
              aggregateProjectActivity(project.memberProjectRefs, projectActivityByPhysicalKey),
            ] as const,
        ),
      )
    : EMPTY_PROJECT_ACTIVITY_MAP;
  const allProjectsActivity = hasPopupContent
    ? aggregateProjectActivity(
        scopeGroups.flatMap((project) => project.memberProjectRefs),
        projectActivityByPhysicalKey,
      )
    : NO_PROJECT_ACTIVITY;

  // Pinning from a row keeps rows in place while the menu is open.
  const orderedKeys = useOrderWhileOpen(baseKeys, identityKey, hasPopupContent);

  const projectScopeKeySet: ReadonlySet<string> = hasPopupContent
    ? new Set(projectScopeKeys)
    : EMPTY_STRING_SET;

  const selectedKey =
    projectScopeKeys.length > 1
      ? null
      : (orderedKeys.find((key) => key === (projectScopeKeys[0] ?? ALL_PROJECTS_SCOPE_VALUE)) ??
        ALL_PROJECTS_SCOPE_VALUE);

  const initialSelectedIndex =
    hasPopupContent && projectScopeKeys.length > 0 ? orderedKeys.indexOf(projectScopeKeys[0]!) : -1;

  const normalizedQuery = hasPopupContent ? menuState.query.trim().normalize("NFC") : "";
  const filteredKeys: readonly string[] =
    !hasPopupContent || normalizedQuery.length === 0
      ? orderedKeys
      : orderedKeys.filter((key) => {
          if (key === ALL_PROJECTS_SCOPE_VALUE) return false;
          const project = projectGroupByScopeKey.get(key);
          return (
            project !== undefined &&
            baseFilter.contains(project.displayName.normalize("NFC"), normalizedQuery)
          );
        });

  const labelForKey = (key: string) => {
    if (key === ALL_PROJECTS_SCOPE_VALUE) {
      return space ? gt`Everything in ${{ space: space.name }}` : gt`All projects`;
    }
    return projectGroupByScopeKey.get(key)?.displayName ?? key;
  };

  const pinShortcutLabel = hasPopupContent
    ? shortcutLabelForCommand(keybindings, "thread.pin")
    : null;

  const handleProjectSettings = (
    event: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLInputElement>,
    projectGroup: SidebarProjectSnapshot,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    suppressNextScopeChangeRef.current = true;
    combobox.clearHighlight();
    dispatchMenu({ type: "project-settings-opened" });
    onOpenProjectSettings(projectGroup);
  };

  const commitKeySelection = (key: string) => {
    if (key === ALL_PROJECTS_SCOPE_VALUE) {
      onSetProjectScopeKeys([]);
    } else {
      onSetProjectScopeKeys([key]);
    }
  };

  const listExtraData = {
    projectScopeKeys,
    showProjectEnvironments,
    primaryEnvironmentId,
    environmentMachineById,
    pinShortcutLabel,
    scopeGroups,
    projectActivityByScopeKey,
    allProjectsActivity,
    space,
  };
  const triggerLabel = filtered
    ? gt`${{ projects: projectLabel }} · ${{ environments: environmentLabel }}`
    : projectLabel;

  return (
    <Combobox
      items={orderedKeys}
      filteredItems={filteredKeys}
      autoHighlight
      virtualized
      itemToStringLabel={labelForKey}
      open={menuState.open}
      onOpenChange={(open, eventDetails) => {
        if (eventDetails.isCanceled) return;
        if (open) {
          suppressNextScopeChangeRef.current = false;
          setPopupMounted(true);
        }
        if (!open) combobox.clearHighlight();
        dispatchMenu({ type: "open-changed", open });
      }}
      onOpenChangeComplete={(open) => {
        if (open) return;
        setPopupMounted(false);
        if (!editSpaceAfterCloseRef.current) return;
        editSpaceAfterCloseRef.current = false;
        onEditSpace(space?.id ?? null);
      }}
      onItemHighlighted={(key, eventDetails) => {
        combobox.onItemHighlighted(menuState.open, key, eventDetails);
      }}
      value={selectedKey}
      onValueChange={(key, eventDetails) => {
        if (suppressNextScopeChangeRef.current) {
          suppressNextScopeChangeRef.current = false;
          return;
        }
        if (!key) return;
        if (
          key !== ALL_PROJECTS_SCOPE_VALUE &&
          eventDetails.event instanceof MouseEvent &&
          eventDetails.event.shiftKey
        ) {
          // Canceling skips Base UI's commit, which would freeze the search query, and its close.
          eventDetails.cancel();
          onToggleProjectScopeKey(key);
          return;
        }
        commitKeySelection(key);
      }}
    >
      <ComboboxTrigger
        render={
          heading ? (
            <button
              type="button"
              aria-label={gt`${{ space: space?.name ?? gt`All projects` }}. ${{ filter: triggerLabel }}`}
              className="group/space-heading flex h-7 max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md px-2 text-left text-sm outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
          ) : (
            <SidebarHeaderIconButton label={triggerLabel} />
          )
        }
      >
        {heading ? (
          <>
            <span className="truncate font-semibold text-sidebar-foreground" dir="auto">
              {space ? space.name : gt`All projects`}
              {scopedProjectGroups.length > 0 ? (
                <span className="font-normal text-sidebar-muted-foreground">
                  {" / "}
                  <bdi>{scopedProjectGroups.map((project) => project.displayName).join(", ")}</bdi>
                </span>
              ) : null}
            </span>
            {filtered ? (
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
            ) : null}
            <ChevronDownIcon
              aria-hidden
              className="size-3.5 shrink-0 text-sidebar-muted-foreground/70 group-hover/space-heading:text-sidebar-foreground"
            />
          </>
        ) : scopedProjectGroups.length > 1 ? (
          <span className="flex shrink-0">
            {scopedProjectGroups.slice(0, 2).map((project, index) => (
              <span
                key={project.projectKey}
                className={
                  index === 0 ? "flex" : "-ml-1 flex rounded-[25%] bg-sidebar ring-2 ring-sidebar"
                }
              >
                <ProjectFavicon
                  project={project}
                  fallbackProjects={groupIconFallbacks(project.memberProjects, project)}
                  className="size-3.5"
                />
              </span>
            ))}
          </span>
        ) : scopedProjectGroups[0] ? (
          <span className="flex shrink-0">
            <ProjectFavicon
              project={scopedProjectGroups[0]}
              fallbackProjects={groupIconFallbacks(
                scopedProjectGroups[0].memberProjects,
                scopedProjectGroups[0],
              )}
              className="size-4"
            />
          </span>
        ) : (
          <FolderIcon className="size-4" />
        )}
        {filtered && !heading ? (
          <span
            aria-hidden
            className="absolute top-1 right-1 size-1.5 rounded-full bg-warning ring-2 ring-sidebar"
          />
        ) : null}
      </ComboboxTrigger>
      {/* Refocusing the trigger after a pointer close shows its focus ring and opens its tooltip. */}
      <ComboboxPopup
        maxHeight={showEnvironmentFilter ? "available" : "default"}
        aria-label={gt`Projects`}
        align="start"
        collisionAvoidance={{ side: "flip", align: "shift" }}
        // Match the header row so resizing the sidebar keeps the popup inside it and long
        // project names truncate.
        anchor={anchor}
        className="w-(--anchor-width) overflow-hidden"
        finalFocus={(closeType) => closeType === "keyboard"}
        render={<TooltipScrollDismissArea holdPositionOnExit />}
      >
        <ComboboxSearchInput
          aria-label={gt`Search projects`}
          placeholder={gt`Search projects...`}
          value={menuState.query}
          onKeyDown={(event) => {
            if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) {
              return;
            }
            const scopeKey = combobox.getHighlightedKey();
            const project = scopeKey ? projectGroupByScopeKey.get(scopeKey) : null;
            // The thread pin shortcut pins the highlighted project here.
            if (
              project &&
              canPinProjectGroup(project) &&
              isProjectPinShortcut(event, keybindings)
            ) {
              event.preventDefault();
              event.stopPropagation();
              toggleProjectGroupPin(project);
              return;
            }
            if (event.ctrlKey || event.altKey || event.metaKey) return;
            if (event.shiftKey && event.key === "Enter") {
              if (!project) return;
              event.preventDefault();
              onToggleProjectScopeKey(project.projectKey);
              return;
            }
            if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) {
              return;
            }
            if (project) handleProjectSettings(event, project);
          }}
          onChange={(event) => {
            dispatchMenu({
              type: "query-changed",
              query: event.target.value,
            });
          }}
        />
        <ComboboxEmpty>
          <T>No matching projects.</T>
        </ComboboxEmpty>
        <VirtualizedComboboxList
          items={filteredKeys}
          controller={combobox}
          extraData={listExtraData}
          initialSelectedIndex={initialSelectedIndex}
          searchQuery={menuState.query}
          aria-multiselectable
          aria-label={gt`Projects`}
          renderItem={(key, index) => {
            const label = labelForKey(key);
            const project = projectGroupByScopeKey.get(key) ?? null;
            const isSelected = project
              ? projectScopeKeySet.has(key)
              : projectScopeKeys.length === 0;
            return (
              <ComboboxItem
                key={key}
                index={index}
                aria-posinset={index + 1}
                aria-setsize={filteredKeys.length}
                hideIndicator
                value={key}
                aria-selected={isSelected}
                // The icon badge marks selection; Base UI's single value would shade one row.
                data-selected={undefined}
                onContextMenu={(event) => {
                  if (project) handleProjectSettings(event, project);
                }}
              >
                <ProjectScopeRowIcon isSelected={isSelected}>
                  {project ? (
                    <ProjectFavicon
                      project={project}
                      fallbackProjects={groupIconFallbacks(project.memberProjects, project)}
                      className="size-4 shrink-0"
                      defer
                    />
                  ) : space ? (
                    <SpaceIcon icon={space.icon} className="size-4 shrink-0" />
                  ) : (
                    <FolderIcon className="size-4 shrink-0" />
                  )}
                </ProjectScopeRowIcon>
                <span
                  className="min-w-0 truncate text-sm"
                  dir={project || space ? textDirection(label) : undefined}
                >
                  {label}
                </span>
                <ProjectActivityIndicators
                  activity={
                    project
                      ? (projectActivityByScopeKey.get(key) ?? NO_PROJECT_ACTIVITY)
                      : allProjectsActivity
                  }
                />
                {project && showProjectEnvironments ? (
                  <ProjectEnvironmentBadge
                    group={project}
                    primaryEnvironmentId={primaryEnvironmentId}
                    machineByEnvironmentId={environmentMachineById}
                  />
                ) : null}
                {project ? (
                  <ProjectRowActions
                    pin={
                      canPinProjectGroup(project) ? (
                        <ProjectPinButton
                          name={project.displayName}
                          pinned={project.pinned}
                          shortcutLabel={pinShortcutLabel}
                          onToggle={() => toggleProjectGroupPin(project)}
                        />
                      ) : null
                    }
                    settings={
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        tabIndex={-1}
                        aria-hidden="true"
                        title={gt`Project settings for ${{ project: project.displayName }}`}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          handleProjectSettings(event, project);
                        }}
                      >
                        <SettingsIcon className="size-3.5" />
                      </Button>
                    }
                  />
                ) : (
                  // Keeps "All projects" as tall as the project rows.
                  <span className="ml-auto size-7 shrink-0 sm:size-6" />
                )}
              </ComboboxItem>
            );
          }}
        />
        {showEnvironmentFilter ? (
          <SidebarEnvironmentFilter
            label={environmentLabel}
            selectedCount={selected.length}
            environments={environments}
            excludedEnvironmentIds={excludedEnvironmentIds}
            machineByEnvironmentId={environmentMachineById}
            primaryEnvironmentId={primaryEnvironmentId}
            onChange={onChangeEnvironmentFilter}
          />
        ) : null}
        {space || !heading ? (
          <div className="border-t p-1">
            <button
              type="button"
              onClick={() => {
                editSpaceAfterCloseRef.current = true;
                combobox.clearHighlight();
                dispatchMenu({ type: "open-changed", open: false });
              }}
              className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-left text-base outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-7 sm:text-sm"
            >
              {space ? (
                <PencilIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <LayersIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              )}
              {space ? gt`Edit Space` : gt`New Space…`}
            </button>
          </div>
        ) : null}
      </ComboboxPopup>
    </Combobox>
  );
}
