import { useAtomValue } from "@effect/atom-react";
import {
  isPoweringOff,
  powerOffActionLabel,
  type PowerOffMachine,
  powerOffNote,
  powerOffStatusText,
} from "@t3tools/client-runtime/state/powerOff";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { powerOff } from "../../state/powerOff";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

export function SettingsPowerOffRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const machines = useAtomValue(powerOff.machinesAtom);
  const unreachable = useAtomValue(powerOff.unreachableAtom);
  const [excluded, setExcluded] = useState<ReadonlySet<EnvironmentId>>(() => new Set());
  const picked = machines.filter(
    (machine) => machine.available && machine.permitted && !excluded.has(machine.environmentId),
  );
  const actionLabel = powerOffActionLabel(picked, m);
  const note = powerOffNote(machines, picked, m);
  const names = unreachable.join(", ");

  const toggle = (environmentId: EnvironmentId, include: boolean) =>
    setExcluded((current) => {
      const next = new Set(current);
      if (include) next.delete(environmentId);
      else next.add(environmentId);
      return next;
    });

  // Confirms exactly the machines named, even if another one connects meanwhile.
  function confirm(title: string, targets: ReadonlyArray<PowerOffMachine>) {
    Dialog.alert(`${title}?`, note, [
      { text: gt`Cancel`, style: "cancel" },
      {
        text: gt({ context: "verb, turn machines off" })`Power off`,
        style: "destructive",
        onPress: () =>
          powerOff.start(
            appAtomRegistry,
            targets.map((machine) => machine.environmentId),
          ),
      },
    ]);
  }

  return (
    <SettingsScreen title={gt`Power off machines`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {machines.length > 0 ? (
          <SettingsSection
            footer={isPoweringOff(machines) || actionLabel !== null ? note : undefined}
          >
            {machines.map((machine) =>
              machine.available ? (
                <SettingsSwitchRow
                  key={machine.environmentId}
                  icon="desktopcomputer"
                  label={machine.label}
                  subtitle={powerOffStatusText(machine, m)}
                  disabled={!machine.permitted}
                  value={machine.permitted && !excluded.has(machine.environmentId)}
                  onValueChange={(include) => toggle(machine.environmentId, include)}
                />
              ) : (
                <ListRowLayout
                  key={machine.environmentId}
                  icon="desktopcomputer"
                  label={machine.label}
                  description={powerOffStatusText(machine, m)}
                />
              ),
            )}
          </SettingsSection>
        ) : (
          <Text className="px-2 text-sm text-foreground-muted">
            {gt`No connected machine can be powered off from here.`}
          </Text>
        )}
        {unreachable.length > 0 ? (
          <Text className="px-2 text-sm text-foreground-muted">
            {gt`Not connected, so not included: ${{ names }}`}
          </Text>
        ) : null}
        {actionLabel !== null ? (
          <Button
            tone="danger"
            fullWidth
            icon="power"
            label={actionLabel}
            onPress={() => confirm(actionLabel, picked)}
          />
        ) : null}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
