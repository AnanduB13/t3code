import {
  ComputerUseActInput,
  ComputerUseActResult,
  ComputerUseActionResult,
  ComputerUseAppList,
  ComputerUseAppState,
  ComputerUseAppTargetInput,
  ComputerUseClickInput,
  ComputerUseDevice,
  ComputerUseDeviceList,
  ComputerUseDragInput,
  ComputerUseError,
  ComputerUseMoveInput,
  ComputerUseOpenAppInput,
  ComputerUsePressKeyInput,
  ComputerUseScrollInput,
  ComputerUseSelectDeviceInput,
  ComputerUseTypeTextInput,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as ComputerUseBroker from "../../ComputerUseBroker.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ComputerUseBroker.ComputerUseBroker,
];
// Effect's JSON-schema encoder currently collapses an entirely empty Struct to
// `{ type: "None" }`. OpenAI function tools require a top-level object schema,
// so zero-argument tools retain one harmless optional field.
const ComputerUseRefreshInput = Schema.Struct({
  refresh: Schema.optional(Schema.Boolean).annotate({
    description: "Set true to explicitly refresh the connected-device or application list.",
  }),
});
const readonly = <T extends Tool.Any>(tool: T): T =>
  tool
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true) as T;
const action = <T extends Tool.Any>(tool: T): T =>
  tool.annotate(Tool.OpenWorld, true).annotate(Tool.Destructive, true) as T;
const navigationAction = <T extends Tool.Any>(tool: T): T =>
  tool
    .annotate(Tool.OpenWorld, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, false) as T;
const observation = <T extends Tool.Any>(tool: T): T =>
  tool.annotate(Tool.OpenWorld, true).annotate(Tool.Destructive, false) as T;

const ComputerListDevicesTool = readonly(
  Tool.make("computer_list_devices", {
    description:
      "List real computers currently connected to this T3 Code backend, with human-readable names, permission status, platformSupport, and sessionIsolation. A shared session uses that login's real focus and pointer; an isolated session is safe for concurrent user work. Treat experimental platform support as unverified and report failures plainly. You do not need it before acting: with one connected device every action routes there, and with several, actions fail until one is selected. If selectionRequired is true, ask which named device to use.",
    parameters: ComputerUseRefreshInput,
    success: ComputerUseDeviceList,
    failure: ComputerUseError,
    dependencies,
  }).annotate(Tool.Title, "List Computer Use devices"),
);

const ComputerSelectDeviceTool = readonly(
  Tool.make("computer_select_device", {
    description:
      "Select the exact Computer Use device chosen by the user for this agent session. Do not choose on the user's behalf when multiple devices are listed.",
    parameters: ComputerUseSelectDeviceInput,
    success: ComputerUseDevice,
    failure: ComputerUseError,
    dependencies,
  }).annotate(Tool.Title, "Select Computer Use device"),
);

const ComputerListAppsTool = readonly(
  Tool.make("computer_list_apps", {
    description:
      "List visible windows on the selected computer. Each result has an opaque stable windowId, exact title, focus state, and bounds. Select by windowId; never guess from a partial title when more than one window could match.",
    parameters: ComputerUseRefreshInput,
    success: ComputerUseAppList,
    failure: ComputerUseError,
    dependencies,
  }).annotate(Tool.Title, "List desktop applications"),
);

const ComputerOpenAppTool = navigationAction(
  Tool.make("computer_open_app", {
    description:
      "Launch or bring forward an application on the selected computer by name, optionally opening an http(s) URL in it (for example a page in a specific browser). Use this instead of searching for launchers in the UI. Returns the visible windows once the launch settles; call computer_list_apps again if the new window is not listed yet, then observe it before acting.",
    parameters: ComputerUseOpenAppInput,
    success: ComputerUseAppList,
    failure: ComputerUseError,
    dependencies,
  }).annotate(Tool.Title, "Open desktop application"),
);

const ComputerGetAppStateTool = observation(
  Tool.make("computer_get_app_state", {
    description:
      "Observe one exact window before acting. Pass windowId from computer_list_apps. Returns a cropped PNG, a fresh observationId, a hierarchical accessibility tree with parent/depth, focus, enabled and interactive state, screenshot-relative rectangles, and explicit coordinate scaling. Use role + label + ancestry to understand navigation. The app title fallback is only for a unique exact match. For tasks with more than one step, computer_act is faster.",
    parameters: ComputerUseAppTargetInput,
    success: ComputerUseAppState,
    failure: ComputerUseError,
    dependencies,
  }).annotate(Tool.Title, "Observe desktop application"),
);

const ComputerClickTool = action(
  Tool.make("computer_click", {
    description:
      "Click within the exact window from the latest observation. Pass its windowId and observationId, then either an enabled interactive accessibility elementIndex (preferred) or x/y pixels measured in that observation's cropped screenshot. The real OS cursor moves visibly to the target. The observation is single-use; set observeAfter=true to return the next observation without a separate call.",
    parameters: ComputerUseClickInput,
    success: ComputerUseActionResult,
    failure: ComputerUseError,
    dependencies,
  }).annotate(Tool.Title, "Click desktop"),
);
const ComputerMoveTool = navigationAction(
  Tool.make("computer_move", {
    description:
      "Move the real OS cursor visibly within the exact window from the latest observation without clicking. Pass windowId and observationId, then either elementIndex or x/y pixels from the cropped screenshot. Use only when hover is necessary to reveal a tooltip or control, set observeAfter=true to return the next observation.",
    parameters: ComputerUseMoveInput,
    success: ComputerUseActionResult,
    failure: ComputerUseError,
    dependencies,
  }).annotate(Tool.Title, "Move desktop cursor"),
);
const ComputerDragTool = action(
  Tool.make("computer_drag", {
    description:
      "Drag between screenshot-relative points in one exact, freshly observed window. Pass windowId and observationId; set observeAfter=true to return the next observation.",
    parameters: ComputerUseDragInput,
    success: ComputerUseActionResult,
    failure: ComputerUseError,
    dependencies,
  }).annotate(Tool.Title, "Drag desktop"),
);
const ComputerPressKeyTool = action(
  Tool.make("computer_press_key", {
    description:
      "Focus the exact window from a fresh observation and press a key, optionally with modifiers. Pass windowId and observationId; set observeAfter=true to return the next observation.",
    parameters: ComputerUsePressKeyInput,
    success: ComputerUseActionResult,
    failure: ComputerUseError,
    dependencies,
  }).annotate(Tool.Title, "Press desktop key"),
);
const ComputerScrollTool = action(
  Tool.make("computer_scroll", {
    description:
      "Scroll the exact window from a fresh observation, at x/y pixels in its cropped screenshot (defaults to its center). Deltas are native wheel steps, not screenshot pixels. Pass windowId and observationId; set observeAfter=true to return the next observation.",
    parameters: ComputerUseScrollInput,
    success: ComputerUseActionResult,
    failure: ComputerUseError,
    dependencies,
  }).annotate(Tool.Title, "Scroll desktop"),
);
const ComputerTypeTextTool = action(
  Tool.make("computer_type_text", {
    description:
      "Focus the exact window from a fresh observation and type literal text into its focused control. Pass windowId and observationId and set observeAfter=true to return the next observation. Never type passwords, authentication secrets, or payment details; hand those steps to the user.",
    parameters: ComputerUseTypeTextInput,
    success: ComputerUseActionResult,
    failure: ComputerUseError,
    dependencies,
  }).annotate(Tool.Title, "Type desktop text"),
);

const ComputerActTool = action(
  Tool.make("computer_act", {
    description:
      'The fastest way to operate the computer: runs a whole sequence of steps in one call, so do not spend one call per click. Steps run in order on the window in front; start with open_app (which also brings a running app forward) or pass windowId/app so the right window is in front. It stops at the first failed step, or when the user moves the mouse. Actions: open_app (app, optional url); click (target, optional role); type (text, with optional target to click first); key (key and modifiers, such as Meta+L); scroll (deltaY or deltaX in wheel steps, optional target); wait_for (target appears, timeoutMs up to 15000, default 5000); wait (timeoutMs). target is visible label or value text, ignoring case; add role when several controls share it. Only the first step may use elementIndex or x/y, with the windowId and observationId they came from. Returns the completed and failed steps, then by default a text snapshot of the front window whose observationId accepts elementIndex. Ask for observe="screenshot" only when you need to see pixels. Plan the whole sequence when the result of each step is predictable, and prefer URLs and keyboard shortcuts to clicking through menus. Never type passwords, authentication secrets, or payment details.',
    parameters: ComputerUseActInput,
    success: ComputerUseActResult,
    failure: ComputerUseError,
    dependencies,
  }).annotate(Tool.Title, "Act on desktop"),
);

export const ComputerUseToolkit = Toolkit.make(
  ComputerListDevicesTool,
  ComputerSelectDeviceTool,
  ComputerListAppsTool,
  ComputerOpenAppTool,
  ComputerActTool,
  ComputerGetAppStateTool,
  ComputerMoveTool,
  ComputerClickTool,
  ComputerDragTool,
  ComputerPressKeyTool,
  ComputerScrollTool,
  ComputerTypeTextTool,
);

export const ComputerUseStandardToolkit = Toolkit.make(
  ComputerListDevicesTool,
  ComputerSelectDeviceTool,
  ComputerListAppsTool,
  ComputerOpenAppTool,
);

export const ComputerUseSnapshotToolkit = Toolkit.make(
  ComputerActTool,
  ComputerGetAppStateTool,
  ComputerMoveTool,
  ComputerClickTool,
  ComputerDragTool,
  ComputerPressKeyTool,
  ComputerScrollTool,
  ComputerTypeTextTool,
);
