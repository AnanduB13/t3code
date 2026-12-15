import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Effect from "effect/Effect";
import * as Notifications from "expo-notifications";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Alert, AppState, Linking, Platform } from "react-native";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { requestAgentNotificationPermission } from "./notificationPermissions";
import { androidNotifications } from "./androidChatNotifications";
import { directChatNotificationsEnabled } from "./directNotificationPreferences";

export function DirectNotificationSettings() {
  const gt = useGT();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences, "save direct notifications");
  const [granted, setGranted] = useState(false);
  const [busy, setBusy] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read native system permission and refresh it after returning from OS settings.
  useEffect(() => {
    if (Platform.OS !== "android" && Platform.OS !== "ios") return;
    let disposed = false;
    const refresh = () =>
      void Notifications.getPermissionsAsync()
        .then((result) => {
          if (!disposed) setGranted(result.granted);
        })
        .catch((error: unknown) => console.warn("Could not read notification permission", error));
    refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      disposed = true;
      subscription.remove();
    };
  }, []);
  if (Platform.OS !== "android" && Platform.OS !== "ios") return null;
  const change = async (enabled: boolean) => {
    setBusy(true);
    try {
      if (!enabled) {
        void save({
          directChatNotificationsEnabled: false,
          androidChatNotificationsEnabled: false,
        });
        await androidNotifications?.stop();
        return;
      }
      const result = await Effect.runPromise(requestAgentNotificationPermission);
      setGranted(result.type === "granted");
      if (result.type === "granted")
        void save({ directChatNotificationsEnabled: true, androidChatNotificationsEnabled: true });
      else if (result.type === "denied" && !result.canAskAgain)
        Alert.alert(
          gt`Allow notifications`,
          gt`Enable notifications for T3 Code in system settings.`,
          [
            { text: gt`Cancel`, style: "cancel" },
            { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
          ],
        );
    } catch (error) {
      Alert.alert(
        gt`Notifications unavailable`,
        error instanceof Error ? error.message : gt`Please try again.`,
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsSwitchRow
      icon="bell.badge"
      label={gt`Direct chat notifications`}
      subtitle={
        Platform.OS === "android" && androidNotifications
          ? gt`System alerts when a run finishes or needs attention, with quiet progress while it runs.`
          : gt`System alerts when a run finishes or needs attention while connected. Use T3 Connect for delivery when the app is suspended or closed.`
      }
      disabled={busy || !AsyncResult.isSuccess(preferences)}
      value={
        granted &&
        AsyncResult.isSuccess(preferences) &&
        directChatNotificationsEnabled(preferences.value)
      }
      onValueChange={(enabled) => void change(enabled)}
    />
  );
}

/**
 * "Only when a thread needs you" for builds without T3 Connect, where the cloud settings that
 * normally host it are hidden. Direct alerts read the same preference.
 */
export function DirectOnlyWhenNeededSetting() {
  const gt = useGT();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences, "save notification filter");
  const [busy, setBusy] = useState(false);
  if (Platform.OS !== "android" && Platform.OS !== "ios") return null;
  const change = async (value: boolean) => {
    setBusy(true);
    await save({ notificationsOnlyWhenNeeded: value });
    setBusy(false);
  };
  return (
    <SettingsSwitchRow
      icon="person.badge.clock"
      label={gt`Only when a thread needs you`}
      subtitle={gt`Approvals, questions and failures. Finished turns stay quiet.`}
      disabled={busy || !AsyncResult.isSuccess(preferences) || preferences.waiting}
      value={
        AsyncResult.isSuccess(preferences) && preferences.value.notificationsOnlyWhenNeeded === true
      }
      onValueChange={(value) => void change(value)}
    />
  );
}
