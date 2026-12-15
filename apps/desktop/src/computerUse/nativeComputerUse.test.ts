import {
  ComputerUseActResult,
  ComputerUseActionResult,
  ComputerUseAppState,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const native = vi.hoisted(() => {
  const bounds = { left: 100, top: 50, width: 800, height: 600 };
  const window = {
    windowHandle: 42,
    title: "Editor",
    region: bounds,
    focus: vi.fn(async () => true),
    getElements: vi.fn(async (): Promise<object> => ({ role: "AXWindow", children: [] })),
  };
  return {
    bounds,
    window,
    getWindows: vi.fn(async () => [window]),
    getActiveWindow: vi.fn(async () => window),
    readActiveWindow: vi.fn(),
    readTree: vi.fn(),
    getWindowRegion: vi.fn(async () => bounds),
    getSources: vi.fn(),
    execFile: vi.fn(),
    wait: vi.fn(async (_duration: number) => undefined),
    keyboard: {
      config: { autoDelayMs: 300 },
      type: vi.fn(async (_text: string) => undefined),
      pressKey: vi.fn(async (..._keys: number[]) => undefined),
      releaseKey: vi.fn(async (..._keys: number[]) => undefined),
    },
    setKeyboardDelay: vi.fn(),
    mouse: {
      config: { mouseSpeed: 0, autoDelayMs: 100 },
      move: vi.fn(async (_path: unknown) => undefined),
      getPosition: vi.fn(async () => ({ x: 0, y: 0 })),
      setPosition: vi.fn(async (_point: { x: number; y: number }) => undefined),
      click: vi.fn(async () => undefined),
      doubleClick: vi.fn(async () => undefined),
      pressButton: vi.fn(async () => undefined),
      releaseButton: vi.fn(async () => undefined),
      scrollDown: vi.fn(async () => undefined),
      scrollUp: vi.fn(async () => undefined),
      scrollLeft: vi.fn(async () => undefined),
      scrollRight: vi.fn(async () => undefined),
    },
  };
});

vi.mock("@t3tools/shared/HostProcess", async (importOriginal) => {
  const Effect = await import("effect/Effect");
  return {
    ...(await importOriginal<typeof import("@t3tools/shared/HostProcess")>()),
    Platform: Effect.succeed("darwin"),
    Architecture: Effect.succeed("arm64"),
    Hostname: Effect.succeed("Test Mac"),
    Environment: Effect.succeed({}),
  };
});
vi.mock("electron-store", () => ({
  default: class {
    get() {
      return "test-device";
    }
  },
}));
vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/t3-computer-use-test" },
  systemPreferences: {
    isTrustedAccessibilityClient: () => true,
    getMediaAccessStatus: () => "granted",
  },
  desktopCapturer: { getSources: native.getSources },
  screen: { getDisplayMatching: () => ({ scaleFactor: 1 }) },
}));
vi.mock("node:timers/promises", () => ({ setTimeout: native.wait }));
vi.mock("../snapShot/ActiveWindow.ts", () => ({ activeWindow: native.readActiveWindow }));
vi.mock("../snapShot/SnapShotAccessibilityProcess.ts", () => ({
  startSnapShotAccessibilityProcess: () => ({ read: native.readTree }),
}));
vi.mock("node:child_process", () => ({ execFile: native.execFile }));
vi.mock("@nut-tree-fork/nut-js", () => ({
  Window: function (_registry: unknown, windowHandle: number) {
    return { ...native.window, windowHandle };
  },
  getWindows: native.getWindows,
  getActiveWindow: native.getActiveWindow,
  providerRegistry: {
    getWindow: () => ({ getWindowRegion: native.getWindowRegion }),
    getKeyboard: () => ({ setKeyboardDelay: native.setKeyboardDelay }),
  },
  keyboard: native.keyboard,
  mouse: native.mouse,
  Button: { LEFT: 0, RIGHT: 1, MIDDLE: 2 },
  Key: { A: 1, LeftCmd: 2, Enter: 3 },
  Point: class {
    readonly x: number;
    readonly y: number;
    constructor(x: number, y: number) {
      this.x = x;
      this.y = y;
    }
  },
  straightTo: (point: unknown) => point,
}));

let host: typeof import("./nativeComputerUse.ts");
let request = 0;
const decodeState = Schema.decodeUnknownSync(ComputerUseAppState);
const decodeAction = Schema.decodeUnknownSync(ComputerUseActionResult);
const decodeAct = Schema.decodeUnknownSync(ComputerUseActResult);
const act = async (input: unknown) =>
  decodeAct(await host.executeComputerUse(`act-${request++}`, "act", input));
// The real cursor stays where the host last put it unless a test moves it.
let cursor = { x: 0, y: 0 };
const trackCursor = () => {
  cursor = { x: 0, y: 0 };
  native.mouse.setPosition.mockImplementation(async (point) => {
    cursor = point;
  });
  native.mouse.getPosition.mockImplementation(async () => cursor);
};
const mailWindow = {
  role: "window",
  bounds: { x: 0, y: 0, width: 800, height: 600 },
  children: [
    {
      role: "search_field",
      name: "Search",
      bounds: { x: 200, y: 30, width: 200, height: 20 },
      children: [],
    },
    { role: "button", name: "Send", bounds: { x: 50, y: 30, width: 60, height: 20 }, children: [] },
  ],
};
const activeEditor = { platform: "macos", id: 42, title: "Editor", owner: { processId: 45 } };
const observe = async () =>
  decodeState(
    await host.executeComputerUse(`observe-${request++}`, "getAppState", { app: "Editor" }),
  );
const target = (state: ComputerUseAppState) => ({
  windowId: state.windowId,
  observationId: state.observationId,
});

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  Object.assign(native.bounds, { left: 100, top: 50, width: 800, height: 600 });
  native.getWindows.mockResolvedValue([native.window]);
  native.getActiveWindow.mockResolvedValue(native.window);
  native.readActiveWindow.mockResolvedValue(activeEditor);
  native.readTree.mockReturnValue({
    result: Promise.resolve({ accessibility: { format: "element-tree", root: mailWindow } }),
  });
  native.getWindowRegion.mockImplementation(async () => native.bounds);
  native.mouse.getPosition.mockResolvedValue({ x: 0, y: 0 });
  native.window.focus.mockResolvedValue(true);
  native.window.getElements.mockResolvedValue({ role: "AXWindow", children: [] });
  native.getSources.mockResolvedValue([
    {
      id: "window:42:0",
      name: "Editor",
      thumbnail: {
        isEmpty: () => false,
        getSize: () => ({ width: 800, height: 600 }),
        toPNG: () => Buffer.from("test-png"),
      },
    },
  ]);
  host = await import("./nativeComputerUse.ts");
});

describe("native Computer Use adapter", () => {
  it("lists the frontmost Mac window without reading accessibility in Electron", async () => {
    native.getActiveWindow.mockResolvedValue({ ...native.window, windowHandle: 7 });
    await expect(host.executeComputerUse("list", "listApps", {})).resolves.toMatchObject({
      apps: [{ title: "Editor", focused: true }],
    });
    expect(native.readTree).not.toHaveBeenCalled();
    expect(native.getActiveWindow).not.toHaveBeenCalled();
  });

  it("keeps the screenshot usable when the isolated accessibility worker exits", async () => {
    native.readTree.mockReturnValueOnce({ result: Promise.resolve(undefined) });
    await expect(observe()).resolves.toMatchObject({
      app: "Editor",
      elements: [],
      screenshot: { width: 800 },
    });
    expect(native.window.getElements).not.toHaveBeenCalled();
    const state = await observe();
    expect(state.elements[1]).toMatchObject({ label: "Search", x: 200, y: 30 });
    expect(native.readTree).toHaveBeenCalledWith(
      expect.objectContaining({
        active: expect.objectContaining({ owner: activeEditor.owner }),
        elementsOnly: true,
      }),
    );
  });

  it("does not click a stale control if focus changes during an accessibility read", async () => {
    native.readActiveWindow
      .mockResolvedValueOnce(activeEditor)
      .mockResolvedValue({ ...activeEditor, id: 99 });
    const result = await act({ steps: [{ action: "click", target: "Send" }], observe: "none" });
    expect(result.failedStep?.reason).toContain("window changed");
    expect(native.mouse.click).not.toHaveBeenCalled();
  });

  it("opens an application by name without an observation and lists its windows", async () => {
    native.execFile.mockImplementation(
      (_file: string, _args: string[], _options: unknown, callback: (error: null) => void) =>
        callback(null),
    );
    const result = await host.executeComputerUse("open-1", "openApp", {
      app: "Zen",
      url: "https://example.com",
    });
    expect(native.execFile.mock.calls[0]?.slice(0, 2)).toEqual([
      "/usr/bin/open",
      ["-a", "Zen", "https://example.com"],
    ]);
    expect(result).toMatchObject({ apps: [{ title: "Editor" }] });
    expect(native.window.focus).not.toHaveBeenCalled();
  });

  it("captures once and leaves the already focused window alone", async () => {
    const state = await observe();
    expect(state.app).toBe("Editor");
    expect(native.getSources).toHaveBeenCalledTimes(1);
    expect(native.window.focus).not.toHaveBeenCalled();
    expect(native.wait.mock.calls.map(([duration]) => duration)).toEqual([120]);
  });

  it("preserves native bounds on a monitor to the left of the primary display", async () => {
    native.bounds.left = -900;
    const state = await observe();
    expect(state.coordinateSpace.screenX).toBe(-900);
    await host.executeComputerUse("click", "click", { ...target(state), x: 400, y: 300 });
    expect(native.mouse.setPosition).toHaveBeenLastCalledWith({ x: -500, y: 350 });
    expect(native.mouse.setPosition.mock.calls.length).toBeLessThanOrEqual(8);
    expect(native.mouse.move).not.toHaveBeenCalled();
  });

  it("rejects geometry changed by focusing before dispatching input", async () => {
    const state = await observe();
    native.readActiveWindow.mockResolvedValueOnce({ ...activeEditor, id: 7 });
    native.window.focus.mockImplementationOnce(async () => {
      native.bounds.left += 100;
      return true;
    });
    await expect(
      host.executeComputerUse("click", "click", { ...target(state), x: 10, y: 10 }),
    ).rejects.toThrow("moved or resized");
    expect(native.mouse.click).not.toHaveBeenCalled();
  });

  it("returns a new usable observation with an action in one request", async () => {
    const state = await observe();
    const result = decodeAction(
      await host.executeComputerUse("click", "click", {
        ...target(state),
        x: 20,
        y: 20,
        observeAfter: true,
      }),
    );
    expect(result?.actionCompleted).toBe(true);
    expect(result?.observation?.observationId).not.toBe(state.observationId);
    expect(native.mouse.click).toHaveBeenCalledTimes(1);
    expect(native.getSources).toHaveBeenCalledTimes(2);
    await host.executeComputerUse("type", "typeText", {
      ...target(result!.observation!),
      text: "ok",
    });
    expect(native.keyboard.type.mock.calls.map(([text]) => text).join("")).toBe("ok");
  });

  it("reports completed input separately when its follow-up capture fails", async () => {
    const state = await observe();
    native.getSources.mockRejectedValueOnce(new Error("Capture unavailable"));
    await expect(
      host.executeComputerUse("click", "click", {
        ...target(state),
        x: 20,
        y: 20,
        observeAfter: true,
      }),
    ).resolves.toEqual({ actionCompleted: true, observationError: "Capture unavailable" });
    expect(native.mouse.click).toHaveBeenCalledTimes(1);
  });

  it("does not refocus the old window when an action opens a new dialog", async () => {
    const state = await observe();
    native.mouse.click.mockImplementationOnce(async () => {
      native.readActiveWindow.mockResolvedValue({
        ...activeEditor,
        id: 99,
        title: "Dialog",
      });
    });
    await expect(
      host.executeComputerUse("click", "click", {
        ...target(state),
        x: 20,
        y: 20,
        observeAfter: true,
      }),
    ).resolves.toMatchObject({
      actionCompleted: true,
      observationError: expect.stringContaining("active window changed"),
    });
    expect(native.window.focus).not.toHaveBeenCalled();
  });

  it("invalidates other outstanding observations after input", async () => {
    const first = await observe();
    const second = await observe();
    await host.executeComputerUse("click", "click", { ...target(second), x: 20, y: 20 });
    await expect(
      host.executeComputerUse("stale", "click", { ...target(first), x: 20, y: 20 }),
    ).rejects.toThrow("already used");
    expect(native.mouse.click).toHaveBeenCalledTimes(1);
  });

  it("types Unicode without the default per-character delays and stops between characters", async () => {
    const state = await observe();
    native.keyboard.type.mockImplementationOnce(async () => {
      host.cancelComputerUse("type");
      return undefined;
    });
    await expect(
      host.executeComputerUse("type", "typeText", { ...target(state), text: "👋abc" }),
    ).rejects.toThrow("cancelled");
    expect(native.keyboard.type.mock.calls).toEqual([["👋"]]);
    expect(native.keyboard.config.autoDelayMs).toBe(0);
    expect(native.setKeyboardDelay).toHaveBeenCalledWith(0);
  });

  it("releases shortcut modifiers in the native library's expected order even on failure", async () => {
    const state = await observe();
    native.keyboard.pressKey.mockRejectedValueOnce(new Error("input failed"));
    await expect(
      host.executeComputerUse("key", "pressKey", {
        ...target(state),
        key: "a",
        modifiers: ["Meta"],
      }),
    ).rejects.toThrow("input failed");
    expect(native.keyboard.pressKey).toHaveBeenCalledWith(2, 1);
    expect(native.keyboard.releaseKey).toHaveBeenCalledWith(2, 1);
  });

  it("releases the mouse button when dragging fails", async () => {
    const state = await observe();
    native.mouse.setPosition.mockImplementation(async () => {
      if (native.mouse.pressButton.mock.calls.length > 0) throw new Error("drag failed");
      return undefined;
    });
    await expect(
      host.executeComputerUse("drag", "drag", {
        ...target(state),
        fromX: 10,
        fromY: 10,
        toX: 100,
        toY: 100,
      }),
    ).rejects.toThrow("drag failed");
    expect(native.mouse.releaseButton).toHaveBeenCalledWith(0);
  });

  it("positions unqualified scrolling inside the observed window", async () => {
    const state = await observe();
    await host.executeComputerUse("scroll", "scroll", { ...target(state), deltaY: 3 });
    expect(native.mouse.setPosition).toHaveBeenLastCalledWith({ x: 500, y: 350 });
    expect(native.mouse.scrollDown).toHaveBeenCalledWith(3);
  });

  it("does not double-click after cancellation during cursor movement", async () => {
    const state = await observe();
    native.mouse.setPosition.mockImplementationOnce(async () => {
      host.cancelComputerUse("click");
      return undefined;
    });
    await expect(
      host.executeComputerUse("click", "click", {
        ...target(state),
        x: 10,
        y: 10,
        clickCount: 2,
      }),
    ).rejects.toThrow("cancelled");
    expect(native.mouse.doubleClick).not.toHaveBeenCalled();
  });

  it("runs a whole task in one request and answers with a text snapshot", async () => {
    trackCursor();
    native.execFile.mockImplementation(
      (_file: string, _args: string[], _options: unknown, callback: (error: null) => void) =>
        callback(null),
    );
    const result = await act({
      steps: [
        { action: "open_app", app: "Mail" },
        { action: "type", target: "Search", text: "hi" },
        { action: "key", key: "Enter" },
        { action: "click", target: "send" },
      ],
    });
    expect(result).toMatchObject({ completedSteps: 4, totalSteps: 4, snapshot: { app: "Editor" } });
    expect(result.failedStep).toBeUndefined();
    expect(result.snapshot?.text).toContain('button "Send"');
    expect(native.execFile.mock.calls[0]?.slice(0, 2)).toEqual(["/usr/bin/open", ["-a", "Mail"]]);
    expect(native.keyboard.type.mock.calls.map(([text]) => text).join("")).toBe("hi");
    expect(native.keyboard.pressKey).toHaveBeenCalledWith(3);
    expect(native.mouse.click).toHaveBeenCalledTimes(2);
    expect(native.mouse.setPosition).toHaveBeenLastCalledWith({ x: 180, y: 90 });
    expect(native.getSources).not.toHaveBeenCalled();

    await host.executeComputerUse("click-from-snapshot", "click", {
      windowId: result.snapshot!.windowId,
      observationId: result.snapshot!.observationId,
      elementIndex: 1,
    });
    expect(native.mouse.setPosition).toHaveBeenLastCalledWith({ x: 400, y: 90 });
  });

  it("stops the moment the user moves the mouse", async () => {
    trackCursor();
    native.mouse.click.mockImplementationOnce(async () => {
      cursor = { x: 640, y: 420 };
    });
    const result = await act({
      steps: [
        { action: "click", target: "Send" },
        { action: "type", text: "never typed" },
      ],
    });
    expect(result).toMatchObject({
      completedSteps: 1,
      stoppedByUser: true,
      failedStep: { index: 1, action: "type" },
    });
    expect(result.snapshot).toBeUndefined();
    expect(native.keyboard.type).not.toHaveBeenCalled();
  });

  it("reports the failed step with the current screen so completed steps are not repeated", async () => {
    trackCursor();
    const result = await act({
      steps: [
        { action: "key", key: "Enter" },
        { action: "click", target: "Delete everything" },
        { action: "key", key: "Enter" },
      ],
    });
    expect(result).toMatchObject({
      completedSteps: 1,
      failedStep: { index: 1, action: "click", reason: expect.stringContaining("No visible") },
      snapshot: { app: "Editor" },
    });
    expect(native.keyboard.pressKey).toHaveBeenCalledTimes(1);
    expect(native.mouse.click).not.toHaveBeenCalled();
  });
});
