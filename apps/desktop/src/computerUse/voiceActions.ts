// oxlint-disable-next-line effecttsgo/node-builtin-import -- Hash private window contents inside the isolated worker.
import * as NodeCrypto from "node:crypto";
import type { App, InputSim } from "@crowecawcaw/xa11y";
import { maxVoiceNumbers, type VoiceNavigation } from "@t3tools/client-runtime/voice-navigation";
import { canPress, readControls, type Control } from "./backgroundActions.ts";
import type { ComputerUseBounds } from "./computerUseGeometry.ts";

export type VoiceChoice =
  | { kind: "numbers"; snapshot: string; indices: number[] }
  | { kind: "confirm"; snapshot: string; index: number };

export interface VoiceRequest {
  navigation: VoiceNavigation;
  previous?: VoiceChoice | undefined;
}

export interface VoiceResult {
  status: string;
  choice?: VoiceChoice;
  overlay?: { bounds: ComputerUseBounds; points: { x: number; y: number }[] };
}

type FrontWindow = Control & { active: boolean };
type Foreground = () => Promise<Pick<App, "pid" | "name"> & { windows(): Promise<FrontWindow[]> }>;

async function frontWindow(foreground: Foreground) {
  const app = await foreground();
  const windows = (await app.windows()).filter((window) => window.active);
  const window = windows[0];
  if (!app.pid || windows.length !== 1 || !window?.bounds) return;
  const identity = JSON.stringify([app.pid, window.stableId, window.name, window.bounds]);
  return { app, window, identity, bounds: window.bounds };
}

const normalized = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
const navigationLabel =
  /^(?:back|forward|previous|next|home|search|settings|help|sidebar|history|bookmarks|downloads|inbox|library|overview|show sidebar|hide sidebar)$/;
const changed = { status: "Window changed · try again" };

// Run in the same isolated process as Computer Use. A follow-up must match a
// freshly read accessibility tree. Field values never leave the worker.
export async function runVoiceAction(
  { navigation, previous }: VoiceRequest,
  foreground: Foreground,
  input: () => Pick<InputSim, "chord">,
): Promise<VoiceResult> {
  const front = await frontWindow(foreground);
  if (!front) return { status: "Bring one window forward" };
  const { app, window, bounds, identity } = front;
  if (navigation.kind === "shortcut") {
    // In editors, Command-R may run the user's project.
    if (
      ["reload page", "address bar", "new tab", "go back", "go forward"].includes(
        navigation.name,
      ) &&
      !/^(?:Safari(?: Technology Preview)?|Google Chrome(?: Canary)?|Firefox|Arc|Brave Browser|Microsoft Edge|Vivaldi|Zen|Orion)$/i.test(
        app.name,
      )
    )
      return { status: "Bring your browser forward" };
    const [key, ...modifiers] = navigation.keys;
    await input().chord(key, modifiers);
    return { status: app.name + " · " + navigation.name };
  }
  const { controls, elements, truncated } = await readControls(window);
  if (truncated) return { status: "Too many controls · narrow the view" };
  const snapshot = NodeCrypto.createHash("sha256")
    .update(JSON.stringify(controls.map((control) => control.stableId)))
    .update(identity)
    .update(JSON.stringify(elements))
    .digest("hex");
  const candidates = controls.flatMap((node, index) => {
    const rect = node.bounds;
    if (
      !rect ||
      !node.enabled ||
      !node.visible ||
      (!node.editable && !canPress(node)) ||
      rect.width <= 0 ||
      rect.height <= 0
    )
      return [];
    const x = Math.round(rect.x + rect.width / 2 - bounds.x);
    const y = Math.round(rect.y + rect.height / 2 - bounds.y);
    if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return [];
    return [{ index, node, x, y }];
  });
  let selected: (typeof candidates)[number] | undefined;
  if (navigation.kind === "number" || navigation.kind === "confirm") {
    if (!previous || previous.snapshot !== snapshot) return changed;
    const index =
      navigation.kind === "number" && previous.kind === "numbers"
        ? previous.indices[navigation.number - 1]
        : navigation.kind === "confirm" && previous.kind === "confirm"
          ? previous.index
          : undefined;
    selected = candidates.find((candidate) => candidate.index === index);
  } else if (navigation.kind === "numbers" || navigation.kind === "click") {
    const matches =
      navigation.kind === "click"
        ? candidates.filter(({ node }) => normalized(node.name ?? "") === navigation.label)
        : candidates;
    if (matches.length === 0) return { status: "No matching control" };
    if (navigation.kind === "numbers" || matches.length > 1) {
      const shown = matches.slice(0, maxVoiceNumbers);
      return {
        status: "Say “click” and a number",
        choice: { kind: "numbers", snapshot, indices: shown.map(({ index }) => index) },
        overlay: { bounds, points: shown.map(({ x, y }) => ({ x, y })) },
      };
    }
    selected = matches[0];
  }
  if (!selected) return { status: "No matching number" };
  const { node, index } = selected;
  const label = node.name?.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim() || "unnamed control";
  const target = label.length > 30 ? label.slice(0, 29) + "…" : label;
  if (
    !node.editable &&
    navigation.kind !== "confirm" &&
    !navigationLabel.test(normalized(node.name ?? ""))
  ) {
    return {
      status: "Press “" + target + "”? Say “confirm selection”",
      choice: { kind: "confirm", snapshot, index },
    };
  }
  if ((await frontWindow(foreground))?.identity !== identity) return changed;
  if (node.editable) {
    await node.focus();
    return { status: "Focused · " + target };
  }
  await node.press();
  return { status: "Pressed · " + target };
}
