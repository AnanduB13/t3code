// oxlint-disable-next-line effecttsgo/node-builtin-import -- Runs in a standalone Node accessibility worker.
import * as NodeTimersPromises from "node:timers/promises";
import type { App, Element } from "@crowecawcaw/xa11y";
import type {
  ComputerUseActInput,
  ComputerUseActResult,
  ComputerUseElement,
} from "@t3tools/contracts";
import { boundsMatch, type ComputerUseBounds } from "./computerUseGeometry.ts";
import { describeCompactTree, resolveTarget, targetPoint } from "./computerUseTargeting.ts";

export interface BackgroundRequest {
  readonly pid: number;
  readonly title: string;
  readonly bounds: ComputerUseBounds;
  readonly input: ComputerUseActInput;
}

export type Control = Pick<
  Element,
  | "stableId"
  | "focus"
  | "name"
  | "role"
  | "raw"
  | "bounds"
  | "value"
  | "enabled"
  | "visible"
  | "editable"
  | "actions"
  | "press"
  | "setValue"
> & {
  children(): Promise<Control[]>;
};

export const validateBackgroundInput = (input: ComputerUseActInput) => {
  if ((!input.app && !input.windowId) || (input.app && input.windowId))
    throw new Error("Specify a single open window by exact title or windowId.");
  if (input.observe === "screenshot" || input.mode === "foreground")
    throw new Error("Background actions only support text observations.");
  for (const step of input.steps) {
    if (step.action === "wait") continue;
    if (
      !["click", "wait_for", "type"].includes(step.action) ||
      !step.target ||
      (step.mouseButton && step.mouseButton !== "left") ||
      (step.clickCount ?? 1) !== 1 ||
      step.modifiers?.length ||
      step.x !== undefined ||
      step.elementIndex !== undefined
    )
      throw new Error(
        "Use a single labeled click, targeted type, wait_for or wait in background mode.",
      );
  }
};

export const canPress = (node: Control) => node.actions.some((name) => /^(AX)?press$/i.test(name));

export const readControls = async (window: Control) => {
  const viewport = window.bounds;
  let truncated = false;
  const elements: ComputerUseElement[] = [];
  const controls: Control[] = [];
  const queue: { node: Control; depth: number; parentIndex?: number }[] = [
    { node: window, depth: 0 },
  ];
  for (const { node, depth, parentIndex } of queue) {
    const role = node.role;
    const subRole = String(node.raw.ax_subrole ?? "");
    if (/password|secure/i.test(role + subRole)) continue;
    const index = controls.length;
    controls.push(node);
    elements.push({
      index,
      depth,
      parentIndex,
      role,
      subRole,
      label: node.name ?? undefined,
      value: node.value ?? undefined,
      interactive: node.editable || canPress(node),
      enabled: node.enabled && node.visible,
      ...node.bounds,
    });
    // Finder exposes every file in a folder, including rows far outside the viewport.
    const children = (await node.children()).filter((child) => {
      const rect = child.bounds;
      if (!rect || !viewport || rect.width <= 0 || rect.height <= 0) return true;
      return (
        child.visible &&
        rect.x < viewport.x + viewport.width &&
        rect.y < viewport.y + viewport.height &&
        rect.x + rect.width > viewport.x &&
        rect.y + rect.height > viewport.y
      );
    });
    if (queue.length + children.length > 1500 || (children.length && depth >= 32)) {
      truncated = true;
      continue;
    }
    for (const child of children) queue.push({ node: child, depth: depth + 1, parentIndex: index });
  }
  return { elements, controls, truncated };
};

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Work exclusively with AX handles. Never synthesize input, change focus, or use the clipboard.
export async function runBackgroundActions(
  { input, title, bounds }: BackgroundRequest,
  window: Control,
): Promise<ComputerUseActResult> {
  validateBackgroundInput(input);
  const start = performance.now();
  let completedSteps = 0;
  let pointer: NonNullable<ComputerUseActResult["background"]>["pointer"];
  let failedStep: ComputerUseActResult["failedStep"];
  let latest: Awaited<ReturnType<typeof readControls>> | undefined;
  for (const [index, step] of input.steps.entries()) {
    try {
      if (step.action === "wait") {
        await NodeTimersPromises.setTimeout(step.timeoutMs);
        latest = undefined;
      } else {
        const deadline = performance.now() + (step.timeoutMs ?? 5000);
        for (;;) {
          latest = await readControls(window);
          if (latest.truncated && step.action !== "wait_for")
            throw new Error(
              "Cannot safely select a unique control in this large window. Narrow the view first.",
            );
          const target = step.target!;
          let element: ComputerUseElement;
          try {
            element = resolveTarget(latest.elements, { target, role: step.role });
          } catch (error) {
            if (step.action !== "wait_for" || performance.now() >= deadline) throw error;
            await NodeTimersPromises.setTimeout(80);

            continue;
          }
          if (step.action === "wait_for") break;
          const control = latest.controls[element.index]!;
          if (element.label?.trim().toLowerCase() !== target.trim().toLowerCase())
            throw new Error("Use an exact accessible control label for background actions.");
          const point = targetPoint(element);

          if (step.action === "click" && canPress(control)) await control.press();
          else if (step.action === "type" && control.editable) await control.setValue(step.text!);
          else throw new Error("Control does not support this background action.");
          pointer = {
            xPercent: Math.min(100, Math.max(0, ((point.x - bounds.x) * 100) / bounds.width)),
            yPercent: Math.min(100, Math.max(0, ((point.y - bounds.y) * 100) / bounds.height)),
            target,
          };
          latest = undefined;
          break;
        }
      }
      completedSteps++;
    } catch (error) {
      failedStep = { index, action: step.action, reason: reason(error) };
      break;
    }
  }
  let text: string | undefined;
  let observationError: string | undefined;
  try {
    if (input.observe !== "none") {
      const snapshot = latest ?? (await readControls(window));
      text = describeCompactTree(snapshot.elements);
      if (snapshot.truncated)
        text += "\nSome large groups were omitted. Narrow the view before editing.";
    }
  } catch (error) {
    observationError = reason(error);
  }
  return {
    completedSteps,
    totalSteps: input.steps.length,
    elapsedMs: Math.round(performance.now() - start),
    failedStep,
    observationError,
    background: { app: title, pointer, text },
  };
}

export async function executeBackgroundRequest(api: typeof App, request: BackgroundRequest) {
  const app = await api.byPid(request.pid, { timeout: 0 });
  const matching = (await app.windows()).filter(
    (win) =>
      win.name === request.title &&
      win.bounds &&
      boundsMatch(win.bounds, request.bounds) &&
      !win.minimized,
  );
  if (matching.length !== 1)
    throw new Error("Could not uniquely identify the background window. List windows again.");
  return runBackgroundActions(request, matching[0]!);
}
