import { ScreenScrollView as ScrollView } from "../../components/ScreenScrollView";
import { AppText as Text, AppTextInput } from "../../components/AppText";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { deriveProjectGroupLabel } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { useState } from "react";
import { Alert, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { serverEnvironment } from "../../state/server";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  resolveMobileSettingsTargets,
  planMobileScopedSettingsPatch,
} from "./settings-scoped-server";
import { SettingsSection } from "./components/SettingsSection";
import {
  AndroidSettingsEnvironmentFilter,
  SettingsEnvironmentFilterHeader,
} from "./components/SettingsEnvironmentFilterHeader";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";

export function SettingsProjectOverviewRouteScreen() {
  const insets = useSafeAreaInsets();
  const { selectedTargets, projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const group = projectGroups.find((entry) => entry.key === selectedProjectKey);
  const selectedEnvironmentIds = new Set(selectedTargets.map((entry) => entry.environmentId));
  const members =
    group?.members
      .map((entry) => entry.project)
      .filter((project) => selectedEnvironmentIds.has(project.environmentId)) ?? [];

  return (
    <>
      <SettingsEnvironmentFilterHeader />
      <SettingsScreen title="Project overview" trailing={<AndroidSettingsEnvironmentFilter />}>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="gap-6 px-5 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        >
          {members.length === 0 ? (
            <Text className="px-2 text-base text-foreground-muted">
              This project has no checkout on the selected connected environments. Change the filter
              above.
            </Text>
          ) : (
            <ProjectOverviewContent
              key={`${selectedProjectKey}:${members.map((member) => member.id).join(",")}`}
              members={members}
              environments={selectedTargets}
            />
          )}
        </ScrollView>
      </SettingsScreen>
    </>
  );
}

function ProjectOverviewContent(props: {
  readonly members: readonly EnvironmentProject[];
  readonly environments: readonly SettingsTarget[];
}) {
  const representative = props.members[0]!;
  const displayName = deriveProjectGroupLabel({ representative, members: props.members });
  const [draftName, setDraftName] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const updateProject = useAtomCommand(projectEnvironment.update, {
    label: "project name update",
    reportFailure: true,
  });
  const writeSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const [savingStorage, setSavingStorage] = useState(false);
  const storageTargets = resolveMobileSettingsTargets(props.environments, props.members);
  const manageVariables = useAtomCommand(serverEnvironment.projectVariables, {
    reportFailure: false,
  });
  const [variables, setVariables] = useState<Record<string, readonly string[]>>({});
  const updateVariables = async (member: EnvironmentProject, name?: string) => {
    const result = await manageVariables({
      environmentId: member.environmentId,
      input: { projectId: member.id, action: name ? { type: "remove", name } : { type: "list" } },
    });
    if (result._tag === "Failure") {
      Alert.alert("Could not update project variables");
      return;
    }
    setVariables((current) => ({
      ...current,
      [`${member.environmentId}:${member.id}`]: result.value.names,
    }));
  };
  const nextName = (draftName ?? displayName).trim();
  const canSave = !isSaving && nextName.length > 0 && nextName !== displayName;

  const saveName = () => {
    if (!canSave) return;
    setIsSaving(true);
    void (async () => {
      try {
        const results = await Promise.all(
          props.members.map((member) =>
            updateProject({
              environmentId: member.environmentId,
              input: { projectId: member.id, title: nextName },
            }),
          ),
        );
        if (results.every((result) => result._tag !== "Failure")) setDraftName(null);
      } finally {
        setIsSaving(false);
      }
    })();
  };

  return (
    <>
      <View className="flex-row items-center gap-4 px-2">
        <ProjectFavicon
          environmentId={representative.environmentId}
          projectTitle={representative.title}
          workspaceRoot={representative.workspaceRoot}
          faviconPath={representative.faviconPath}
          projectIcon={representative.projectIcon}
          size={48}
        />
        <View className="min-w-0 flex-1">
          <Text className="text-xl font-t3-semibold text-foreground" numberOfLines={2}>
            {displayName}
          </Text>
          <Text className="text-sm text-foreground-muted">
            {props.members.length === 1 ? "1 checkout" : `${props.members.length} checkouts`}
          </Text>
        </View>
      </View>

      <SettingsSection title="Project">
        <View className="gap-3 p-4">
          <Text className="text-sm font-t3-medium text-foreground-muted">Name</Text>
          <View className="flex-row items-center gap-3">
            <AppTextInput
              accessibilityLabel="Project name"
              className="min-h-11 min-w-0 flex-1 rounded-xl border-continuous bg-card px-3 text-base text-foreground"
              value={draftName ?? displayName}
              onChangeText={setDraftName}
              onSubmitEditing={saveName}
              returnKeyType="done"
              editable={!isSaving}
            />
            {canSave ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Save project name"
                onPress={saveName}
                className="rounded-full bg-subtle-strong px-4 py-2 active:opacity-70"
              >
                <Text className="text-sm font-t3-medium text-foreground">Save</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </SettingsSection>

      <SettingsSection title="Checkouts">
        {props.members.map((member, index) => {
          const target = storageTargets.find(
            (item) =>
              item.environment.environmentId === member.environmentId &&
              item.projectId === member.id,
          );
          const names = variables[`${member.environmentId}:${member.id}`];
          const environment = props.environments.find(
            (entry) => entry.environmentId === member.environmentId,
          );
          return (
            <View
              key={`${member.environmentId}:${member.id}`}
              className={index === 0 ? "gap-1 p-4" : "gap-1 border-t border-border-subtle p-4"}
            >
              <Text
                className={
                  Platform.OS === "android"
                    ? "text-base text-foreground"
                    : "text-lg text-foreground"
                }
              >
                {environment?.label ?? "Environment"}
              </Text>
              {environment?.displayUrl ? (
                <Text className="text-sm leading-normal text-foreground-muted">
                  {environment.displayUrl}
                </Text>
              ) : null}
              <Text className="text-sm leading-normal text-foreground-muted" selectable>
                {member.workspaceRoot}
              </Text>
              {target && (
                <SettingsSwitchRow
                  icon="folder"
                  label={"Save pasted secrets to .env.local"}
                  subtitle={"Plain text in the project root. Turn off for T3 encryption."}
                  disabled={savingStorage}
                  value={target.settings.pastedSecretStorage === "env-local"}
                  onValueChange={(enabled) => {
                    const writes = planMobileScopedSettingsPatch([target], true, {
                      pastedSecretStorage: enabled ? "env-local" : "encrypted",
                    });
                    const write = writes[0];
                    if (!write) return;
                    setSavingStorage(true);
                    void writeSettings({
                      environmentId: write.environmentId,
                      input: { patch: write.patch },
                    }).finally(() => setSavingStorage(false));
                  }}
                />
              )}
              <Pressable
                accessibilityRole="button"
                className="min-h-11 justify-center"
                onPress={() => void updateVariables(member)}
              >
                <Text className="text-base font-t3-medium text-foreground">
                  {names ? "Refresh project variables" : "Manage project variables"}
                </Text>
              </Pressable>
              {names?.length === 0 && (
                <Text className="text-sm text-foreground-muted">No variables saved.</Text>
              )}
              {names?.map((name) => (
                <View key={name} className="flex-row items-center gap-2">
                  <Text className="flex-1 text-sm text-foreground">{name}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${name}`}
                    className="min-h-11 justify-center"
                    onPress={() =>
                      Alert.alert(
                        `Remove ${name}?`,
                        "Running commands keep their environment until they exit.",
                        [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Remove",
                            style: "destructive",
                            onPress: () => void updateVariables(member, name),
                          },
                        ],
                      )
                    }
                  >
                    <Text className="text-sm text-danger-foreground">Remove</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          );
        })}
      </SettingsSection>
    </>
  );
}
