// oxlint-disable effecttsgo/node-builtin-import -- Electron computer use drives native capture and input with Node timers and hashes.
import { markControlledWindow } from "../window/VoicePanel.ts";
import { ComputerUseActInput } from "@t3tools/contracts";
import type {
  ComputerUseActResult,
  ComputerUseActStep,
  ComputerUseActionResult,
  ComputerUseAppState,
  ComputerUseDevice,
  ComputerUseOperation,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { app, desktopCapturer, screen as electronScreen, systemPreferences } from "electron";
import Store from "electron-store";
import * as Effect from "effect/Effect";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import * as NodePerfHooks from "node:perf_hooks";
import * as NodeTimersPromises from "node:timers/promises";

import {
  boundsMatch,
  fitScreenshotSize,
  selectWindowCaptureSource,
  selectUniqueWindowByTitle,
  screenshotPointToScreen,
  type ComputerUseBounds,
  type ComputerUseCoordinateSpace,
} from "./computerUseGeometry.ts";
import {
  describeAccessibilityTree,
  flattenAccessibilityTree,
  summarizeNavigation,
  fromSnapShotTree,
} from "./computerUseAccessibility.ts";
import {
  describeCompactTree,
  findTargetCandidates,
  resolveTarget,
  targetPoint,
} from "./computerUseTargeting.ts";
import { createSerializedAbortableExecutor } from "@t3tools/shared/serializedAbortableExecutor";

import * as Schema from "effect/Schema";
import { validateBackgroundInput, type BackgroundRequest } from "./backgroundActions.ts";
import { activeWindow, macWindowOwner, type ActiveWindow } from "../snapShot/ActiveWindow.ts";
import { startSnapShotAccessibilityProcess } from "../snapShot/SnapShotAccessibilityProcess.ts";

interface ComputerUseRuntime {
  readonly platform: NodeJS.Platform;
  readonly architecture: NodeJS.Architecture;
  readonly hostname: string;
  readonly environment: NodeJS.ProcessEnv;
}

const readRuntime = (): ComputerUseRuntime => ({
  platform: Effect.runSync(HostProcess.Platform),
  architecture: Effect.runSync(HostProcess.Architecture),
  hostname: Effect.runSync(HostProcess.Hostname),
  environment: Effect.runSync(HostProcess.Environment),
});

const platformName = (runtime: ComputerUseRuntime): ComputerUseDevice["platform"] =>
  runtime.platform === "darwin" ? "macos" : runtime.platform === "win32" ? "windows" : "linux";

const sessionIsolation = (runtime: ComputerUseRuntime): ComputerUseDevice["sessionIsolation"] =>
  runtime.environment.T3CODE_COMPUTER_USE_ISOLATED_SESSION === "1" ? "isolated" : "shared";

interface ComputerUseStore {
  readonly deviceId?: string;
}

let deviceStore: Store<ComputerUseStore> | undefined;
const installationDeviceId = (): string => {
  deviceStore ??= new Store<ComputerUseStore>({
    name: "computer-use",
    cwd: app.getPath("userData"),
  });
  const existing = deviceStore.get("deviceId");
  if (existing) return existing;
  const created = `desktop-${NodeCrypto.randomUUID()}`;
  deviceStore.set("deviceId", created);
  return created;
};

const availability = (
  runtime: ComputerUseRuntime,
): { available: boolean; unavailableReason?: string } => {
  if (runtime.platform === "darwin") {
    if (!systemPreferences.isTrustedAccessibilityClient(false)) {
      return {
        available: false,
        unavailableReason: "Grant Accessibility permission to T3 Code in System Settings.",
      };
    }
    if (systemPreferences.getMediaAccessStatus("screen") !== "granted") {
      return {
        available: false,
        unavailableReason: "Grant Screen Recording permission to T3 Code in System Settings.",
      };
    }
  }
  if (runtime.platform === "linux" && !runtime.environment.DISPLAY) {
    return {
      available: false,
      unavailableReason:
        "No X11/XWayland graphical session is attached (DISPLAY is empty). Native input is not available in a Wayland-only session.",
    };
  }
  return { available: true };
};

export const describeComputerUseDevice = (runtime = readRuntime()): ComputerUseDevice => ({
  deviceId: installationDeviceId(),
  label: runtime.hostname,
  platform: platformName(runtime),
  architecture: runtime.architecture,
  kind: sessionIsolation(runtime) === "isolated" ? "remote-desktop" : "prompting-device",
  sessionIsolation: sessionIsolation(runtime),
  platformSupport: runtime.platform === "darwin" ? "verified" : "experimental",
  ...availability(runtime),
  supportedOperations: [
    "listApps",
    "getAppState",
    "move",
    "click",
    "drag",
    "pressKey",
    "scroll",
    "typeText",
    ...(runtime.platform === "darwin" ? (["openApp", "backgroundAct"] as const) : []),
    "act",
  ],
});

const loadNut = () => import("@nut-tree-fork/nut-js");
type NutModule = Awaited<ReturnType<typeof loadNut>>;
type NativeWindow = Awaited<ReturnType<NutModule["getActiveWindow"]>>;

export const probeComputerUseDevice = async (): Promise<ComputerUseDevice> => {
  const device = describeComputerUseDevice();
  if (!device.available) return device;
  const timeout = new AbortController();
  try {
    const { getWindows } = await loadNut();
    await Promise.race([
      getWindows(),
      NodeTimersPromises.setTimeout(5_000, undefined, { signal: timeout.signal }).then(() => {
        throw new Error("Native window inspection did not respond within 5 seconds.");
      }),
    ]);
    return device;
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    return {
      ...device,
      available: false,
      unavailableReason: `Native window inspection is unavailable: ${detail}`,
    };
  } finally {
    timeout.abort();
  }
};

interface WindowRecord {
  readonly windowId: string;
  readonly nativeKey: string;
  readonly window: NativeWindow;
  readonly title: string;
  readonly bounds: ComputerUseBounds;
}

interface Observation {
  readonly observationId: string;
  readonly windowId: string;
  readonly createdAt: number;
  readonly bounds: ComputerUseBounds;
  readonly coordinateSpace: ComputerUseCoordinateSpace;
  readonly elements: ComputerUseAppState["elements"];
}

const windowIds = new Map<string, string>();
const observations = new Map<string, Observation>();
const OBSERVATION_TTL_MS = 30_000;

const windowBounds = async (window: NativeWindow): Promise<ComputerUseBounds> => {
  const handle = Reflect.get(window, "windowHandle");
  const { providerRegistry } = await loadNut();
  // Window.region clips to the primary display, losing secondary-monitor coordinates.
  const region =
    typeof handle === "number"
      ? await providerRegistry.getWindow().getWindowRegion(handle)
      : await window.region;
  return { x: region.left, y: region.top, width: region.width, height: region.height };
};

const nativeWindowKey = async (window: NativeWindow, title: string): Promise<string> => {
  const candidate = Reflect.get(window, "windowHandle");
  if (
    typeof candidate === "number" ||
    typeof candidate === "bigint" ||
    typeof candidate === "string"
  ) {
    return `handle:${String(candidate)}`;
  }
  const bounds = await windowBounds(window);
  return `fallback:${title}\u0000${bounds.x}:${bounds.y}:${bounds.width}:${bounds.height}`;
};

const windowRecord = async (window: NativeWindow): Promise<WindowRecord> => {
  const [title, bounds] = await Promise.all([window.title, windowBounds(window)]);
  const nativeKey = await nativeWindowKey(window, title);
  let windowId = windowIds.get(nativeKey);
  if (!windowId) {
    windowId = `window-${NodeCrypto.randomUUID()}`;
    windowIds.set(nativeKey, windowId);
  }
  return { windowId, nativeKey, window, title, bounds };
};

const enumerateWindows = async (): Promise<WindowRecord[]> => {
  const { getWindows } = await loadNut();
  const windows = await getWindows();
  const records = await Promise.all(
    windows.slice(0, 200).map(async (window) => {
      try {
        const record = await windowRecord(window);
        if (!record.title.trim() || record.bounds.width <= 1 || record.bounds.height <= 1) {
          return null;
        }
        return record;
      } catch {
        // A window can disappear between enumeration and reading its title/bounds.
        return null;
      }
    }),
  );
  const visible = records.filter((record): record is WindowRecord => record !== null);
  const keys = new Set(visible.map((record) => record.nativeKey));
  for (const key of windowIds.keys()) {
    if (!keys.has(key)) windowIds.delete(key);
  }
  return visible;
};

interface ActiveRecord extends WindowRecord {
  readonly macWindow?: ActiveWindow;
}

// Calling macOS accessibility APIs in Electron's process can crash it when
// T3 itself is frontmost. Use the Core Graphics window ID for focus checks.
const getActiveRecord = async (): Promise<ActiveRecord> => {
  const nut = await loadNut();
  const platform = readRuntime().platform;
  if (platform !== "darwin") return windowRecord(await nut.getActiveWindow());
  const active = await activeWindow(platform);
  if (!active) {
    throw new Error("The active window is not visible. Unlock the Mac and bring a window forward.");
  }
  const record = await windowRecord(new nut.Window(nut.providerRegistry, active.id));
  return { ...record, macWindow: active };
};

const readElements = async (target: ActiveRecord, bounds: ComputerUseBounds) => {
  const active = target.macWindow;
  if (!active) return target.window.getElements(1_000).catch(() => null);
  const worker = startSnapShotAccessibilityProcess(
    NodePath.join(__dirname, "snapShot", "SnapShotAccessibilityWorker.cjs"),
  );
  const context = await worker.read({
    active: { ...active, bounds },
    sourceTitle: target.title,
    platform: "darwin",
    imageSize: { width: bounds.width, height: bounds.height },
    elementsOnly: true,
  }).result;
  const tree = context?.accessibility;
  return tree?.format === "element-tree" ? fromSnapShotTree(tree.root, bounds) : null;
};

const resolveWindow = async (input: {
  readonly windowId?: string | undefined;
  readonly app?: string | undefined;
}): Promise<WindowRecord> => {
  const windows = await enumerateWindows();
  if (input.windowId) {
    const match = windows.find((window) => window.windowId === input.windowId);
    if (match) return match;
    throw new Error(
      `Window ${JSON.stringify(input.windowId)} no longer exists. List windows again.`,
    );
  }
  if (input.app) {
    try {
      return selectUniqueWindowByTitle(windows, input.app);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`${message} Use one exact windowId from computer_list_apps.`, { cause });
    }
  }

  const activeKey = (await getActiveRecord()).nativeKey;
  const match = windows.find((window) => window.nativeKey === activeKey);
  if (match) return match;
  throw new Error("The active window is not visible. List windows and select an exact windowId.");
};

const listApps = async () => {
  const windows = await enumerateWindows();
  const active = await getActiveRecord().catch(() => null);
  return {
    apps: windows.slice(0, 100).map((window, index) => ({
      windowId: window.windowId,
      index,
      title: window.title,
      focused: window.nativeKey === active?.nativeKey,
      ...window.bounds,
    })),
  };
};

// LaunchServices resolves names the way Finder and Spotlight do; execFile keeps them out of a shell.
const openApp = (app: string, url: string | undefined, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    NodeChildProcess.execFile(
      "/usr/bin/open",
      ["-a", app, ...(url ? [url] : [])],
      { timeout: 10_000, signal },
      (error, _stdout, stderr) => {
        if (error) reject(new Error(stderr.trim() || error.message));
        else resolve();
      },
    );
  });

const activeWindowSignature = async () => {
  const active = await getActiveRecord().catch(() => null);
  if (!active) return null;
  return `${active.nativeKey}\u0000${active.title}`;
};

/** Returns once the foreground window changes after launch, instead of always sleeping. */
const openAppAndSettle = async (app: string, url: string | undefined, signal: AbortSignal) => {
  const before = await activeWindowSignature();
  await openApp(app, url, signal);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await wait(100, signal);
    const current = await activeWindowSignature();
    if (current !== null && current !== before) {
      await wait(150, signal);
      return;
    }
  }
};

const captureDisplayCrop = async (bounds: ComputerUseBounds) => {
  const display = electronScreen.getDisplayMatching(bounds);
  const displayBounds = display.bounds;
  const fullyContained =
    bounds.x >= displayBounds.x &&
    bounds.y >= displayBounds.y &&
    bounds.x + bounds.width <= displayBounds.x + displayBounds.width &&
    bounds.y + bounds.height <= displayBounds.y + displayBounds.height;
  if (!fullyContained) {
    throw new Error(
      "The target window spans multiple displays. Move it fully onto one display and observe again.",
    );
  }

  const requestedWidth = Math.max(1, Math.round(displayBounds.width * display.scaleFactor));
  const requestedHeight = Math.max(1, Math.round(displayBounds.height * display.scaleFactor));
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: requestedWidth, height: requestedHeight },
    fetchWindowIcons: false,
  });
  const source =
    sources.find((candidate) => candidate.display_id === String(display.id)) ??
    (sources.length === 1 ? sources[0] : undefined);
  if (!source || source.thumbnail.isEmpty()) {
    throw new Error("The target display could not be captured. Check Screen Recording permission.");
  }
  const displayImage = source.thumbnail;
  const displayImageSize = displayImage.getSize();
  const scaleX = displayImageSize.width / displayBounds.width;
  const scaleY = displayImageSize.height / displayBounds.height;
  const crop = {
    x: Math.max(0, Math.round((bounds.x - displayBounds.x) * scaleX)),
    y: Math.max(0, Math.round((bounds.y - displayBounds.y) * scaleY)),
    width: Math.max(1, Math.round(bounds.width * scaleX)),
    height: Math.max(1, Math.round(bounds.height * scaleY)),
  };
  crop.width = Math.min(crop.width, displayImageSize.width - crop.x);
  crop.height = Math.min(crop.height, displayImageSize.height - crop.y);
  const croppedImage = displayImage.crop(crop);
  const croppedSize = croppedImage.getSize();
  const fittedSize = fitScreenshotSize(croppedSize.width, croppedSize.height);
  const image =
    fittedSize.width === croppedSize.width && fittedSize.height === croppedSize.height
      ? croppedImage
      : croppedImage.resize({ ...fittedSize, quality: "good" });
  const size = image.getSize();
  const coordinateSpace: ComputerUseCoordinateSpace = {
    ...bounds,
    screenshotWidth: size.width,
    screenshotHeight: size.height,
  };
  return {
    screenshot: {
      mimeType: "image/png" as const,
      data: image.toPNG().toString("base64"),
      width: size.width,
      height: size.height,
    },
    coordinateSpace,
  };
};

const captureNativeWindow = async (target: WindowRecord) => {
  const display = electronScreen.getDisplayMatching(target.bounds);
  const requested = fitScreenshotSize(
    Math.max(1, Math.round(target.bounds.width * display.scaleFactor)),
    Math.max(1, Math.round(target.bounds.height * display.scaleFactor)),
  );
  const sources = await desktopCapturer.getSources({
    types: ["window"],
    thumbnailSize: requested,
    fetchWindowIcons: false,
  });
  const source = selectWindowCaptureSource(sources, target);
  if (!source || source.thumbnail.isEmpty()) return undefined;
  const sourceSize = source.thumbnail.getSize();
  const boundsRatio = target.bounds.width / target.bounds.height;
  const sourceRatio = sourceSize.width / sourceSize.height;
  if (Math.abs(boundsRatio - sourceRatio) / boundsRatio > 0.04) return undefined;
  const fittedSize = fitScreenshotSize(sourceSize.width, sourceSize.height);
  const image =
    fittedSize.width === sourceSize.width && fittedSize.height === sourceSize.height
      ? source.thumbnail
      : source.thumbnail.resize({ ...fittedSize, quality: "good" });
  const size = image.getSize();
  return {
    screenshot: {
      mimeType: "image/png" as const,
      data: image.toPNG().toString("base64"),
      width: size.width,
      height: size.height,
    },
    coordinateSpace: {
      ...target.bounds,
      screenshotWidth: size.width,
      screenshotHeight: size.height,
    } satisfies ComputerUseCoordinateSpace,
  };
};

const captureTargetWindow = async (target: WindowRecord) =>
  (await captureNativeWindow(target)) ?? captureDisplayCrop(target.bounds);

const abortError = () => new Error("Computer Use action was cancelled.");

const requireNotAborted = (signal: AbortSignal) => {
  if (signal.aborted) throw abortError();
};

const wait = async (durationMs: number, signal: AbortSignal) => {
  try {
    await NodeTimersPromises.setTimeout(durationMs, undefined, { signal });
  } catch (cause) {
    if (signal.aborted) throw abortError();
    throw cause;
  }
};

const focusWindowIfNeeded = async (
  target: WindowRecord,
  signal: AbortSignal,
  allowFocus = true,
) => {
  requireNotAborted(signal);
  const active = await getActiveRecord().catch(() => null);
  if (active?.nativeKey === target.nativeKey) return active;
  if (!allowFocus) {
    throw new Error(
      "The active window changed after the action. List windows and observe the new target.",
    );
  }
  requireNotAborted(signal);
  if (!(await target.window.focus())) throw new Error("The target window could not be focused.");
  await wait(150, signal);
  const focused = await getActiveRecord();
  if (focused.nativeKey !== target.nativeKey) {
    throw new Error("The target window did not gain focus. Observe the active window again.");
  }
  return focused;
};

const discardExpiredObservations = () => {
  const cutoff = NodePerfHooks.performance.now() - OBSERVATION_TTL_MS;
  for (const [id, observation] of observations) {
    if (observation.createdAt < cutoff) observations.delete(id);
  }
};

const getAppState = async (
  input: {
    windowId?: string;
    app?: string;
  },
  signal: AbortSignal,
  allowFocus = true,
): Promise<ComputerUseAppState> => {
  requireNotAborted(signal);
  const target = await resolveWindow(input);
  const focused = await focusWindowIfNeeded(target, signal, allowFocus);
  await wait(120, signal);
  const bounds = await windowBounds(target.window);
  const [{ screenshot, coordinateSpace }, root] = await Promise.all([
    captureTargetWindow({ ...target, bounds }),
    readElements(focused, bounds),
  ]);
  requireNotAborted(signal);
  if (!boundsMatch(bounds, await windowBounds(target.window))) {
    throw new Error("The target window moved or resized during capture. Observe it again.");
  }
  const elements = root ? flattenAccessibilityTree(root, coordinateSpace) : [];
  const observationId = `observation-${NodeCrypto.randomUUID()}`;
  observations.set(observationId, {
    observationId,
    windowId: target.windowId,
    createdAt: NodePerfHooks.performance.now(),
    bounds,
    coordinateSpace,
    elements,
  });
  discardExpiredObservations();
  const text = describeAccessibilityTree(elements);
  return {
    app: target.title,
    windowId: target.windowId,
    observationId,
    text,
    elements,
    navigation: summarizeNavigation(elements),
    coordinateSpace: {
      kind: "window-screenshot",
      screenX: bounds.x,
      screenY: bounds.y,
      logicalWidth: bounds.width,
      logicalHeight: bounds.height,
      screenshotWidth: screenshot.width,
      screenshotHeight: screenshot.height,
      scaleX: screenshot.width / bounds.width,
      scaleY: screenshot.height / bounds.height,
    },
    screenshot,
  };
};

const requireFreshObservation = async (input: Record<string, unknown>, signal: AbortSignal) => {
  requireNotAborted(signal);
  const observationId = String(input.observationId ?? "");
  const windowId = String(input.windowId ?? "");
  const observation = observations.get(observationId);
  if (
    !observation ||
    NodePerfHooks.performance.now() - observation.createdAt > OBSERVATION_TTL_MS
  ) {
    observations.delete(observationId);
    throw new Error(
      "This observation is missing, expired, or already used. Observe the window again.",
    );
  }
  if (observation.windowId !== windowId) {
    throw new Error("The observation does not belong to the requested window. Observe it again.");
  }
  const target = await resolveWindow({ windowId });
  await focusWindowIfNeeded(target, signal);
  const currentBounds = await windowBounds(target.window);
  if (!boundsMatch(observation.bounds, currentBounds)) {
    observations.delete(observationId);
    throw new Error("The target window moved or resized after observation. Observe it again.");
  }
  requireNotAborted(signal);
  // Any input invalidates every outstanding observation, including those from other sessions.
  observations.clear();
  return { target, observation };
};

const pointFromInput = (
  observation: Observation,
  input: Record<string, unknown>,
): { x: number; y: number } => {
  if (input.elementIndex !== undefined) {
    const element = observation.elements[Number(input.elementIndex)];
    if (
      !element ||
      element.x === undefined ||
      element.y === undefined ||
      element.width === undefined ||
      element.height === undefined
    ) {
      throw new Error(
        "The requested accessibility element has no clickable bounds. Observe again.",
      );
    }
    if (element.enabled === false) {
      throw new Error(
        "The requested accessibility element is disabled. Observe and choose an enabled control.",
      );
    }
    return screenshotPointToScreen(observation.coordinateSpace, {
      x: element.x + element.width / 2,
      y: element.y + element.height / 2,
    });
  }
  if (input.x === undefined || input.y === undefined) {
    throw new Error(
      "Provide either elementIndex or both x and y from the latest window screenshot.",
    );
  }
  return screenshotPointToScreen(observation.coordinateSpace, {
    x: Number(input.x),
    y: Number(input.y),
  });
};

const moveVisibleCursor = async (
  nut: NutModule,
  point: { readonly x: number; readonly y: number },
  signal: AbortSignal,
) => {
  requireNotAborted(signal);
  const start = await nut.mouse.getPosition();
  const pixelsPerSecond = 6_000;
  const durationMs = Math.min(
    120,
    (Math.hypot(point.x - start.x, point.y - start.y) / pixelsPerSecond) * 1_000,
  );
  const steps = Math.max(1, Math.ceil(durationMs / 16));
  nut.mouse.config.autoDelayMs = 35;
  // nut-js mouse.move busy-waits for every pixel. A bounded path keeps IPC/Stop responsive.
  for (let step = 1; step <= steps; step += 1) {
    requireNotAborted(signal);
    await nut.mouse.setPosition(
      new nut.Point(
        Math.round(start.x + ((point.x - start.x) * step) / steps),
        Math.round(start.y + ((point.y - start.y) * step) / steps),
      ),
    );
    if (step < steps) await wait(durationMs / steps, signal);
  }
};

const keyFromName = async (name: string) => {
  const { Key } = await loadNut();
  const aliases: Record<string, keyof typeof Key> = {
    enter: "Enter",
    return: "Return",
    escape: "Escape",
    esc: "Escape",
    space: "Space",
    tab: "Tab",
    backspace: "Backspace",
    delete: "Delete",
    arrowup: "Up",
    arrowdown: "Down",
    arrowleft: "Left",
    arrowright: "Right",
  };
  const candidate =
    aliases[name.toLocaleLowerCase()] ??
    (name.length === 1 ? (name.toUpperCase() as keyof typeof Key) : (name as keyof typeof Key));
  const key = Key[candidate];
  if (typeof key !== "number") throw new Error(`Unsupported key ${JSON.stringify(name)}.`);
  return key;
};

const nutButton = (nut: NutModule, name: unknown) =>
  name === "right" ? nut.Button.RIGHT : name === "middle" ? nut.Button.MIDDLE : nut.Button.LEFT;

const clickAt = async (
  nut: NutModule,
  point: { readonly x: number; readonly y: number },
  options: { readonly mouseButton?: unknown; readonly clickCount?: unknown },
  signal: AbortSignal,
) => {
  await moveVisibleCursor(nut, point, signal);
  const button = nutButton(nut, options.mouseButton);
  const count = Math.max(1, Math.min(3, Number(options.clickCount ?? 1)));
  requireNotAborted(signal);
  if (count === 2) {
    await nut.mouse.doubleClick(button);
    return;
  }
  for (let index = 0; index < count; index += 1) {
    requireNotAborted(signal);
    await nut.mouse.click(button);
  }
};

const pressKeys = async (
  nut: NutModule,
  runtime: ComputerUseRuntime,
  key: string,
  modifiers: readonly unknown[],
  signal: AbortSignal,
) => {
  const modifierKeys = await Promise.all(
    modifiers.map((modifier) =>
      keyFromName(
        modifier === "Meta"
          ? runtime.platform === "darwin"
            ? "LeftCmd"
            : "LeftMeta"
          : modifier === "Control"
            ? "LeftControl"
            : modifier === "Alt"
              ? "LeftAlt"
              : "LeftShift",
      ),
    ),
  );
  const keys = [...modifierKeys, await keyFromName(key)];
  requireNotAborted(signal);
  try {
    await nut.keyboard.pressKey(...keys);
  } finally {
    // nut-js expects modifiers followed by the key for both press and release.
    await nut.keyboard.releaseKey(...keys);
  }
};

const scrollAt = async (
  nut: NutModule,
  point: { readonly x: number; readonly y: number },
  deltaX: number,
  deltaY: number,
  signal: AbortSignal,
) => {
  await moveVisibleCursor(nut, point, signal);
  requireNotAborted(signal);
  if (deltaY > 0) await nut.mouse.scrollDown(Math.ceil(deltaY));
  if (deltaY < 0) await nut.mouse.scrollUp(Math.ceil(-deltaY));
  requireNotAborted(signal);
  if (deltaX > 0) await nut.mouse.scrollRight(Math.ceil(deltaX));
  if (deltaX < 0) await nut.mouse.scrollLeft(Math.ceil(-deltaX));
};

const typeCharacters = async (nut: NutModule, text: string, signal: AbortSignal) => {
  for (const character of text) {
    requireNotAborted(signal);
    // Each call yields to IPC, so Stop can interrupt long text without using the clipboard.
    await nut.keyboard.type(character);
  }
};

const prepareNut = async () => {
  const nut = await loadNut();
  nut.keyboard.config.autoDelayMs = 0;
  nut.providerRegistry.getKeyboard().setKeyboardDelay(0);
  return nut;
};

const decodeActInput = Schema.decodeUnknownSync(ComputerUseActInput);

const executeBackground = async (input: ComputerUseActInput, signal: AbortSignal) => {
  validateBackgroundInput(input);
  const target = await resolveWindow(input);
  const pid = await macWindowOwner(Number(target.nativeKey.match(/^handle:(\d+)$/)?.[1]));
  requireNotAborted(signal);
  const request: BackgroundRequest = { pid, title: target.title, bounds: target.bounds, input };
  const dismiss = markControlledWindow(target.bounds);
  return new Promise<ComputerUseActResult>((resolve, reject) => {
    const worker = NodeChildProcess.fork(
      NodePath.join(__dirname, "computerUse", "BackgroundWorker.cjs"),
      [],
      {
        execPath: process.execPath,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        execArgv: [],
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      },
    );
    let settled = false;
    const finish = (error?: Error, result?: ComputerUseActResult) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      clearTimeout(timeout);
      worker.kill();
      if (result) resolve(result);
      else
        reject(error ?? new Error("Background worker exited. Verify the window before retrying."));
    };
    const abort = () => finish(abortError());
    // oxlint-disable-next-line effecttsgo/global-timers -- Reap this child even if its native event loop hangs.
    const timeout = setTimeout(
      () => finish(new Error("Background worker timed out. Verify the window before retrying.")),
      180_000,
    );
    signal.addEventListener("abort", abort, { once: true });
    worker.once("error", finish);
    worker.once("exit", () => finish());
    worker.once("message", (message: { result?: ComputerUseActResult; error?: string }) =>
      finish(message.error ? new Error(message.error) : undefined, message.result),
    );
    worker.send(request, (error) => {
      if (error) finish(error);
    });
  }).finally(dismiss);
};

async function arrangeSelectedWindow(
  input: ComputerUseActInput,
  foreground: boolean,
  signal: AbortSignal,
): Promise<ComputerUseActResult> {
  const started = NodePerfHooks.performance.now();
  const placement = input.steps[0]?.placement;
  if (
    !placement ||
    !input.windowId ||
    (!foreground && (input.mode === "foreground" || placement.layout === "minimize"))
  )
    throw new Error("This window action requires foreground control.");
  const target = await resolveWindow(input);
  const pid = await macWindowOwner(Number(target.nativeKey.match(/^handle:(\d+)$/)?.[1]));
  const { x, y, width, height } = target.bounds;
  const helper = app.isPackaged
    ? NodePath.join(process.resourcesPath, "apple-speech", "t3-apple-speech")
    : NodePath.resolve(
        __dirname,
        "../../../native/apple-speech/build",
        readRuntime().architecture,
        "t3-apple-speech",
      );
  requireNotAborted(signal);
  const dismiss = markControlledWindow(target.bounds);
  try {
    const args = [
      "selected-window",
      ...[pid, x, y, width, height].map(String),
      placement.display,
      placement.layout,
      foreground ? "front" : "background",
    ];
    const status = await new Promise<string>((resolve, reject) =>
      NodeChildProcess.execFile(helper, args, { timeout: 5000, signal }, (error, output) => {
        if (error) reject(error);
        else resolve(output.trim());
      }),
    );
    observations.clear();
    const ok = status.startsWith("OK:");
    return {
      completedSteps: ok ? 1 : 0,
      totalSteps: 1,
      elapsedMs: Math.round(NodePerfHooks.performance.now() - started),
      ...(!ok
        ? {
            failedStep: {
              index: 0,
              action: "window" as const,
              reason: status || "Window action failed",
            },
          }
        : {}),
      ...(!foreground
        ? { background: { app: target.title, text: status.replace(/^OK:/, "") } }
        : {}),
    };
  } finally {
    dismiss();
  }
}

async function executeComputerUseNow(
  operation: ComputerUseOperation,
  rawInput: unknown,
  signal: AbortSignal,
) {
  requireNotAborted(signal);
  const runtime = readRuntime();
  const device = describeComputerUseDevice(runtime);
  if (!device.available)
    throw new Error(device.unavailableReason ?? "Computer Use is unavailable.");
  const input = (rawInput ?? {}) as Record<string, unknown> & {
    windowId?: string;
    app?: string;
  };
  if (operation === "listApps") {
    const result = await listApps();
    requireNotAborted(signal);
    return result;
  }
  if (operation === "act" || operation === "backgroundAct") {
    const act = decodeActInput(rawInput);
    if (act.steps[0]?.action === "window") {
      if (runtime.platform !== "darwin") throw new Error("Window placement requires macOS.");
      return arrangeSelectedWindow(act, operation === "act" && act.mode === "foreground", signal);
    }
    if (operation === "act") return executeAct(act, signal);
    if (runtime.platform !== "darwin") throw new Error("Native background controls require macOS.");
    return executeBackground(act, signal);
  }
  if (operation === "getAppState") return await getAppState(input, signal);
  if (operation === "openApp") {
    if (runtime.platform !== "darwin")
      throw new Error("Opening applications is supported on macOS.");
    await openAppAndSettle(
      String(input.app),
      typeof input.url === "string" ? input.url : undefined,
      signal,
    );
    return await listApps();
  }

  const { observation } = await requireFreshObservation(input, signal);
  const nut = await prepareNut();
  requireNotAborted(signal);
  switch (operation) {
    case "move": {
      const point = pointFromInput(observation, input);
      await moveVisibleCursor(nut, point, signal);
      await wait(250, signal);
      return null;
    }
    case "click":
      await clickAt(
        nut,
        pointFromInput(observation, input),
        { mouseButton: input.mouseButton, clickCount: input.clickCount },
        signal,
      );
      return null;
    case "drag": {
      const from = screenshotPointToScreen(observation.coordinateSpace, {
        x: Number(input.fromX),
        y: Number(input.fromY),
      });
      const to = screenshotPointToScreen(observation.coordinateSpace, {
        x: Number(input.toX),
        y: Number(input.toY),
      });
      await moveVisibleCursor(nut, from, signal);
      requireNotAborted(signal);
      try {
        await nut.mouse.pressButton(nut.Button.LEFT);
        requireNotAborted(signal);
        await moveVisibleCursor(nut, to, signal);
      } finally {
        await nut.mouse.releaseButton(nut.Button.LEFT);
      }
      return null;
    }
    case "pressKey":
      await pressKeys(
        nut,
        runtime,
        String(input.key),
        Array.isArray(input.modifiers) ? input.modifiers : [],
        signal,
      );
      return null;
    case "scroll": {
      const point = screenshotPointToScreen(observation.coordinateSpace, {
        x:
          input.x === undefined ? observation.coordinateSpace.screenshotWidth / 2 : Number(input.x),
        y:
          input.y === undefined
            ? observation.coordinateSpace.screenshotHeight / 2
            : Number(input.y),
      });
      await scrollAt(nut, point, Number(input.deltaX ?? 0), Number(input.deltaY ?? 0), signal);
      return null;
    }
    case "typeText":
      await typeCharacters(nut, String(input.text ?? ""), signal);
      return null;
  }
}

// The cursor lands on rounded points; more drift than this is the user's hand.
const POINTER_TAKEOVER_TOLERANCE_PX = 4;
// Lets the UI react to input before the next step reads the accessibility tree.
const ACT_SETTLE_MS = 120;
const WAIT_FOR_POLL_MS = 250;

/** Reads the foreground window's accessibility tree in window points, without capturing pixels. */
const snapshotForeground = async () => {
  const target = await getActiveRecord();
  const coordinateSpace: ComputerUseCoordinateSpace = {
    ...target.bounds,
    screenshotWidth: Math.max(1, Math.round(target.bounds.width)),
    screenshotHeight: Math.max(1, Math.round(target.bounds.height)),
  };
  const root = await readElements(target, target.bounds);
  const elements = root ? flattenAccessibilityTree(root, coordinateSpace) : [];
  return { target, coordinateSpace, elements };
};

const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/**
 * Runs a whole sequence of steps in one request so the agent does not pay a model
 * round trip per click. Steps act on whatever window is in front, like a person
 * would, and stop at the first failure or as soon as the user moves the mouse.
 */
const executeAct = async (
  input: ComputerUseActInput,
  signal: AbortSignal,
): Promise<ComputerUseActResult> => {
  const startedAt = NodePerfHooks.performance.now();
  const runtime = readRuntime();
  let observation: Observation | undefined;
  if (input.observationId) {
    ({ observation } = await requireFreshObservation(input, signal));
  } else {
    if ((input.windowId || input.app) && input.steps[0]?.action !== "open_app") {
      await focusWindowIfNeeded(await resolveWindow(input), signal);
    }
    observations.clear();
  }
  const nut = await prepareNut();
  let pointer: { x: number; y: number } | null = null;

  const hasPointerReference = (step: ComputerUseActStep) =>
    step.elementIndex !== undefined || step.x !== undefined;
  const pointFor = async (step: ComputerUseActStep, index: number) => {
    if (index === 0 && observation && hasPointerReference(step)) {
      return pointFromInput(observation, step);
    }
    const snapshot = await snapshotForeground();
    if (!step.target) {
      return screenshotPointToScreen(snapshot.coordinateSpace, {
        x: snapshot.coordinateSpace.screenshotWidth / 2,
        y: snapshot.coordinateSpace.screenshotHeight / 2,
      });
    }
    const element = resolveTarget(snapshot.elements, { target: step.target, role: step.role });
    const current = await getActiveRecord();
    if (
      current.nativeKey !== snapshot.target.nativeKey ||
      !boundsMatch(current.bounds, snapshot.target.bounds)
    ) {
      throw new Error("The target window changed while reading its controls. Observe again.");
    }
    return screenshotPointToScreen(snapshot.coordinateSpace, targetPoint(element));
  };

  const runStep = async (step: ComputerUseActStep, index: number) => {
    switch (step.action) {
      case "window":
        throw new Error("Use a standalone window action.");
      case "open_app":
        if (runtime.platform !== "darwin") {
          throw new Error("Opening applications is supported on macOS.");
        }
        await openAppAndSettle(step.app ?? "", step.url, signal);
        return null;
      case "click": {
        const point = await pointFor(step, index);
        await clickAt(nut, point, step, signal);
        await wait(ACT_SETTLE_MS, signal);
        return point;
      }
      case "type": {
        const point =
          step.target !== undefined || hasPointerReference(step)
            ? await pointFor(step, index)
            : null;
        if (point) {
          await clickAt(nut, point, {}, signal);
          await wait(ACT_SETTLE_MS, signal);
        }
        await typeCharacters(nut, step.text ?? "", signal);
        await wait(ACT_SETTLE_MS, signal);
        return point;
      }
      case "key":
        await pressKeys(nut, runtime, step.key ?? "", step.modifiers ?? [], signal);
        await wait(ACT_SETTLE_MS, signal);
        return null;
      case "scroll": {
        const point = await pointFor(step, index);
        await scrollAt(nut, point, step.deltaX ?? 0, step.deltaY ?? 0, signal);
        await wait(ACT_SETTLE_MS, signal);
        return point;
      }
      case "wait_for": {
        const target = step.target ?? "";
        const timeoutMs = step.timeoutMs ?? 5_000;
        const deadline = NodePerfHooks.performance.now() + timeoutMs;
        const attempts = Math.max(1, Math.ceil(timeoutMs / WAIT_FOR_POLL_MS));
        for (let attempt = 0; attempt < attempts; attempt += 1) {
          const { elements } = await snapshotForeground();
          if (findTargetCandidates(elements, { target, role: step.role }).length > 0) return null;
          if (NodePerfHooks.performance.now() >= deadline) break;
          await wait(WAIT_FOR_POLL_MS, signal);
        }
        throw new Error(`${JSON.stringify(target)} did not appear within ${timeoutMs} ms.`);
      }
      case "wait":
        await wait(step.timeoutMs ?? 0, signal);
        return null;
    }
  };

  let completedSteps = 0;
  let failedStep: ComputerUseActResult["failedStep"];
  let stoppedByUser = false;
  for (const [index, step] of input.steps.entries()) {
    requireNotAborted(signal);
    if (pointer) {
      const position = await nut.mouse.getPosition();
      if (
        Math.hypot(position.x - pointer.x, position.y - pointer.y) > POINTER_TAKEOVER_TOLERANCE_PX
      ) {
        stoppedByUser = true;
        failedStep = {
          index,
          action: step.action,
          reason: "You moved the mouse, so the agent stopped and left the rest to you.",
        };
        break;
      }
    }
    try {
      pointer = (await runStep(step, index)) ?? pointer;
      completedSteps += 1;
    } catch (cause) {
      if (signal.aborted) throw abortError();
      failedStep = { index, action: step.action, reason: errorMessage(cause) };
      break;
    }
  }

  const outcome = {
    completedSteps,
    totalSteps: input.steps.length,
    ...(failedStep ? { failedStep } : {}),
    ...(stoppedByUser ? { stoppedByUser: true } : {}),
  };
  const observe = stoppedByUser ? "none" : (input.observe ?? "text");
  const elapsedMs = () => Math.round(NodePerfHooks.performance.now() - startedAt);
  if (observe === "none") return { ...outcome, elapsedMs: elapsedMs() };
  try {
    if (observe === "screenshot") {
      const active = await getActiveRecord();
      const state = await getAppState({ windowId: active.windowId }, signal, false);
      return { ...outcome, elapsedMs: elapsedMs(), observation: state };
    }
    const snapshot = await snapshotForeground();
    const observationId = `observation-${NodeCrypto.randomUUID()}`;
    observations.set(observationId, {
      observationId,
      windowId: snapshot.target.windowId,
      createdAt: NodePerfHooks.performance.now(),
      bounds: snapshot.target.bounds,
      coordinateSpace: snapshot.coordinateSpace,
      elements: snapshot.elements,
    });
    discardExpiredObservations();
    return {
      ...outcome,
      elapsedMs: elapsedMs(),
      snapshot: {
        app: snapshot.target.title,
        windowId: snapshot.target.windowId,
        observationId,
        text: describeCompactTree(snapshot.elements),
      },
    };
  } catch (cause) {
    if (signal.aborted) throw abortError();
    return { ...outcome, elapsedMs: elapsedMs(), observationError: errorMessage(cause) };
  }
};

const executor = createSerializedAbortableExecutor(
  async (
    input: { readonly operation: ComputerUseOperation; readonly rawInput: unknown },
    signal,
  ) => {
    const result = await executeComputerUseNow(input.operation, input.rawInput, signal);
    if (
      input.operation === "listApps" ||
      input.operation === "getAppState" ||
      input.operation === "openApp" ||
      input.operation === "act" ||
      input.operation === "backgroundAct"
    ) {
      return result;
    }
    const action = input.rawInput as { readonly observeAfter?: boolean; readonly windowId: string };
    if (!action.observeAfter) return result;
    requireNotAborted(signal);
    try {
      const observation = await getAppState({ windowId: action.windowId }, signal, false);
      return { actionCompleted: true, observation } satisfies ComputerUseActionResult;
    } catch (cause) {
      requireNotAborted(signal);
      return {
        actionCompleted: true,
        observationError: cause instanceof Error ? cause.message : String(cause),
      } satisfies ComputerUseActionResult;
    }
  },
);

export function executeComputerUse(
  requestId: string,
  operation: ComputerUseOperation,
  rawInput: unknown,
) {
  return executor.execute(requestId, { operation, rawInput });
}

export function cancelComputerUse(requestId: string) {
  executor.cancel(requestId);
}

export function cancelAllComputerUse() {
  executor.cancelAll();
  observations.clear();
}
