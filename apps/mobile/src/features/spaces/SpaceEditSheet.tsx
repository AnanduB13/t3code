import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  groupIconFallbacks,
  pickableProjectGroups,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  findSpace,
  MAX_SPACE_NAME_LENGTH,
  resolveSpaceDraft,
  setSpaceMembership,
  SPACE_COLORS,
  SPACE_ICON_IDS,
  SPACE_ICONS,
  spaceDraft,
  spaceIncludesProject,
} from "@t3tools/client-runtime/state/spaces";
import { groupIconColorLabels } from "@t3tools/client-runtime/thread-group-editor";
import { PROJECT_ICON_COLORS } from "@t3tools/shared/mobileTheme";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { FitSheet } from "../../components/ui/FitSheet";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useProjects } from "../../state/entities";
import { deleteSpace, readSpaces, saveSpace, shiftSpace, useSpaces } from "../../state/spaces";
import { buildHomeProjectScopes } from "../home/homeThreadList";
import { projectGroupingModeAtom } from "../threads/useThreadChipIcons";
import { SpaceIcon } from "./SpaceIcon";

/** Creates a Space, or edits the one `spaceId` names. */
export function SpaceEditSheet({ route }: StaticScreenProps<{ readonly spaceId?: string }>) {
  const spaceId = route.params.spaceId ?? null;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  // Saving changes the list while the sheet slides out, which must not flash the name as taken.
  const [spaces] = useState(() => readSpaces().spaces);
  const edited = findSpace(spaces, spaceId);
  const [draft, setDraft] = useState(() => spaceDraft(spaces, edited));
  const { next, nameTaken, canSave } = resolveSpaceDraft(spaces, draft, spaceId);

  const order = useSpaces().spaces;
  const position = order.findIndex((space) => space.id === spaceId);
  const projects = useProjects();
  const projectGroupingMode = useAtomValue(projectGroupingModeAtom);
  const scopes = [
    ...pickableProjectGroups(
      buildHomeProjectScopes({ projects, environmentId: null, projectGroupingMode }, m),
    ),
  ].sort((left, right) => left.title.localeCompare(right.title));

  const confirmDelete = () => {
    if (edited === null) return;
    Dialog.confirm({
      title: gt`Delete the Space "${{ space: edited.name }}"?`,
      message: gt`Its projects and threads are not deleted.`,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () => {
        deleteSpace(edited.id);
        navigation.goBack();
      },
    });
  };

  return (
    <FitSheet
      avoidsKeyboard
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      header={
        <SheetHeader
          title={edited === null ? gt`New Space` : gt`Edit Space`}
          onCancel={() => navigation.goBack()}
          confirm={{
            label: edited === null ? gt({ context: "button, creates a Space" })`Create` : gt`Save`,
            disabled: !canSave,
            onPress: () => {
              saveSpace(edited?.id ?? null, next);
              navigation.goBack();
            },
          }}
        />
      }
    >
      <View className="flex-row items-center gap-3">
        <SpaceIcon icon={next.icon} color={next.color} size={28} />
        <AppTextInput
          className="min-h-12 flex-1 rounded-xl bg-subtle px-4 text-base"
          autoFocus={edited === null}
          accessibilityLabel={gt`Space name`}
          placeholder={gt`Name this Space`}
          maxLength={MAX_SPACE_NAME_LENGTH}
          value={draft.name}
          onChangeText={(name) => setDraft({ ...draft, name })}
        />
      </View>
      {nameTaken ? (
        <AppText accessibilityLiveRegion="polite" className="text-sm text-danger-foreground">
          {gt`You already have a Space called ${{ space: next.name }}.`}
        </AppText>
      ) : null}
      <View className="flex-row flex-wrap">
        {SPACE_COLORS.map((color) => (
          <Pressable
            key={color}
            accessibilityRole="button"
            accessibilityLabel={m(groupIconColorLabels[color])}
            accessibilityState={{ selected: next.color === color }}
            className="size-[44px] items-center justify-center"
            onPress={() => setDraft({ ...draft, color })}
          >
            <View
              className="size-8 items-center justify-center rounded-full"
              style={{
                borderColor: PROJECT_ICON_COLORS[color],
                borderWidth: next.color === color ? 2 : 0,
              }}
            >
              <View
                className="size-6 rounded-full"
                style={{ backgroundColor: PROJECT_ICON_COLORS[color] }}
              />
            </View>
          </Pressable>
        ))}
      </View>
      <View className="flex-row flex-wrap">
        {SPACE_ICON_IDS.map((icon) => (
          <Pressable
            key={icon}
            accessibilityRole="button"
            accessibilityLabel={m(SPACE_ICONS[icon].label)}
            accessibilityState={{ selected: next.icon === icon }}
            className={
              next.icon === icon
                ? "size-[44px] items-center justify-center rounded-xl bg-subtle"
                : "size-[44px] items-center justify-center"
            }
            onPress={() => setDraft({ ...draft, icon })}
          >
            <SpaceIcon icon={icon} color={next.color} size={22} />
          </Pressable>
        ))}
      </View>
      <View className="gap-2">
        <AppText textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
          {gt`Projects`}
        </AppText>
        {scopes.length === 0 ? (
          <AppText className="px-2 text-sm text-foreground-muted">{gt`No projects yet`}</AppText>
        ) : null}
        <View>
          {scopes.map((scope, index) => {
            const included = spaceIncludesProject(draft, scope.projectRefs);
            return (
              <SelectionRow
                key={scope.key}
                role="checkbox"
                title={scope.title}
                selected={included}
                isFirst={index === 0}
                isLast={index === scopes.length - 1}
                leading={
                  <ProjectFavicon
                    environmentId={scope.representative.environmentId}
                    faviconPath={scope.representative.faviconPath}
                    projectIcon={scope.representative.projectIcon}
                    size={20}
                    projectTitle={scope.representative.title}
                    workspaceRoot={scope.representative.workspaceRoot}
                    fallbackProjects={groupIconFallbacks(scope.projects, scope.representative)}
                  />
                }
                onPress={() =>
                  setDraft({
                    ...draft,
                    projectKeys: setSpaceMembership(
                      draft.projectKeys,
                      scope.projectRefs,
                      !included,
                    ),
                  })
                }
              />
            );
          })}
        </View>
      </View>
      {edited === null ? null : (
        <View className="gap-2">
          {order.length > 1 ? (
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Button
                  fullWidth
                  tone="secondary"
                  label={gt`Move up`}
                  disabled={position <= 0}
                  onPress={() => shiftSpace(edited.id, -1)}
                />
              </View>
              <View className="flex-1">
                <Button
                  fullWidth
                  tone="secondary"
                  label={gt`Move down`}
                  disabled={position === order.length - 1}
                  onPress={() => shiftSpace(edited.id, 1)}
                />
              </View>
            </View>
          ) : null}
          <Button fullWidth tone="danger" label={gt`Delete Space`} onPress={confirmDelete} />
        </View>
      )}
    </FitSheet>
  );
}
