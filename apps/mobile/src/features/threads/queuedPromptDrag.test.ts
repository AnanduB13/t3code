import { describe, expect, it } from "vite-plus/test";

import {
  clampQueuedPromptDrag,
  moveQueuedPrompt,
  queuedPromptDropIndex,
  queuedPromptGapOffset,
  queuedPromptRestOffset,
} from "./queuedPromptDrag";

// The second prompt shows a sender line, so rows are not all the same height.
const heights = [48, 64, 48, 48];

describe("dragging a queued prompt by its number", () => {
  it("stays put until it covers more than half of the next row", () => {
    expect(queuedPromptDropIndex(heights, 0, 32)).toBe(0);
    expect(queuedPromptDropIndex(heights, 0, 33)).toBe(1);
    expect(queuedPromptDropIndex(heights, 2, -32)).toBe(2);
    expect(queuedPromptDropIndex(heights, 2, -33)).toBe(1);
  });

  it("passes several rows of different heights in one drag", () => {
    expect(queuedPromptDropIndex(heights, 0, 64 + 25)).toBe(2);
    expect(queuedPromptDropIndex(heights, 3, -(48 + 64 + 25))).toBe(0);
  });

  it("stops at both ends however far the finger goes", () => {
    expect(queuedPromptDropIndex(heights, 1, 5_000)).toBe(3);
    expect(queuedPromptDropIndex(heights, 1, -5_000)).toBe(0);
    expect(clampQueuedPromptDrag(heights, 1, 5_000)).toBe(96);
    expect(clampQueuedPromptDrag(heights, 1, -5_000)).toBe(-48);
    expect(clampQueuedPromptDrag(heights, 1, 20)).toBe(20);
  });

  it("opens the gap exactly where the lifted row comes to rest", () => {
    const down = { from: 0, to: 2, heights };
    expect(heights.map((_, index) => queuedPromptGapOffset(index, down))).toEqual([0, -48, -48, 0]);
    expect(queuedPromptRestOffset(heights, 0, 2)).toBe(64 + 48);

    const up = { from: 3, to: 1, heights };
    expect(heights.map((_, index) => queuedPromptGapOffset(index, up))).toEqual([0, 48, 48, 0]);
    expect(queuedPromptRestOffset(heights, 3, 1)).toBe(-(48 + 64));
  });

  it("moves one prompt and keeps the others in order", () => {
    expect(moveQueuedPrompt(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveQueuedPrompt(["a", "b", "c", "d"], 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(moveQueuedPrompt(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });
});
