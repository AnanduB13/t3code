import { describe, expect, it, vi } from "vite-plus/test";
import { runVoiceAction, type VoiceResult } from "./voiceActions.ts";
import { voiceNavigationSession } from "../window/voiceNavigationSession.ts";
import { runBackgroundActions, type BackgroundRequest } from "./backgroundActions.ts";

const bounds = { x: -800, y: 20, width: 800, height: 600 };
const control = (name: string, role: string) => ({
  name,
  role,
  raw: {},
  stableId: null,
  focus: vi.fn(async () => {}),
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

  const run = () =>
    runBackgroundActions(
      { title: "Editor", bounds, pid: 12, input: { windowId: "w", steps } },
      window,
    );
  return { run, button, field, children };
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
  it("ignores offscreen rows in large folders when matching visible controls", async () => {
    const { run, children, button } = setup([{ action: "click", target: "Go" }]);
    const row = { ...control("Go", "button"), bounds: { x: -700, y: 800, width: 100, height: 30 } };
    children.push(...Array.from({ length: 1600 }, () => row));
    expect((await run()).completedSteps).toBe(1);
    expect(button.press).toHaveBeenCalledOnce();
    expect(row.press).not.toHaveBeenCalled();
  });
  it("reports a partial view without acting on ambiguous large groups", async () => {
    const { run, children, button } = setup([{ action: "click", target: "Go" }]);
    children.push(...Array.from({ length: 1600 }, () => button));
    const result = await run();
    expect(result.background?.text).toContain("omitted");
    expect(result.completedSteps).toBe(0);
    expect(button.press).not.toHaveBeenCalled();
  });
  it("rejects the whole batch before dispatching unsupported physical input", async () => {
    const { run, button } = setup([
      { action: "click", target: "Go" },
      { action: "key", key: "Enter" },
    ]);
    await expect(run()).rejects.toThrow(/targeted type/);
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

describe("Helm navigation", () => {
  function helm() {
    const { children, button, field } = setup([]);
    button.name = "Search";
    field.name = "Filter";
    const window = {
      ...control("Editor", "window"),
      active: true,
      stableId: "w1",
      bounds,
      children: async () => children,
    };
    const foreground = async () => ({ pid: 42, name: "Browser", windows: async () => [window] });
    const chord = vi.fn(async () => {});
    const show = vi.fn(() => hide),
      hide = vi.fn(),
      status = vi.fn();
    const session = voiceNavigationSession(
      (request) => runVoiceAction(request, foreground, () => ({ chord })),
      status,
      show,
    );
    return { ...session, window, children, button, field, chord, show, hide, status };
  }

  it("runs only a whole shortcut or exact control label in a single active window", async () => {
    const { navigate, button, chord, window, field } = helm();
    await navigate("Please switch to the previous tab.");
    expect(chord).toHaveBeenCalledWith("Tab", ["Ctrl", "Shift"]);
    await navigate("Click Filter");
    expect(field.focus).toHaveBeenCalledOnce();
    expect(field.setValue).not.toHaveBeenCalled();
    await navigate("Reload page");
    await navigate("Do not go back.");
    await navigate("Click Search and then send");
    await navigate("Click Sea");
    expect(button.press).not.toHaveBeenCalled();
    await navigate("Could you click on Search please?");
    expect(button.press).toHaveBeenCalledOnce();
    window.active = false;
    await navigate("Go back");
    await navigate("Click Search");
    expect(chord).toHaveBeenCalledOnce();
    expect(button.press).toHaveBeenCalledOnce();
  });

  it("numbers duplicates relative to the window, filters secure controls and consumes the choice once", async () => {
    const { navigate, button, children, show, hide, interrupt } = helm();
    const second = control("Search", "button");
    second.bounds.y += 100;
    const secure = control("Search", "button");
    secure.raw = { ax_subrole: "AXSecureTextField" };
    children.push(second, secure);
    await navigate("Click Search");
    expect(show).toHaveBeenCalledWith({
      bounds,
      points: [
        { x: 160, y: 60 },
        { x: 160, y: 160 },
      ],
    });
    interrupt();
    await navigate("Click number two");
    await navigate("Click 2");
    expect(hide).toHaveBeenCalledOnce();
    expect(button.press).not.toHaveBeenCalled();
    expect(second.press).toHaveBeenCalledOnce();
    expect(secure.press).not.toHaveBeenCalled();
  });

  it("requires a fresh confirmation even via numbers and rejects changed text, windows and replay", async () => {
    const { navigate, button, window, field, status } = helm();
    button.name = "Send";
    await navigate("Show numbers");
    await navigate("Click two");
    expect(status).toHaveBeenLastCalledWith(expect.stringContaining("confirm selection"));
    field.value = "Different message";
    await navigate("Confirm click");
    expect(status).toHaveBeenLastCalledWith(expect.stringContaining("changed"));
    await navigate("Click Send");
    window.stableId = "w2";
    await navigate("Confirm click");
    await navigate("Click Send");
    await navigate("Cancel");
    await navigate("Confirm click");
    expect(button.press).not.toHaveBeenCalled();
    await navigate("Click Send");
    await navigate("Confirm clinic");
    await navigate("Confirm selection");
    expect(button.press).not.toHaveBeenCalled();
    await navigate("Click on Send");
    await navigate("Confirm selection.");
    await navigate("Confirm selection");
    expect(button.press).toHaveBeenCalledOnce();
  });

  it("dismisses an overlay on stop and ignores a late result from an interrupted worker", async () => {
    const { navigate, dismiss, hide } = helm();
    await navigate("Show numbers");
    dismiss();
    expect(hide).toHaveBeenCalledOnce();
    const result = Promise.withResolvers<VoiceResult>();
    const show = vi.fn(() => vi.fn());
    const session = voiceNavigationSession(() => result.promise, vi.fn(), show);
    const work = session.navigate("Show numbers");
    session.interrupt();
    result.resolve({ status: "ready", overlay: { bounds, points: [] } });
    await work;
    expect(show).not.toHaveBeenCalled();
  });
});
