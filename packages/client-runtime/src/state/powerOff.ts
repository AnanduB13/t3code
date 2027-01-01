// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- Wall-clock deadlines of display atoms, outside an Effect runtime.

import type { EnvironmentId, OrchestrationV2ThreadShell } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { type M, msg, type Msg, part, plural } from "gt-i18n";

import type {
  EnvironmentConnectionPhase,
  EnvironmentPresentation,
} from "../connection/presentation.ts";
import { thrownErrorMessage } from "../errors/index.ts";
import {
  type AtomCommand,
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "./runtime.ts";

/**
 * T3 Code is stopped first, so its connection drops while the machine still saves open work and
 * unmounts its disks. Only this long after the drop is the machine called off.
 */
export const POWER_OFF_SETTLE_MS = 60_000;
/** A machine still connected this long after it agreed did not power off. */
export const POWER_OFF_OVERDUE_MS = 180_000;

export type PowerOffStage = "requesting" | "saving" | "stopping" | "off" | "still-on" | "failed";

const POWER_OFF_STAGE_LABELS: Readonly<Record<PowerOffStage, string | Msg>> = {
  requesting: msg("Starting…"),
  saving: msg("Saving work…"),
  stopping: msg("Shutting down…"),
  off: msg({ context: "a machine that is powered off" })`Off`,
  "still-on": msg("Still on"),
  failed: msg("Could not power off"),
};

const UNFINISHED: ReadonlySet<PowerOffStage | null> = new Set(["requesting", "saving", "stopping"]);

export interface PowerOffMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** Null until this client asks the machine to power off, and again once it is back on. */
  readonly stage: PowerOffStage | null;
  /** Why the request failed. */
  readonly error: unknown;
  /** It can be asked now: connected, and not already powering off. */
  readonly available: boolean;
  /** This connection may power it off; false shows it without letting the user pick it. */
  readonly permitted: boolean;
  readonly runningThreads: number;
  /** Its threads carry on by themselves when it starts again. */
  readonly continuesThreads: boolean;
}

/** Some machine is still on its way down, so the others' power must stay on. */
export const isPoweringOff = (machines: ReadonlyArray<PowerOffMachine>) =>
  machines.some((machine) => UNFINISHED.has(machine.stage));

type PowerOffRequest =
  | { readonly status: "requesting" }
  | { readonly status: "failed"; readonly error: unknown }
  | { readonly status: "accepted"; readonly acceptedAt: number };

export function createPowerOffAtoms(input: {
  readonly presentationsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>;
  readonly connectionPhaseAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<EnvironmentConnectionPhase | undefined>;
  readonly environmentThreadsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<ReadonlyArray<Pick<OrchestrationV2ThreadShell, "status">>>;
  readonly powerOff: AtomCommand<
    { readonly environmentId: EnvironmentId; readonly input: Record<string, never> },
    unknown,
    unknown
  > & { readonly permissionAtom: (environmentId: EnvironmentId) => Atom.Atom<boolean> };
}) {
  const requestAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make<PowerOffRequest | null>(null).pipe(
      Atom.keepAlive,
      Atom.withLabel(`power-off:request:${environmentId}`),
    ),
  );

  // "offline" is this device's own network, which says nothing about the machine.
  const reachAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const phase = get(input.connectionPhaseAtom(environmentId));
      return phase === "connected" || phase === "offline" ? phase : "away";
    }),
  );

  // Kept alive, so a deadline runs on while the dialog is closed.
  const stageAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): PowerOffStage | "back-on" | null => {
      const request = get(requestAtom(environmentId));
      if (request === null) return null;
      if (request.status !== "accepted") return request.status;
      const reach = get(reachAtom(environmentId));
      const previous = Option.getOrNull(get.self<PowerOffStage | "back-on" | null>());
      const moveTo = (stage: PowerOffStage, delayMs: number) => {
        const timer = setTimeout(() => get.setSelf(stage), delayMs);
        get.addFinalizer(() => clearTimeout(timer));
      };
      if (previous === "back-on") return previous;
      if (reach === "connected") {
        if (previous === "off") return "back-on";
        const left = request.acceptedAt + POWER_OFF_OVERDUE_MS - Date.now();
        if (left <= 0) return "still-on";
        moveTo("still-on", left);
        return "saving";
      }
      if (previous === "off") return previous;
      if (reach === "away") moveTo("off", POWER_OFF_SETTLE_MS);
      return "stopping";
    }).pipe(Atom.keepAlive, Atom.withLabel(`power-off:stage:${environmentId}`)),
  );

  const runningThreadsAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get) =>
        get(input.environmentThreadsAtom(environmentId)).filter(
          ({ status }) => status === "preparing" || status === "starting" || status === "running",
        ).length,
    ),
  );

  /** Machines that can be powered off from here, and those this client already asked. */
  const machinesAtom = Atom.make((get) =>
    [...get(input.presentationsAtom)].flatMap(
      ([environmentId, presentation]): PowerOffMachine[] => {
        const stage = get(stageAtom(environmentId));
        const request = get(requestAtom(environmentId));
        const config = presentation.serverConfig;
        const supported =
          presentation.connection.phase === "connected" &&
          config?.environment.capabilities.powerOff === true;
        const asked = stage !== null && stage !== "back-on";
        if (!supported && !asked) return [];
        return [
          {
            environmentId,
            label: presentation.entry.target.label,
            stage: asked ? stage : null,
            error: request?.status === "failed" ? request.error : null,
            available: supported && !UNFINISHED.has(asked ? stage : null),
            permitted: get(input.powerOff.permissionAtom(environmentId)),
            runningThreads: supported ? get(runningThreadsAtom(environmentId)) : 0,
            continuesThreads: config?.settings.continueThreadsAfterServerUpdate === true,
          },
        ];
      },
    ),
  ).pipe(Atom.withLabel("power-off:machines"));

  /** Names of saved machines that are not connected, so nobody believes they were included. */
  const unreachableAtom = Atom.make((get) =>
    [...get(input.presentationsAtom)].flatMap(([environmentId, { entry, connection }]) => {
      const stage = get(stageAtom(environmentId));
      return entry.enabled &&
        connection.phase !== "connected" &&
        (stage === null || stage === "back-on")
        ? [entry.target.label]
        : [];
    }),
  ).pipe(Atom.withLabel("power-off:unreachable"));

  const offeredAtom = Atom.make((get) =>
    get(machinesAtom).some((machine) => machine.permitted || machine.stage !== null),
  ).pipe(Atom.withLabel("power-off:offered"));

  /** Asks every machine at once; each one's progress shows in `machinesAtom`. */
  const start = (
    registry: AtomRegistry.AtomRegistry,
    environmentIds: ReadonlyArray<EnvironmentId>,
  ) => {
    for (const environmentId of environmentIds) {
      const request = requestAtom(environmentId);
      registry.set(request, { status: "requesting" });
      void runAtomCommand(
        registry,
        input.powerOff,
        { environmentId, input: {} },
        { reportFailure: false },
      ).then((result) =>
        registry.set(
          request,
          result._tag === "Success"
            ? { status: "accepted", acceptedAt: Date.now() }
            : isAtomCommandInterrupted(result)
              ? null
              : { status: "failed", error: squashAtomCommandFailure(result) },
        ),
      );
    }
  };

  return {
    machinesAtom,
    unreachableAtom,
    /** Whether any machine can be powered off from here, so entry points can hide otherwise. */
    offeredAtom,
    start,
  };
}

/** The confirm button, naming exactly what it turns off. Null when nothing is picked. */
export function powerOffActionLabel(
  picked: ReadonlyArray<PowerOffMachine>,
  resolve: M,
): string | null {
  const [first] = picked;
  if (first === undefined) return null;
  return picked.length === 1
    ? resolve(msg`Power off ${{ machine: first.label }}`)
    : resolve(
        msg`${plural({ count: picked.length }, { one: part`Power off ${{ count: picked.length }} machine`, other: part`Power off ${{ count: picked.length }} machines` })}`,
      );
}

/** One machine's line: where its power-off is, or what it has running before that. */
export function powerOffStatusText(machine: PowerOffMachine, resolve: M): string {
  const { runningThreads: count, stage } = machine;
  if (stage === "failed") {
    const reason = thrownErrorMessage(machine.error, resolve);
    const label = resolve(POWER_OFF_STAGE_LABELS.failed);
    return reason ? `${label}. ${reason}` : label;
  }
  if (stage !== null) return resolve(POWER_OFF_STAGE_LABELS[stage]);
  if (!machine.permitted) return resolve(msg("This connection may not power it off"));
  return count === 0
    ? resolve(msg("No running threads"))
    : resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} running thread`,
            other: part`${{ count }} running threads`,
          },
        )}`,
      );
}

/** What the user must know before, or while, `picked` power off. */
export function powerOffNote(
  machines: ReadonlyArray<PowerOffMachine>,
  picked: ReadonlyArray<PowerOffMachine>,
  resolve: M,
): string {
  if (isPoweringOff(machines)) {
    return resolve(msg("Keep the power on until every machine here is off."));
  }
  const working = picked.filter((machine) => machine.runningThreads > 0);
  if (working.length === 0) {
    return resolve(msg("Open work is saved first. You switch the machine on again by hand."));
  }
  return working.every((machine) => machine.continuesThreads)
    ? resolve(msg("Running threads are saved and continue when the machine starts again."))
    : resolve(msg("Running threads are saved and stop. You can continue them later."));
}
