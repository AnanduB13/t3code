import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "~/rpc/atomRegistry";

export const powerOffDialogOpenAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("power-off:dialog-open"),
);

export function setPowerOffDialogOpen(open: boolean): void {
  appAtomRegistry.set(powerOffDialogOpenAtom, open);
}
