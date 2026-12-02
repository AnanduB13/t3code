import type { Wakeups } from "@t3tools/client-runtime/connection";

export const MOBILE_BACKGROUND_RECONNECT_AFTER_MS = 10_000;

export type MobileApplicationActiveWakeup = Extract<
  Wakeups.ConnectionWakeup,
  "application-active-probe" | "application-active-reconnect" | "application-active-resume"
>;

export function mobileApplicationActiveWakeup(
  backgroundedAtMs: number | null,
  activeAtMs: number,
  platform: string,
): MobileApplicationActiveWakeup {
  if (
    backgroundedAtMs === null ||
    activeAtMs - backgroundedAtMs < MOBILE_BACKGROUND_RECONNECT_AFTER_MS
  ) {
    return "application-active-probe";
  }
  // Android can keep a healthy socket while backgrounded. Probe that lease,
  // but restart an unfinished handshake that may have stalled during suspension.
  return platform === "android" ? "application-active-resume" : "application-active-reconnect";
}
