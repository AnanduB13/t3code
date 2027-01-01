import { DndContext, type DragEndEvent, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToHorizontalAxis, restrictToParentElement } from "@dnd-kit/modifiers";
import { horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { spaceIncludesProject, type Space } from "@t3tools/client-runtime/state/spaces";
import type { ContextMenuSource } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { LayoutGridIcon, PlusIcon } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { useStableCallback } from "../../hooks/useStableCallback";
import { readLocalApi } from "../../localApi";
import { projectIconColorClassName } from "../../projectIconColors";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useSpacesStore } from "../../spacesStore";
import {
  aggregateProjectActivity,
  buildProjectActivityByPhysicalKey,
} from "../ProjectScopeActivity.logic";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarHeaderIconButton } from "../sidebar/SidebarThreadHeader";
import { SpaceEditor, useDeleteSpace } from "./SpaceEditor";
import { SpaceIcon } from "./SpaceIcon";

const SWIPE_DISTANCE = 50;
/** Wheel events of one gesture, momentum included, arrive closer together than this. */
const SWIPE_IDLE_MS = 140;

type SwitchDirection = -1 | 0 | 1;

/**
 * The row of Spaces above the sidebar's search, and the popover that creates and edits them.
 * Without Spaces it draws nothing until that popover opens.
 */
export function SpaceBar({
  spaces,
  activeSpaceId,
  showActive,
  threads,
  projectGroups,
  lastVisitedAtByThreadKey,
  popoverAnchor,
  onSwitch,
}: {
  readonly spaces: readonly Space[];
  readonly activeSpaceId: string | null;
  /** False in chats mode, where the list shows no Space. */
  readonly showActive: boolean;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly projectGroups: readonly SidebarProjectSnapshot[];
  readonly lastVisitedAtByThreadKey: Readonly<Record<string, string>>;
  readonly popoverAnchor: RefObject<HTMLElement | null>;
  readonly onSwitch: (spaceId: string | null, direction: SwitchDirection) => void;
}) {
  const gt = useGT();
  const editor = useSpacesStore((state) => state.editor);
  const setEditor = useSpacesStore((state) => state.setEditor);
  const editing = editor?.surface === "sidebar" ? editor : null;
  // Keeps the form in place while the closing popover fades out.
  const [shown, setShown] = useState(editing);
  if (editing !== null && editing !== shown) setShown(editing);
  const nameInputRef = useRef<HTMLInputElement>(null);

  return (
    <Popover
      open={editing !== null}
      onOpenChange={(open) => setEditor(open ? { surface: "sidebar", spaceId: null } : null)}
    >
      {spaces.length > 0 ? (
        <div className="mb-1 flex items-center gap-1">
          <SpaceStrip
            spaces={spaces}
            activeSpaceId={activeSpaceId}
            showActive={showActive}
            threads={threads}
            projectGroups={projectGroups}
            lastVisitedAtByThreadKey={lastVisitedAtByThreadKey}
            onSwitch={onSwitch}
          />
          <PopoverTrigger render={<SidebarHeaderIconButton label={gt`New Space`} />}>
            <PlusIcon />
          </PopoverTrigger>
        </div>
      ) : null}
      <PopoverPopup
        anchor={popoverAnchor}
        align="start"
        padding="compact"
        className="w-(--anchor-width) min-w-60"
        initialFocus={nameInputRef}
        aria-label={shown?.spaceId == null ? gt`New Space` : gt`Edit Space`}
      >
        {shown === null ? null : (
          <SpaceEditor
            key={shown.spaceId ?? "new"}
            spaceId={shown.spaceId}
            nameInputRef={nameInputRef}
            onClose={() => setEditor(null)}
          />
        )}
      </PopoverPopup>
    </Popover>
  );
}

function SpaceStrip({
  spaces,
  activeSpaceId,
  showActive,
  threads,
  projectGroups,
  lastVisitedAtByThreadKey,
  onSwitch,
}: Omit<Parameters<typeof SpaceBar>[0], "popoverAnchor">) {
  const gt = useGT();
  const moveSpace = useSpacesStore((state) => state.moveSpace);
  const setEditor = useSpacesStore((state) => state.setEditor);
  const slideDirection = useSpacesStore((state) => state.slide.direction);
  const deleteSpace = useDeleteSpace();
  const [dragging, setDragging] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const stripRef = useRef<HTMLDivElement | null>(null);

  const activityByKey = buildProjectActivityByPhysicalKey({ threads, lastVisitedAtByThreadKey });
  const hasUnread = (includes: (group: SidebarProjectSnapshot) => boolean) =>
    aggregateProjectActivity(
      projectGroups.filter(includes).flatMap((group) => group.memberProjectRefs),
      activityByKey,
    ).unreadCount > 0;

  const ids = [null, ...spaces.map((space) => space.id)];
  const activeIndex = ids.indexOf(activeSpaceId);
  const activeSpace = spaces.find((space) => space.id === activeSpaceId);
  const switchTo = (index: number, keyboard = false) => {
    const spaceId = ids[index];
    if (spaceId === undefined) return;
    onSwitch(spaceId, keyboard ? 0 : index > activeIndex ? 1 : -1);
  };

  const onSwipe = useStableCallback((step: 1 | -1) => switchTo(activeIndex + step));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for sideways trackpad swipes anywhere over the sidebar, which this strip does not contain
  useEffect(() => {
    const surface = stripRef.current?.closest<HTMLElement>("[data-space-swipe]");
    if (!surface) return;
    let travel = 0;
    let done = false;
    let idle: number | undefined;
    const reset = () => {
      travel = 0;
      done = false;
    };
    const onWheel = (event: WheelEvent) => {
      if (event.shiftKey || event.ctrlKey || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return;
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      const strip = stripRef.current;
      // A strip with more Spaces than fit scrolls instead.
      if (
        strip !== null &&
        strip.scrollWidth > strip.clientWidth &&
        strip.contains(event.target as Node)
      ) {
        return;
      }
      window.clearTimeout(idle);
      idle = window.setTimeout(reset, SWIPE_IDLE_MS);
      if (done) return;
      travel += event.deltaX;
      if (Math.abs(travel) < SWIPE_DISTANCE) return;
      done = true;
      onSwipe(travel > 0 ? 1 : -1);
    };
    surface.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      window.clearTimeout(idle);
      surface.removeEventListener("wheel", onWheel);
    };
  }, [onSwipe]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the open Space into view after a shortcut, the palette or a notification opened it
  useEffect(() => {
    const buttons = stripRef.current?.querySelectorAll("button");
    buttons?.[activeIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeIndex]);

  const showMenu = async (
    space: Space,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => {
    const index = spaces.indexOf(space);
    const clicked = await readLocalApi()?.contextMenu.show(
      [
        { id: "edit", label: gt`Edit Space` },
        { id: "left", label: gt`Move left`, disabled: index === 0, separatorBefore: true },
        { id: "right", label: gt`Move right`, disabled: index === spaces.length - 1 },
        { id: "delete", label: gt`Delete Space…`, destructive: true, separatorBefore: true },
      ],
      position,
      source,
    );
    if (clicked === "edit") setEditor({ surface: "sidebar", spaceId: space.id });
    else if (clicked === "left") moveSpace(space.id, index - 1);
    else if (clicked === "right") moveSpace(space.id, index + 1);
    else if (clicked === "delete") await deleteSpace(space);
  };

  return (
    <div
      ref={stripRef}
      role="group"
      aria-label={gt`Spaces`}
      className="relative flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {showActive && !dragging ? (
        <span
          aria-hidden
          className={cn(
            "absolute top-0 left-0 size-8 rounded-lg bg-current/12 motion-reduce:transition-none",
            activeSpace ? projectIconColorClassName(activeSpace.color) : "text-sidebar-foreground",
            slideDirection !== 0 && "transition-[translate,color] duration-200 ease-out",
          )}
          style={{ translate: `${activeIndex * 2}rem 0` }}
        />
      ) : null}
      <SpaceButton
        label={gt`All projects`}
        active={showActive && activeSpaceId === null}
        filled={dragging}
        colorClassName="text-sidebar-foreground"
        unread={
          activeSpaceId !== null &&
          hasUnread(
            (group) =>
              !spaces.some((space) => spaceIncludesProject(space, group.memberProjectRefs)),
          )
        }
        onClick={(keyboard) => switchTo(0, keyboard)}
      >
        <LayoutGridIcon aria-hidden className="size-4" />
      </SpaceButton>
      <DndContext
        sensors={sensors}
        modifiers={[restrictToHorizontalAxis, restrictToParentElement]}
        onDragStart={() => setDragging(true)}
        onDragCancel={() => setDragging(false)}
        onDragEnd={({ active, over }: DragEndEvent) => {
          setDragging(false);
          if (over === null || over.id === active.id) return;
          moveSpace(
            String(active.id),
            spaces.findIndex((space) => space.id === over.id),
          );
        }}
      >
        <SortableContext
          items={spaces.map((space) => space.id)}
          strategy={horizontalListSortingStrategy}
        >
          <div className="flex shrink-0 items-center">
            {spaces.map((space, index) => (
              <SortableSpace
                key={space.id}
                id={space.id}
                onContextMenu={(position, source) => void showMenu(space, position, source)}
              >
                <SpaceButton
                  label={space.name}
                  active={showActive && space.id === activeSpaceId}
                  filled={dragging}
                  colorClassName={projectIconColorClassName(space.color)}
                  unread={
                    space.id !== activeSpaceId &&
                    hasUnread((group) => spaceIncludesProject(space, group.memberProjectRefs))
                  }
                  onClick={(keyboard) => switchTo(index + 1, keyboard)}
                >
                  <SpaceIcon icon={space.icon} className="size-4" />
                </SpaceButton>
              </SortableSpace>
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </div>
  );
}

function SortableSpace({
  id,
  onContextMenu,
  children,
}: {
  readonly id: string;
  readonly onContextMenu: (position: { x: number; y: number }, source: ContextMenuSource) => void;
  readonly children: ReactNode;
}) {
  // Without dnd-kit's attributes, which would announce the button as a draggable instead of a
  // switch. The context menu reorders from the keyboard.
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      className={cn("shrink-0", isDragging && "z-10")}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
      }}
      {...listeners}
    >
      {children}
    </div>
  );
}

function SpaceButton({
  label,
  active,
  filled,
  colorClassName,
  unread,
  onClick,
  children,
}: {
  readonly label: string;
  readonly active: boolean;
  /** Draws the highlight on the button itself, while a drag moves it away from the shared one. */
  readonly filled: boolean;
  readonly colorClassName: string;
  readonly unread: boolean;
  readonly onClick: (keyboard: boolean) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <button
          type="button"
          aria-pressed={active}
          aria-label={unread ? gt`${{ space: label }}, unread` : label}
          onClick={(event) => onClick(event.detail === 0)}
          className={cn(
            "relative grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&>svg]:transition-transform [&>svg]:duration-150 active:[&>svg]:scale-90",
            active
              ? cn(colorClassName, filled && "bg-current/12")
              : "text-sidebar-muted-foreground hover:text-sidebar-foreground",
          )}
        />
      }
    >
      {children}
      {unread ? (
        <span aria-hidden className={cn("absolute top-1 right-1", colorClassName)}>
          <span className="block size-1.5 rounded-full bg-current" />
        </span>
      ) : null}
    </SharedTooltipTrigger>
  );
}

/** The faint wash of the open Space's color behind the top of the sidebar. */
export function SpaceTint({ space }: { readonly space: Space | null }) {
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-x-0 top-0 -z-10 h-56 bg-linear-to-b from-current/10 to-transparent transition-colors duration-200 motion-reduce:transition-none",
        space ? projectIconColorClassName(space.color) : "text-transparent",
      )}
    />
  );
}
