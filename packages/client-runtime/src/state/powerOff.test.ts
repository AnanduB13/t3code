import { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type {
  EnvironmentConnectionPhase,
  EnvironmentPresentation,
} from "../connection/presentation.ts";
import {
  createPowerOffAtoms,
  isPoweringOff,
  POWER_OFF_OVERDUE_MS,
  POWER_OFF_SETTLE_MS,
} from "./powerOff.ts";

const ID = EnvironmentId.make("machine");

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
});
afterEach(() => {
  vi.useRealTimers();
});

async function startedMachine() {
  const registry = AtomRegistry.make();
  const phaseAtom = Atom.make<EnvironmentConnectionPhase>("connected").pipe(Atom.keepAlive);
  const atoms = createPowerOffAtoms({
    presentationsAtom: Atom.make(
      (get) =>
        new Map([
          [
            ID,
            {
              entry: { enabled: true, target: { label: "Machine" } },
              connection: { phase: get(phaseAtom) },
              serverConfig: { environment: { capabilities: { powerOff: true } }, settings: {} },
            } as unknown as EnvironmentPresentation,
          ],
        ]),
    ),
    connectionPhaseAtom: () => phaseAtom,
    environmentThreadsAtom: () => Atom.make([]),
    powerOff: {
      label: "power-off",
      run: () => Effect.void,
      permissionAtom: () => Atom.make(true),
    },
  });
  registry.mount(atoms.machinesAtom);
  const stage = () => registry.get(atoms.machinesAtom)[0]?.stage;
  atoms.start(registry, [ID]);
  expect(stage()).toBe("requesting");
  await vi.advanceTimersByTimeAsync(0);
  expect(stage()).toBe("saving");
  return {
    stage,
    poweringOff: () => isPoweringOff(registry.get(atoms.machinesAtom)),
    setPhase: (phase: EnvironmentConnectionPhase) => registry.set(phaseAtom, phase),
  };
}

it("calls a machine off only a while after its connection drops", async () => {
  const machine = await startedMachine();
  machine.setPhase("reconnecting");
  expect(machine.stage()).toBe("stopping");
  await vi.advanceTimersByTimeAsync(POWER_OFF_SETTLE_MS - 1);
  expect(machine.poweringOff()).toBe(true);
  // Retries change the phase without the machine being back.
  machine.setPhase("error");
  await vi.advanceTimersByTimeAsync(1);
  expect(machine.stage()).toBe("off");
  expect(machine.poweringOff()).toBe(false);
  machine.setPhase("connected");
  expect(machine.stage()).toBe(null);
});

it("does not take this device's lost network for a machine that is off", async () => {
  const machine = await startedMachine();
  machine.setPhase("offline");
  await vi.advanceTimersByTimeAsync(POWER_OFF_SETTLE_MS * 10);
  expect(machine.stage()).toBe("stopping");
});

it("says so when a machine agreed but stayed on", async () => {
  const machine = await startedMachine();
  await vi.advanceTimersByTimeAsync(POWER_OFF_OVERDUE_MS);
  expect(machine.stage()).toBe("still-on");
});
