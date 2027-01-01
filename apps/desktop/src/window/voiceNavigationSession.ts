// oxlint-disable-next-line effecttsgo/node-builtin-import -- Keep confirmation and overlay lifetimes tied to the Electron panel.
import * as NodeTimers from "node:timers";
import { voiceNavigation } from "@t3tools/client-runtime/voice-navigation";
import type { VoiceChoice, VoiceResult, VoiceRequest } from "../computerUse/voiceActions.ts";

export function voiceNavigationSession(
  execute: (request: VoiceRequest, signal: AbortSignal) => Promise<VoiceResult>,
  status: (text: string) => void,
  showNumbers: (overlay: NonNullable<VoiceResult["overlay"]>) => () => void,
) {
  let pending: VoiceChoice | undefined;
  let running: AbortController | undefined;
  let hide: (() => void) | undefined;
  let expiry: ReturnType<typeof NodeTimers.setTimeout> | undefined;

  // A new transcript interrupts work but may be the answer to the visible prompt.
  function interrupt() {
    running?.abort();
    running = undefined;
  }

  function dismiss() {
    interrupt();
    NodeTimers.clearTimeout(expiry);
    pending = undefined;
    hide?.();
    hide = undefined;
  }

  async function navigate(text: string) {
    const navigation = voiceNavigation(text);
    const previous = pending;
    dismiss();
    if (!navigation || navigation.kind === "dismiss" || navigation.kind === "stop")
      return status("Listening…");
    if (navigation.kind === "confirm" && previous?.kind !== "confirm")
      return status("Nothing to confirm");
    if (navigation.kind === "number" && previous?.kind !== "numbers")
      return status("Say “show numbers” first");
    const controller = new AbortController();
    running = controller;
    status(navigation.kind === "shortcut" ? navigation.name : "Checking window…");
    try {
      const result = await execute({ navigation, previous }, controller.signal);
      if (controller.signal.aborted) return;
      pending = result.choice;
      if (result.overlay) hide = showNumbers(result.overlay);
      if (pending) {
        // oxlint-disable-next-line effecttsgo/global-timers -- The panel cancels its own one-shot timer on mute, close or selection.
        expiry = NodeTimers.setTimeout(() => {
          dismiss();
          status("Choice expired · listening");
        }, 15_000);
      }
      status(result.status);
    } catch {
      if (!controller.signal.aborted) {
        dismiss();
        status("Action unconfirmed · check the window");
      }
    } finally {
      if (running === controller) running = undefined;
    }
  }
  return { navigate, interrupt, dismiss };
}
