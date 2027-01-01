import { createPowerOffAtoms } from "@t3tools/client-runtime/state/powerOff";

import { environmentPresentations } from "./environments.ts";
import { serverEnvironment } from "./server.ts";
import { environmentThreadShells } from "./threads.ts";

export const powerOff = createPowerOffAtoms({
  presentationsAtom: environmentPresentations.presentationsAtom,
  connectionPhaseAtom: environmentPresentations.connectionPhaseAtom,
  environmentThreadsAtom: environmentThreadShells.environmentThreadsAtom,
  powerOff: serverEnvironment.powerOff,
});
