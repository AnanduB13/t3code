import {
  isSpaceNameTaken,
  MAX_SPACE_NAME_LENGTH,
  nextSpaceColor,
  normalizeSpaceName,
  setSpaceMembership,
  SPACE_COLORS,
  SPACE_ICON_IDS,
  spaceIncludesProject,
  suggestSpaceIcon,
  type Space,
  type SpaceIconId,
} from "@t3tools/client-runtime/state/spaces";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import { useRouter } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { type RefObject, useId, useState } from "react";

import { cn, normalizeSearchText } from "~/lib/utils";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { readLocalApi } from "../../localApi";
import { PROJECT_ICON_COLORS, projectIconColorClassName } from "../../projectIconColors";
import { useSpacesStore } from "../../spacesStore";
import { switchSpace } from "../../switchSpace";
import { useUiStateStore } from "../../uiStateStore";
import { DialogWindow } from "../DialogWindow";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { SPACE_ICONS, SpaceIcon } from "./SpaceIcon";

/** A shorter list fits without scrolling, so it needs no search. */
const PROJECT_SEARCH_MIN_COUNT = 9;

/** Asks first, then deletes the Space. Its projects and threads stay. */
export function useDeleteSpace() {
  const gt = useGT();
  return async (space: Space) => {
    const confirmed = await readLocalApi()?.dialogs.confirm(
      [
        gt`Delete the Space "${{ space: space.name }}"?`,
        gt`Its projects and threads are not deleted.`,
      ].join("\n"),
      { variant: "destructive" },
    );
    if (!confirmed) return;
    // The filter belongs to the Space, so all projects must not inherit it.
    if (useSpacesStore.getState().activeSpaceId === space.id) {
      useUiStateStore.getState().setSidebarProjectScopeKeys([]);
    }
    useSpacesStore.getState().deleteSpace(space.id);
  };
}

/** Creates a Space, or edits the one `spaceId` names. Mount it anew for each opening. */
export function SpaceEditor({
  spaceId,
  nameInputRef,
  onClose,
}: {
  readonly spaceId: string | null;
  readonly nameInputRef?: RefObject<HTMLInputElement | null>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const errorId = useId();
  const deleteSpace = useDeleteSpace();
  // Saving changes the list while the form fades out, which must not flash the name as taken.
  const [spaces] = useState(() => useSpacesStore.getState().spaces);
  const edited = spaces.find((space) => space.id === spaceId) ?? null;
  const [name, setName] = useState(edited?.name ?? "");
  const [chosenIcon, setChosenIcon] = useState<SpaceIconId | null>(edited?.icon ?? null);
  const [color, setColor] = useState(() => edited?.color ?? nextSpaceColor(spaces));
  const [projectKeys, setProjectKeys] = useState(edited?.projectKeys ?? []);
  const [iconsOpen, setIconsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const allGroups = useSidebarProjectGroups();
  const groups = allGroups
    .filter((group) => !group.archived)
    .toSorted((left, right) => left.displayName.localeCompare(right.displayName));
  const needle = normalizeSearchText(query);
  const visibleGroups =
    needle === ""
      ? groups
      : groups.filter((group) => normalizeSearchText(group.displayName).includes(needle));

  const icon = chosenIcon ?? suggestSpaceIcon(name);
  const normalizedName = normalizeSpaceName(name);
  const nameTaken = normalizedName !== "" && isSpaceNameTaken(spaces, name, spaceId);
  const canSave = normalizedName !== "" && !nameTaken;

  const save = () => {
    if (!canSave) return;
    const next = { name: normalizedName, icon, color, projectKeys };
    onClose();
    if (edited !== null) {
      useSpacesStore.getState().updateSpace(edited.id, next);
      return;
    }
    void switchSpace(router, useSpacesStore.getState().createSpace(next), 1);
  };

  return (
    <form
      className="flex min-h-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={gt`Change icon`}
          aria-expanded={iconsOpen}
          onClick={() => setIconsOpen((open) => !open)}
          className={cn(
            "grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg bg-current/12 outline-none hover:bg-current/20 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            projectIconColorClassName(color),
          )}
        >
          <SpaceIcon icon={icon} className="size-4.5" />
        </button>
        <div className="min-w-0 flex-1">
          <Input
            ref={nameInputRef}
            autoFocus
            value={name}
            maxLength={MAX_SPACE_NAME_LENGTH}
            placeholder={gt`Name this Space`}
            aria-label={gt`Space name`}
            aria-invalid={nameTaken || undefined}
            aria-describedby={nameTaken ? errorId : undefined}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
      </div>
      {nameTaken ? (
        <p id={errorId} role="alert" className="text-xs text-destructive-foreground">
          {gt`You already have a Space called ${{ space: normalizedName }}.`}
        </p>
      ) : null}
      {iconsOpen ? (
        <div role="group" aria-label={gt`Icon`} className="grid grid-cols-8 gap-0.5">
          {SPACE_ICON_IDS.map((id) => (
            <button
              key={id}
              type="button"
              aria-label={m(SPACE_ICONS[id].label)}
              aria-pressed={id === icon}
              onClick={() => setChosenIcon(id)}
              className={cn(
                "grid aspect-square cursor-pointer place-items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                id === icon
                  ? cn("bg-current/12", projectIconColorClassName(color))
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              <SpaceIcon icon={id} className="size-4" />
            </button>
          ))}
        </div>
      ) : null}
      <div role="group" aria-label={gt`Color`} className="flex items-center gap-1 pl-10">
        {SPACE_COLORS.map((id) => {
          const option = PROJECT_ICON_COLORS.find((candidate) => candidate.value === id)!;
          return (
            <button
              key={id}
              type="button"
              aria-label={m(option.label)}
              aria-pressed={id === color}
              onClick={() => setColor(id)}
              className={cn(
                "grid size-6 cursor-pointer place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                option.className,
              )}
            >
              <span
                className={cn(
                  "size-3.5 rounded-full bg-current",
                  id === color && "ring-2 ring-current ring-offset-2 ring-offset-popover",
                )}
              />
            </button>
          );
        })}
      </div>
      <div role="group" aria-label={gt`Projects`} className="flex min-h-0 flex-col gap-1">
        {groups.length >= PROJECT_SEARCH_MIN_COUNT ? (
          <Input
            type="search"
            size="sm"
            value={query}
            aria-label={gt`Search projects`}
            placeholder={gt`Search projects...`}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // Enter here means "search", not "save the Space".
              if (event.key === "Enter") event.preventDefault();
            }}
          />
        ) : null}
        <div className="-mx-1.5 max-h-60 overflow-y-auto">
          {visibleGroups.length === 0 ? (
            <p className="px-1.5 py-1 text-sm text-muted-foreground">
              {groups.length === 0 ? <T>No projects yet</T> : <T>No matching projects.</T>}
            </p>
          ) : null}
          {visibleGroups.map((group) => (
            <label
              key={group.projectKey}
              className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-accent"
            >
              <ProjectFavicon
                project={group}
                fallbackProjects={groupIconFallbacks(group.memberProjects, group)}
                className="size-4 shrink-0"
              />
              <span dir="auto" className="min-w-0 flex-1 truncate">
                {group.displayName}
              </span>
              <Checkbox
                checked={spaceIncludesProject({ projectKeys }, group.memberProjectRefs)}
                onCheckedChange={(checked) =>
                  setProjectKeys((keys) =>
                    setSpaceMembership(keys, group.memberProjectRefs, checked),
                  )
                }
              />
            </label>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        {edited === null ? (
          <span />
        ) : (
          <Button
            size="sm"
            variant="ghost-destructive"
            onClick={() => {
              onClose();
              void deleteSpace(edited);
            }}
          >
            <T>Delete</T>
          </Button>
        )}
        <Button type="submit" size="sm" disabled={!canSave}>
          {edited === null ? <T>Create Space</T> : <T>Save</T>}
        </Button>
      </div>
    </form>
  );
}

/** The editor as a dialog, for the command palette, which also works while the sidebar is hidden. */
export function SpaceEditorDialogHost() {
  const editor = useSpacesStore((state) => state.editor);
  const setEditor = useSpacesStore((state) => state.setEditor);
  if (editor?.surface !== "dialog") return null;
  const close = () => setEditor(null);
  return (
    <DialogWindow onWindowClosed={close}>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogPopup className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {editor.spaceId === null ? <T>New Space</T> : <T>Edit Space</T>}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <SpaceEditor spaceId={editor.spaceId} onClose={close} />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </DialogWindow>
  );
}
