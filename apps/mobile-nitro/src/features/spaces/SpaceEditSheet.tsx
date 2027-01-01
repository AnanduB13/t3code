import { useAtomValue } from "@effect/atom-react";
import { buildHomeProjectScopes } from "@t3tools/client-runtime/state/home-project-scopes";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import {
  findSpace,
  resolveSpaceDraft,
  setSpaceMembership,
  SPACE_COLORS,
  SPACE_ICON_IDS,
  SPACE_ICONS,
  type Space,
  spaceDraft,
  spaceIncludesProject,
} from "@t3tools/client-runtime/state/spaces";
import { groupIconColorLabels } from "@t3tools/client-runtime/thread-group-editor";
import { PROJECT_ICON_COLORS } from "@t3tools/shared/mobileTheme";
import { msg } from "gt-i18n";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import { Text, TextInput, View } from "nitro-ui-renderer";
import { useMemo, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { preferencesAtom } from "../../state/preferences.ts";
import { deleteSpace, readSpaces, saveSpace, shiftSpace, useSpaces } from "../../state/spaces.ts";
import { environmentProjects } from "../../state/threads.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { ProjectFavicon } from "../../ui/ProjectFavicon.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { confirmAction } from "../../ui/uikit.ts";
import { ThreadGroupIcon } from "../home/ThreadGroupEditSheet.tsx";

/** A Space's icon in its color. */
export function SpaceIcon({
  icon,
  color,
  size,
}: Pick<Space, "icon" | "color"> & { readonly size: number }) {
  return (
    <ThreadGroupIcon icon={{ kind: "lucide", name: SPACE_ICONS[icon].lucide, color }} size={size} />
  );
}

const tile = { width: 44, height: 44, justifyContent: "center", alignItems: "center" } as const;
const grid = { flexDirection: "row", flexWrap: "wrap" } as const;

/** Creates a Space, or edits the one `spaceId` names. */
export function SpaceEditSheet() {
  const params = useRoute().params as DetailRoutes["SpaceEdit"];
  const spaceId = params?.spaceId ?? null;
  const navigation = useNavigation();
  const theme = useTheme();
  const m = useMessages();
  // Saving changes the list while the sheet slides out, which must not flash the name as taken.
  const [spaces] = useState(() => readSpaces().spaces);
  const edited = findSpace(spaces, spaceId);
  const [draft, setDraft] = useState(() => spaceDraft(spaces, edited));
  const { next, nameTaken, canSave } = resolveSpaceDraft(spaces, draft, spaceId);

  const order = useSpaces().spaces;
  const position = order.findIndex((space) => space.id === spaceId);
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const projectGroupingMode = useAtomValue(preferencesAtom, (p) => p.projectGroupingMode);
  const scopes = useMemo(
    () =>
      pickableProjectGroups(
        buildHomeProjectScopes({ projects, environmentId: null, projectGroupingMode }, m),
      ).toSorted((left, right) => left.title.localeCompare(right.title)),
    [projects, projectGroupingMode, m],
  );

  const selectOverlay = (title: string, selected: boolean, onPress: () => void) => (
    <MenuOverlay
      items={[]}
      onSelect={() => {}}
      onPress={onPress}
      accessibilityTitle={
        selected ? m(msg`${{ title }} (selected)`) : m(msg`${{ title }} (not selected)`)
      }
    />
  );
  const inputStyle = { background: theme.inputBackground, cornerRadius: 12 };
  return (
    <ScrollPage lazy gap={14} paddingHorizontal={20} paddingTop={16} paddingBottom={32}>
      <View
        layout={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12 }}
        style={inputStyle}
      >
        <SpaceIcon icon={next.icon} color={next.color} size={28} />
        <TextInput
          layout={{ flex: 1, height: 48 }}
          placeholder={m(msg("Name this Space"))}
          defaultValue={draft.name}
          onTextChanged={({ text }) => setDraft({ ...draft, name: text })}
        />
      </View>
      {nameTaken ? (
        <Text color={theme.danger} fontSize={14} numberOfLines={0}>
          {m(msg`You already have a Space called ${{ space: next.name }}.`)}
        </Text>
      ) : null}
      <View layout={grid}>
        {SPACE_COLORS.map((color) => (
          <View key={color} layout={tile}>
            <View
              layout={{
                width: 32,
                height: 32,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: next.color === color ? 2 : 0,
              }}
              style={{ borderColor: PROJECT_ICON_COLORS[color], cornerRadius: 16 }}
            >
              <View
                layout={{ width: 24, height: 24 }}
                style={{ cornerRadius: 12, background: PROJECT_ICON_COLORS[color] }}
              />
            </View>
            {selectOverlay(m(groupIconColorLabels[color]), next.color === color, () =>
              setDraft({ ...draft, color }),
            )}
          </View>
        ))}
      </View>
      <View layout={grid}>
        {SPACE_ICON_IDS.map((icon) => (
          <View key={icon} layout={tile} style={next.icon === icon ? inputStyle : {}}>
            <SpaceIcon icon={icon} color={next.color} size={22} />
            {selectOverlay(m(SPACE_ICONS[icon].label), next.icon === icon, () =>
              setDraft({ ...draft, icon }),
            )}
          </View>
        ))}
      </View>
      {scopes.length === 0 ? (
        <Text color={theme.muted} fontSize={14}>
          {m(msg("No projects yet"))}
        </Text>
      ) : (
        <GroupedSection title={m(msg("Projects"))}>
          {scopes.map((scope) => {
            const included = spaceIncludesProject(draft, scope.projectRefs);
            return (
              <View
                key={scope.key}
                layout={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  minHeight: 52,
                  paddingLeft: 16,
                  paddingRight: 16,
                }}
              >
                <ProjectFavicon
                  environmentId={scope.representative.environmentId}
                  projectTitle={scope.representative.title}
                  workspaceRoot={scope.representative.workspaceRoot}
                  faviconPath={scope.representative.faviconPath}
                  projectIcon={scope.representative.projectIcon}
                  size={20}
                />
                <Text fontSize={16} color={theme.foreground} numberOfLines={1} layout={{ flex: 1 }}>
                  {scope.title}
                </Text>
                {included ? <Icon name="checkmark" size={18} color={theme.icon} /> : null}
                {selectOverlay(scope.title, included, () =>
                  setDraft({
                    ...draft,
                    projectKeys: setSpaceMembership(
                      draft.projectKeys,
                      scope.projectRefs,
                      !included,
                    ),
                  }),
                )}
              </View>
            );
          })}
        </GroupedSection>
      )}
      <Button
        label={edited === null ? m(msg("Create Space")) : m(msg("Save"))}
        fullWidth
        tone="primary"
        disabled={!canSave}
        onPress={() => {
          saveSpace(edited?.id ?? null, next);
          navigation.goBack();
        }}
      />
      {edited === null ? null : (
        <>
          {order.length > 1 ? (
            <View layout={{ flexDirection: "row", gap: 8 }}>
              <View layout={{ flex: 1 }}>
                <Button
                  fullWidth
                  label={m(msg("Move up"))}
                  disabled={position <= 0}
                  onPress={() => shiftSpace(edited.id, -1)}
                />
              </View>
              <View layout={{ flex: 1 }}>
                <Button
                  fullWidth
                  label={m(msg("Move down"))}
                  disabled={position === order.length - 1}
                  onPress={() => shiftSpace(edited.id, 1)}
                />
              </View>
            </View>
          ) : null}
          <Button
            fullWidth
            tone="danger"
            label={m(msg("Delete Space"))}
            onPress={() => {
              void confirmAction({
                title: m(msg`Delete the Space "${{ space: edited.name }}"?`),
                message: m(msg("Its projects and threads are not deleted.")),
                actionTitle: m(msg("Delete")),
                destructive: true,
              }).then((confirmed) => {
                if (!confirmed) return;
                deleteSpace(edited.id);
                navigation.goBack();
              });
            }}
          />
        </>
      )}
      <Button label={m(msg("Cancel"))} tone="text" onPress={() => navigation.goBack()} />
    </ScrollPage>
  );
}
