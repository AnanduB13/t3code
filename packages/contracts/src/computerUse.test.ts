import { DesktopComputerUseExecuteInput } from "./ipc.ts";
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  ComputerUseActInput,
  ComputerUseActionResult,
  ComputerUseClickInput,
  ComputerUseHost,
  ComputerUseMoveInput,
  ComputerUseRequest,
  ComputerUseScrollInput,
} from "./computerUse.ts";

describe("Computer Use registration", () => {
  const hostCodec = Schema.toCodecJson(ComputerUseHost);
  const decode = Schema.decodeUnknownSync(hostCodec);
  const encode = Schema.encodeSync(hostCodec);
  const decodeRequest = Schema.decodeUnknownSync(ComputerUseRequest);
  const register = (supportedOperations: unknown[]) =>
    decode({
      clientId: "desktop",
      environmentId: "remote",
      device: {
        deviceId: "mac",
        label: "Mac",
        platform: "macos",
        architecture: "arm64",
        kind: "prompting-device",
        sessionIsolation: "shared",
        available: true,
        supportedOperations,
      },
    });

  it("keeps shared capabilities across desktop and server upgrades", () => {
    expect(register(["click"]).device.supportedOperations).toEqual(["click"]);
    const host = register(["click", "futureAction", "act"]);
    expect(host.device.supportedOperations).toEqual(["click", "act"]);
    expect(encode(host)).toEqual(host);
  });

  it("still rejects malformed capabilities and unknown actions in requests", () => {
    expect(() => register(["click", 42])).toThrow();
    expect(() =>
      decodeRequest({
        requestId: "request",
        threadId: "thread",
        operation: "futureAction",
        input: {},
        timeoutMs: 100,
      }),
    ).toThrow();
  });
});

const observedWindow = { windowId: "window-1", observationId: "observation-1" };

describe("Computer Use action inputs", () => {
  it("keeps observations opt-in and accepts completed actions whose capture failed", () => {
    const decode = Schema.decodeUnknownSync(ComputerUseClickInput);
    expect(decode({ ...observedWindow, x: 10, y: 20 }).observeAfter).toBeUndefined();
    expect(decode({ ...observedWindow, x: 10, y: 20, observeAfter: true }).observeAfter).toBe(true);
    const decodeResult = Schema.decodeUnknownSync(ComputerUseActionResult);
    expect(decodeResult(null)).toBeNull();
    expect(decodeResult({ actionCompleted: true, observationError: "Window closed" })).toEqual({
      actionCompleted: true,
      observationError: "Window closed",
    });
  });
  it("requires exactly one semantic or coordinate pointer target", () => {
    const decodeClick = Schema.decodeUnknownSync(ComputerUseClickInput);
    expect(() => decodeClick(observedWindow)).toThrow();
    expect(() => decodeClick({ ...observedWindow, elementIndex: 1, x: 10, y: 20 })).toThrow();
    expect(decodeClick({ ...observedWindow, elementIndex: 1 }).elementIndex).toBe(1);
    expect(decodeClick({ ...observedWindow, x: 10, y: 20 }).x).toBe(10);

    const decodeMove = Schema.decodeUnknownSync(ComputerUseMoveInput);
    expect(() => decodeMove({ ...observedWindow, x: 10 })).toThrow();
  });

  it("requires paired optional coordinates and at least one scroll delta", () => {
    const decode = Schema.decodeUnknownSync(ComputerUseScrollInput);
    expect(() => decode(observedWindow)).toThrow();
    expect(() => decode({ ...observedWindow, x: 10, deltaY: 20 })).toThrow();
    expect(decode({ ...observedWindow, deltaY: 20 }).deltaY).toBe(20);
  });

  it("checks each act step and keeps observation references to the first step", () => {
    const decode = Schema.decodeUnknownSync(ComputerUseActInput);
    expect(
      decode({
        steps: [
          { action: "open_app", app: "Safari", url: "https://example.com" },
          { action: "click", target: "Search", role: "textfield" },
          { action: "type", text: "cats" },
          { action: "key", key: "Enter" },
        ],
      }).steps,
    ).toHaveLength(4);
    expect(() => decode({ steps: [{ action: "click" }] })).toThrow("Step 1 (click)");
    expect(() => decode({ steps: [{ action: "type", target: "Search" }] })).toThrow(
      "type needs text",
    );
    expect(() =>
      decode({
        ...observedWindow,
        steps: [
          { action: "key", key: "Tab" },
          { action: "click", elementIndex: 4 },
        ],
      }),
    ).toThrow("only the first step");
    expect(() => decode({ steps: [{ action: "click", elementIndex: 4 }] })).toThrow(
      "observationId",
    );
    expect(
      decode({ ...observedWindow, steps: [{ action: "click", elementIndex: 4 }] }).steps,
    ).toEqual([{ action: "click", elementIndex: 4 }]);
  });
});

const decodeDesktopBatch = Schema.decodeUnknownSync(DesktopComputerUseExecuteInput);
it("accepts a native background batch at the desktop IPC boundary", () => {
  const request = {
    requestId: "request",
    operation: "backgroundAct",
    input: {
      windowId: "finder",
      mode: "background",
      steps: [{ action: "wait_for", target: "Downloads" }],
    },
  };
  expect(decodeDesktopBatch(request)).toMatchObject(request);
});

describe("Computer Use window placement", () => {
  it("binds placement to one window and reserves minimization for foreground control", () => {
    const decode = Schema.decodeUnknownSync(ComputerUseActInput);
    const move = { action: "window", placement: { display: "current", layout: "left" } };
    const input = { windowId: "w", steps: [move] };
    expect(decode(input).steps[0]?.placement).toEqual(move.placement);
    expect(() => decode({ steps: [move] })).toThrow(/windowId/);
    expect(() => decode({ ...input, steps: [move, { action: "key", key: "Enter" }] })).toThrow(
      /single window/,
    );
    const minimize = { ...move, placement: { display: "same", layout: "minimize" } };
    expect(() => decode({ ...input, steps: [minimize] })).toThrow(/foreground/);
    expect(decode({ ...input, mode: "foreground", steps: [minimize] }).steps).toHaveLength(1);
  });
});
