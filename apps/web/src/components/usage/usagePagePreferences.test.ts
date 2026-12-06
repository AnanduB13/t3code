import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { readUsagePagePreferences, saveUsagePagePreferences } from "./usagePagePreferences";

let values: Map<string, string>;
let storage: Pick<Storage, "getItem" | "setItem">;

beforeEach(() => {
  values = new Map();
  storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
  vi.stubGlobal("window", { localStorage: storage });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Usage page preferences", () => {
  it.each([1, 7, 30, 90, "all"] as const)(
    "round-trips every metric with a %i-day range",
    (windowDays) => {
      for (const metric of ["cost", "tokens", "limits"] as const) {
        saveUsagePagePreferences({ metric, windowDays });
        expect(readUsagePagePreferences()).toEqual({ metric, windowDays });
      }
    },
  );
});
