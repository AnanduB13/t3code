import { createPowerOffAtoms } from "@t3tools/client-runtime/state/powerOff";

import { environmentPresentations } from "./presentation";
import { serverEnvironment } from "./server";
import { environmentThreadShells } from "./threads";

export const powerOff = createPowerOffAtoms({
  presentationsAtom: environmentPresentations.presentationsAtom,
  connectionPhaseAtom: environmentPresentations.connectionPhaseAtom,
  environmentThreadsAtom: environmentThreadShells.environmentThreadsAtom,
  powerOff: serverEnvironment.powerOff,
});
