import { describe, expect, it, vi } from "vite-plus/test";
import { runBackgroundActions, type BackgroundRequest } from "./backgroundActions.ts";

const bounds = { x: -800, y: 20, width: 800, height: 600 };
const control = (name: string, role: string) => ({
  name,
  role,
  raw: {},
  bounds: { x: -720, y: 68, width: 160, height: 24 },
  value: "",
  visible: true,
  enabled: true,
  editable: role === "text_field",
  actions: role === "button" ? ["press"] : [],
  press: vi.fn(async () => {}),
  setValue: vi.fn(async (_value: string) => {}),
  children: async () => [],
});
function setup(steps: BackgroundRequest["input"]["steps"]) {
  const field = control("Search", "text_field");
  field.setValue.mockImplementation(async (value) => {
    field.value = value;
  });
  const button = control("Go", "button");
  const children = [field, button];
  const window = { ...control("Editor", "window"), bounds, children: async () => children };
  const foreground = vi.fn(async () => 11);
  const run = () =>
    runBackgroundActions(
      { title: "Editor", bounds, pid: 12, input: { windowId: "w", steps } },
      window,
      foreground,
    );
  return { run, button, field, foreground, children };
}
describe("Mac background controls", () => {
  it("sets the field and presses its button using native handles, returning window-relative pointer telemetry", async () => {
    const { run, button, field } = setup([
      { action: "type", target: "Search", text: "AAPL" },
      { action: "click", target: "Go" },
      { action: "wait_for", target: "AAPL" },
    ]);
    const result = await run();
    expect(result.completedSteps).toBe(3);
    expect(result.background?.pointer).toEqual({ target: "Go", xPercent: 20, yPercent: 10 });
    expect(result.background?.text).toContain("AAPL");
    expect(field.setValue).toHaveBeenCalledExactlyOnceWith("AAPL");
    expect(button.press).toHaveBeenCalledTimes(1);
  });
  it("rejects the whole batch before dispatching unsupported physical input", async () => {
    const { run, button } = setup([
      { action: "click", target: "Go" },
      { action: "key", key: "Enter" },
    ]);
    await expect(run()).rejects.toThrow(/targeted type/);
    expect(button.press).not.toHaveBeenCalled();
  });
  it("stops immediately when the user switches to the app during lookup", async () => {
    const { run, button, foreground } = setup([{ action: "click", target: "Go" }]);
    foreground.mockResolvedValueOnce(11).mockResolvedValue(12);
    expect((await run()).failedStep?.reason).toContain("in use");
    expect(button.press).not.toHaveBeenCalled();
  });
  it("skips secure fields in observations and rejects writes to them", async () => {
    const { run, field } = setup([{ action: "type", target: "Search", text: "AAPL" }]);
    field.raw = { ax_subrole: "AXSecureTextField" };
    field.value = "sensitive";
    const result = await run();
    expect(result.completedSteps).toBe(0);
    expect(result.background?.text).not.toContain("sensitive");
    expect(field.setValue).not.toHaveBeenCalled();
  });
  it("does not guess between duplicate controls or send a physical fallback", async () => {
    const { run, children, button } = setup([{ action: "click", target: "Go" }]);
    children.push({ ...control("Go", "button"), bounds: { ...bounds, width: 40 } });
    expect((await run()).failedStep?.reason).toContain("2 elements match");
    expect(button.press).not.toHaveBeenCalled();
  });
});
