import { useAtomValue } from "@effect/atom-react";
import {
  isPoweringOff,
  powerOffActionLabel,
  type PowerOffMachine,
  powerOffNote,
  powerOffStatusText,
} from "@t3tools/client-runtime/state/powerOff";
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useRef, useState } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { powerOff } from "~/state/powerOff";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { setPowerOffDialogOpen } from "./powerOffDialogStore";

export function PowerOffDialog() {
  const gt = useGT();
  const m = useMessages();
  const machines = useAtomValue(powerOff.machinesAtom);
  const unreachable = useAtomValue(powerOff.unreachableAtom);
  const [excluded, setExcluded] = useState<ReadonlySet<EnvironmentId>>(() => new Set());
  const cancelRef = useRef<HTMLButtonElement>(null);
  const picked = machines.filter(
    (machine) => machine.available && machine.permitted && !excluded.has(machine.environmentId),
  );
  const actionLabel = powerOffActionLabel(picked, m);
  const started = machines.some((machine) => machine.stage !== null);
  const names = unreachable.join(", ");

  const toggle = (environmentId: EnvironmentId, include: boolean) =>
    setExcluded((current) => {
      const next = new Set(current);
      if (include) next.delete(environmentId);
      else next.add(environmentId);
      return next;
    });

  return (
    <AlertDialog open onOpenChange={setPowerOffDialogOpen}>
      <AlertDialogPopup className="sm:max-w-md" initialFocus={cancelRef}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {isPoweringOff(machines) ? gt`Powering off` : gt`Power off machines`}
          </AlertDialogTitle>
          <AlertDialogDescription>{powerOffNote(machines, picked, m)}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex flex-col gap-3 px-6 pb-5">
          <ul className="divide-y divide-border/60 rounded-lg border">
            {machines.map((machine) => (
              <MachineRow
                key={machine.environmentId}
                machine={machine}
                included={!excluded.has(machine.environmentId)}
                onIncludedChange={(include) => toggle(machine.environmentId, include)}
              />
            ))}
          </ul>
          {unreachable.length > 0 ? (
            <p className="text-muted-foreground text-xs wrap-anywhere">
              {gt`Not connected, so not included: ${{ names }}`}
            </p>
          ) : null}
        </div>
        <AlertDialogFooter>
          <AlertDialogClose ref={cancelRef} render={<Button variant="outline" />}>
            {started ? gt({ context: "verb, closes the dialog" })`Close` : <T>Cancel</T>}
          </AlertDialogClose>
          {actionLabel !== null || !started ? (
            <Button
              variant="destructive"
              disabled={actionLabel === null}
              onClick={() =>
                powerOff.start(
                  appAtomRegistry,
                  picked.map((machine) => machine.environmentId),
                )
              }
            >
              {actionLabel ?? gt({ context: "verb, turn machines off" })`Power off`}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function MachineRow({
  machine,
  included,
  onIncludedChange,
}: {
  readonly machine: PowerOffMachine;
  readonly included: boolean;
  readonly onIncludedChange: (included: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1" aria-live="polite">
        <div className="truncate font-medium text-sm">{machine.label}</div>
        <div className="text-muted-foreground text-xs wrap-anywhere">
          {powerOffStatusText(machine, m)}
        </div>
      </div>
      {machine.stage === "off" ? (
        <CheckIcon className="size-4 text-success-foreground" aria-hidden />
      ) : machine.available ? (
        <Switch
          aria-label={gt`Include ${{ machine: machine.label }}`}
          checked={machine.permitted && included}
          disabled={!machine.permitted}
          onCheckedChange={onIncludedChange}
        />
      ) : machine.stage === "failed" || machine.stage === "still-on" ? null : (
        <Spinner size="md" tone="muted" />
      )}
    </li>
  );
}
