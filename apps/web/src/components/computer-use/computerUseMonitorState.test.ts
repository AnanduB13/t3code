import { describe, expect, it } from "@effect/vitest";
import type { ComputerUseAppState } from "@t3tools/contracts";

import {
  isComputerUseAppState,
  permittedDevice,
  pointerForAction,
} from "./computerUseMonitorState";

const observation: ComputerUseAppState = {
  app: "Settings",
  windowId: "window-1",
  observationId: "observation-1",
  text: "",
  elements: [
    {
      index: 0,
      depth: 0,
      label: "Appearance",
      interactive: true,
      x: 100,
      y: 40,
      width: 80,
      height: 20,
    },
  ],
  navigation: { focusedElementIndex: null, interactiveElementIndices: [0] },
  coordinateSpace: {
    kind: "window-screenshot",
    screenX: 0,
    screenY: 0,
    logicalWidth: 400,
    logicalHeight: 300,
    screenshotWidth: 800,
    screenshotHeight: 600,
    scaleX: 2,
    scaleY: 2,
  },
  screenshot: { mimeType: "image/png", data: "cG5n", width: 800, height: 600 },
};

describe("Computer Use monitor telemetry", () => {
  it("limits shared Macs by default and restores full operations only during opt-in", () => {
    const device = {
      deviceId: "desktop",
      label: "Mac",
      platform: "macos",
      architecture: "arm64",
      kind: "prompting-device",
      sessionIsolation: "shared",
      available: true,
      supportedOperations: ["listApps", "backgroundAct", "act", "click", "getAppState", "openApp"],
    } as const;
    expect(permittedDevice(device, false).supportedOperations).toEqual([
      "listApps",
      "backgroundAct",
    ]);
    expect(permittedDevice(device, true)).toBe(device);
    expect(permittedDevice(device, false).supportedOperations).not.toContain("click");
    expect(
      permittedDevice({ ...device, sessionIsolation: "isolated" }, false).supportedOperations,
    ).toEqual(device.supportedOperations);
  });
  it("recognizes native application observations", () => {
    expect(isComputerUseAppState(observation)).toBe(true);
    expect(isComputerUseAppState({ screenshot: {} })).toBe(false);
  });

  it("places the virtual pointer at a semantic element center", () => {
    const pointer = pointerForAction(
      observation,
      "click",
      { observationId: "observation-1", elementIndex: 0 },
      4,
    );
    expect(pointer).toMatchObject({ xPercent: 17.5, operation: "click", sequence: 4 });
    expect(pointer?.yPercent).toBeCloseTo(8.3333);
  });

  it("shows the default scroll target at the window center", () => {
    expect(
      pointerForAction(observation, "scroll", { observationId: "observation-1", deltaY: 3 }, 5),
    ).toMatchObject({ xPercent: 50, yPercent: 50, operation: "scroll" });
  });

  it("uses a drag destination and ignores actions from stale observations", () => {
    expect(
      pointerForAction(
        observation,
        "drag",
        { observationId: "observation-1", toX: 400, toY: 300 },
        5,
      ),
    ).toMatchObject({ xPercent: 50, yPercent: 50, operation: "drag" });
    expect(
      pointerForAction(
        observation,
        "click",
        { observationId: "another-observation", x: 20, y: 20 },
        6,
      ),
    ).toBeUndefined();
  });
});
