import { useAtomValue } from "@effect/atom-react";
import {
  isPoweringOff,
  powerOffActionLabel,
  powerOffNote,
  powerOffStatusText,
} from "@t3tools/client-runtime/state/powerOff";
import type { EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { powerOff } from "../../state/powerOff.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { ConfirmRow, Note, SettingsPage, ToggleRow } from "./controls.tsx";

/** apps/mobile's page for powering off the machines this device is connected to. */
export function PowerOffScreen() {
  const m = useMessages();
  const machines = useAtomValue(powerOff.machinesAtom);
  const unreachable = useAtomValue(powerOff.unreachableAtom);
  const [excluded, setExcluded] = useState<ReadonlySet<EnvironmentId>>(() => new Set());
  const picked = machines.filter(
    (machine) => machine.available && machine.permitted && !excluded.has(machine.environmentId),
  );
  const pickedIds = picked.map((machine) => machine.environmentId);
  const actionLabel = powerOffActionLabel(picked, m);
  const names = unreachable.join(", ");

  const toggle = (environmentId: EnvironmentId, include: boolean) =>
    setExcluded((current) => {
      const next = new Set(current);
      if (include) next.delete(environmentId);
      else next.add(environmentId);
      return next;
    });

  return (
    <SettingsPage>
      {machines.length > 0 ? (
        <GroupedSection
          {...(isPoweringOff(machines) || actionLabel !== null
            ? { footer: powerOffNote(machines, picked, m) }
            : {})}
        >
          {machines.map((machine) =>
            machine.available ? (
              <ToggleRow
                key={machine.environmentId}
                title={machine.label}
                description={powerOffStatusText(machine, m)}
                value={machine.permitted && !excluded.has(machine.environmentId)}
                disabled={!machine.permitted}
                onChange={(include) => toggle(machine.environmentId, include)}
              />
            ) : (
              <GroupedRow
                key={machine.environmentId}
                title={machine.label}
                subtitle={powerOffStatusText(machine, m)}
              />
            ),
          )}
        </GroupedSection>
      ) : (
        <Note>{m(msg("No connected machine can be powered off from here."))}</Note>
      )}
      {unreachable.length > 0 ? (
        <Note>{m(msg`Not connected, so not included: ${{ names }}`)}</Note>
      ) : null}
      {actionLabel !== null ? (
        <GroupedSection>
          <ConfirmRow
            // Another pick needs its own confirmation.
            key={pickedIds.join()}
            icon="power"
            destructive
            title={actionLabel}
            confirmTitle={m(msg`Tap again: ${{ action: actionLabel }}`)}
            onConfirm={() => powerOff.start(appAtomRegistry, pickedIds)}
          />
        </GroupedSection>
      ) : null}
    </SettingsPage>
  );
}
