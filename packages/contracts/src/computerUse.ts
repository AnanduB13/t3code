import * as Schema from "effect/Schema";

import {
  EnvironmentId,
  ForwardCompatibleArray,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

const COMPUTER_USE_OPERATIONS = [
  "listApps",
  "getAppState",
  "move",
  "click",
  "drag",
  "pressKey",
  "scroll",
  "typeText",
  "openApp",
  "act",
  "backgroundAct",
] as const;

export const ComputerUseOperation = Schema.Literals(COMPUTER_USE_OPERATIONS);
export type ComputerUseOperation = typeof ComputerUseOperation.Type;

export const ComputerUseDeviceId = TrimmedNonEmptyString.check(Schema.isMaxLength(256));
export type ComputerUseDeviceId = typeof ComputerUseDeviceId.Type;

export const ComputerUseDevice = Schema.Struct({
  deviceId: ComputerUseDeviceId,
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  platform: Schema.Literals(["macos", "windows", "linux"]),
  architecture: TrimmedNonEmptyString.check(Schema.isMaxLength(32)),
  kind: Schema.Literals(["backend-device", "prompting-device", "remote-desktop"]),
  sessionIsolation: Schema.Literals(["shared", "isolated"]),
  platformSupport: Schema.optional(Schema.Literals(["verified", "experimental"])),
  available: Schema.Boolean,
  unavailableReason: Schema.optional(Schema.String),
  supportedOperations: Schema.Array(ComputerUseOperation),
});
export type ComputerUseDevice = typeof ComputerUseDevice.Type;

export const ComputerUseDeviceList = Schema.Struct({
  devices: Schema.Array(ComputerUseDevice),
  selectedDeviceId: Schema.NullOr(ComputerUseDeviceId),
  selectionRequired: Schema.Boolean,
});
export type ComputerUseDeviceList = typeof ComputerUseDeviceList.Type;

export const ComputerUseSelectDeviceInput = Schema.Struct({ deviceId: ComputerUseDeviceId });
const ComputerUseWindowId = TrimmedNonEmptyString.check(Schema.isMaxLength(256));
const ComputerUseObservationId = TrimmedNonEmptyString.check(Schema.isMaxLength(256));
export const ComputerUseAppTargetInput = Schema.Struct({
  windowId: Schema.optional(ComputerUseWindowId),
  app: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(512))),
});
const ComputerUseObservedWindowInput = {
  windowId: ComputerUseWindowId,
  observationId: ComputerUseObservationId,
  observeAfter: Schema.optional(Schema.Boolean).annotate({
    description:
      "Set true to return the next window observation with this action, saving a separate observation call. If observation fails after input, the result reports actionCompleted and observationError; do not repeat the action.",
  }),
};
const ComputerUsePointerTargetInput = {
  elementIndex: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  x: Schema.optional(Schema.Finite),
  y: Schema.optional(Schema.Finite),
};
const validatePointerTarget = Schema.makeFilter(
  (input: {
    readonly elementIndex?: number | undefined;
    readonly x?: number | undefined;
    readonly y?: number | undefined;
  }) => {
    const hasElement = input.elementIndex !== undefined;
    const hasX = input.x !== undefined;
    const hasY = input.y !== undefined;
    if (hasX !== hasY) return "Coordinates require both x and y.";
    return hasElement !== (hasX && hasY) || "Provide exactly one pointer target.";
  },
);
export const ComputerUseClickInput = Schema.Struct({
  ...ComputerUseObservedWindowInput,
  ...ComputerUsePointerTargetInput,
  mouseButton: Schema.optional(Schema.Literals(["left", "right", "middle"])),
  clickCount: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))),
}).check(validatePointerTarget);
export const ComputerUseMoveInput = Schema.Struct({
  ...ComputerUseObservedWindowInput,
  ...ComputerUsePointerTargetInput,
}).check(validatePointerTarget);
export const ComputerUseDragInput = Schema.Struct({
  ...ComputerUseObservedWindowInput,
  fromX: Schema.Finite,
  fromY: Schema.Finite,
  toX: Schema.Finite,
  toY: Schema.Finite,
});
export const ComputerUsePressKeyInput = Schema.Struct({
  ...ComputerUseObservedWindowInput,
  key: TrimmedNonEmptyString,
  modifiers: Schema.optional(Schema.Array(Schema.Literals(["Alt", "Control", "Meta", "Shift"]))),
});
export const ComputerUseScrollInput = Schema.Struct({
  ...ComputerUseObservedWindowInput,
  x: Schema.optional(Schema.Finite),
  y: Schema.optional(Schema.Finite),
  deltaX: Schema.optional(Schema.Finite),
  deltaY: Schema.optional(Schema.Finite),
}).check(
  Schema.makeFilter((input) => {
    if ((input.x === undefined) !== (input.y === undefined)) {
      return "Scroll coordinates require both x and y.";
    }
    return input.deltaX !== undefined || input.deltaY !== undefined || "Provide a scroll delta.";
  }),
);
export const ComputerUseTypeTextInput = Schema.Struct({
  ...ComputerUseObservedWindowInput,
  text: Schema.String.check(Schema.isMaxLength(32_000)),
});

export const ComputerUseOpenAppInput = Schema.Struct({
  app: TrimmedNonEmptyString.check(Schema.isMaxLength(256)).annotate({
    description:
      'Application name as it appears in /Applications or Spotlight, such as "Zen", "Safari", or "System Settings".',
  }),
  url: Schema.optional(
    Schema.String.check(Schema.isMaxLength(8_192), Schema.isPattern(/^https?:\/\/\S+$/i)),
  ).annotate({
    description: "An http(s) URL for the application to open, such as a browser page.",
  }),
});

export const ComputerWindowPlacement = Schema.Struct({
  display: Schema.Literals(["same", "current", "other", "main", "builtin", "external"]),
  layout: Schema.Literals([
    "keep",
    "center",
    "maximize",
    "left",
    "right",
    "top",
    "bottom",
    "minimize",
  ]),
});
export type ComputerWindowPlacement = typeof ComputerWindowPlacement.Type;

const COMPUTER_USE_ACT_STEP_ACTIONS = [
  "window",
  "open_app",
  "click",
  "type",
  "key",
  "scroll",
  "wait_for",
  "wait",
] as const;
export const ComputerUseActStepAction = Schema.Literals(COMPUTER_USE_ACT_STEP_ACTIONS);
export type ComputerUseActStepAction = typeof ComputerUseActStepAction.Type;

/** One flat shape for every `computer_act` step. The desktop host validates the fields each action needs. */
export const ComputerUseActStep = Schema.Struct({
  action: ComputerUseActStepAction,
  placement: Schema.optional(ComputerWindowPlacement).annotate({
    description:
      "window: same keeps this display, current follows the pointer. Use keep to preserve size. Foreground raises the selected window.",
  }),
  app: Schema.optional(ComputerUseOpenAppInput.fields.app).annotate({
    description: 'open_app: application name, such as "Safari" or "System Settings".',
  }),
  url: ComputerUseOpenAppInput.fields.url,
  target: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(512))).annotate({
    description:
      "Visible text of the control or content: its label, title, or value. Case and spacing are ignored.",
  }),
  role: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(64))).annotate({
    description:
      'Narrows target to a role such as "button", "link", "textfield", "checkbox", "tab", or "menuitem".',
  }),
  elementIndex: ComputerUsePointerTargetInput.elementIndex,
  x: ComputerUsePointerTargetInput.x,
  y: ComputerUsePointerTargetInput.y,
  text: Schema.optional(Schema.String.check(Schema.isMaxLength(32_000))).annotate({
    description: "type: literal text to type.",
  }),
  key: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(64))).annotate({
    description: 'key: a key such as "Enter", "Tab", "Escape", "ArrowDown", or a letter.',
  }),
  modifiers: Schema.optional(Schema.Array(Schema.Literals(["Alt", "Control", "Meta", "Shift"]))),
  deltaX: Schema.optional(Schema.Finite),
  deltaY: Schema.optional(Schema.Finite).annotate({
    description: "scroll: wheel steps; positive scrolls down.",
  }),
  mouseButton: Schema.optional(Schema.Literals(["left", "right", "middle"])),
  clickCount: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))),
  timeoutMs: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15_000 })),
  ).annotate({
    description: "wait_for: how long to wait, default 5000. wait: how long to pause.",
  }),
});
export type ComputerUseActStep = typeof ComputerUseActStep.Type;

export const ComputerUseActObserve = Schema.Literals(["none", "text", "screenshot"]);
export type ComputerUseActObserve = typeof ComputerUseActObserve.Type;

const usesPointerReference = (step: ComputerUseActStep) =>
  step.elementIndex !== undefined || step.x !== undefined || step.y !== undefined;

const actStepProblem = (step: ComputerUseActStep, index: number): string | undefined => {
  const pointer = usesPointerReference(step);
  if ((step.x === undefined) !== (step.y === undefined)) return "x and y go together";
  if (step.elementIndex !== undefined && step.x !== undefined) {
    return "use elementIndex or x/y, not both";
  }
  if (pointer && index > 0) {
    return "elementIndex and x/y refer to an observation, so only the first step may use them; later steps use target";
  }
  if (pointer && step.target) return "use target or a pointer reference, not both";
  if (step.placement && step.action !== "window") return "placement requires a window action";
  switch (step.action) {
    case "window":
      return step.placement && !pointer
        ? undefined
        : "window needs placement without pointer input";
    case "open_app":
      return step.app ? undefined : "open_app needs app";
    case "click":
      return step.target || pointer ? undefined : "click needs target, elementIndex, or x/y";
    case "type":
      return step.text === undefined ? "type needs text" : undefined;
    case "key":
      return step.key ? undefined : "key needs key";
    case "scroll":
      return step.deltaX !== undefined || step.deltaY !== undefined
        ? undefined
        : "scroll needs deltaX or deltaY";
    case "wait_for":
      return step.target ? undefined : "wait_for needs target";
    case "wait":
      return step.timeoutMs === undefined ? "wait needs timeoutMs" : undefined;
  }
};

export const ComputerUseActInput = Schema.Struct({
  mode: Schema.optional(Schema.Literals(["background", "foreground"])).annotate({
    description:
      "Shared Macs default to background accessibility actions. Foreground uses the actual mouse and keyboard and requires permission.",
  }),
  windowId: Schema.optional(ComputerUseWindowId).annotate({
    description: "A window from computer_list_apps.",
  }),
  app: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(512))).annotate({
    description: "The exact title of a visible window.",
  }),
  observationId: Schema.optional(ComputerUseObservationId).annotate({
    description:
      "The latest observation of windowId. Needed only when the first step uses elementIndex or x/y.",
  }),
  steps: Schema.Array(ComputerUseActStep).check(Schema.isMinLength(1), Schema.isMaxLength(25)),
  observe: Schema.optional(ComputerUseActObserve).annotate({
    description:
      'What to return after the steps: "text" (default) is the accessibility tree without an image, "screenshot" adds an image, "none" returns only the outcome.',
  }),
}).check(
  Schema.makeFilter((input) => {
    for (const [index, step] of input.steps.entries()) {
      if (step.action === "window") {
        if (
          input.steps.length !== 1 ||
          !input.windowId ||
          input.app ||
          input.observationId ||
          input.observe === "screenshot"
        )
          return "Use a single window step with an exact windowId and no screenshot or observationId.";
        if (
          step.placement?.layout === "minimize" &&
          (input.mode !== "foreground" || step.placement.display !== "same")
        )
          return "Minimizing requires foreground mode on the same display.";
      }
      const problem = actStepProblem(step, index);
      if (problem) return `Step ${index + 1} (${step.action}): ${problem}.`;
    }
    const [first] = input.steps;
    if (first && usesPointerReference(first) && (!input.observationId || !input.windowId)) {
      return "A first step with elementIndex or x/y needs the windowId and observationId it came from.";
    }
    return true;
  }),
);
export type ComputerUseActInput = typeof ComputerUseActInput.Type;

export const ComputerUseApp = Schema.Struct({
  windowId: ComputerUseWindowId,
  index: Schema.Int,
  title: Schema.String,
  focused: Schema.Boolean,
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
export const ComputerUseAppList = Schema.Struct({ apps: Schema.Array(ComputerUseApp) });
export type ComputerUseAppList = typeof ComputerUseAppList.Type;

export const ComputerUseElement = Schema.Struct({
  index: Schema.Int,
  depth: Schema.Int,
  parentIndex: Schema.optional(Schema.Int),
  role: Schema.optional(Schema.String),
  subRole: Schema.optional(Schema.String),
  label: Schema.optional(Schema.String),
  value: Schema.optional(Schema.String),
  selectedText: Schema.optional(Schema.String),
  focused: Schema.optional(Schema.Boolean),
  enabled: Schema.optional(Schema.Boolean),
  interactive: Schema.Boolean,
  x: Schema.optional(Schema.Number),
  y: Schema.optional(Schema.Number),
  width: Schema.optional(Schema.Number),
  height: Schema.optional(Schema.Number),
});
export type ComputerUseElement = typeof ComputerUseElement.Type;
export const ComputerUseAppState = Schema.Struct({
  app: Schema.String,
  windowId: ComputerUseWindowId,
  observationId: ComputerUseObservationId,
  text: Schema.String,
  elements: Schema.Array(ComputerUseElement),
  navigation: Schema.Struct({
    focusedElementIndex: Schema.NullOr(Schema.Int),
    interactiveElementIndices: Schema.Array(Schema.Int),
  }),
  coordinateSpace: Schema.Struct({
    kind: Schema.Literal("window-screenshot"),
    screenX: Schema.Number,
    screenY: Schema.Number,
    logicalWidth: Schema.Number,
    logicalHeight: Schema.Number,
    screenshotWidth: Schema.Int,
    screenshotHeight: Schema.Int,
    scaleX: Schema.Number,
    scaleY: Schema.Number,
  }),
  screenshot: Schema.Struct({
    mimeType: Schema.Literal("image/png"),
    data: Schema.String,
    width: Schema.Int,
    height: Schema.Int,
  }),
});
export type ComputerUseAppState = typeof ComputerUseAppState.Type;

export const ComputerUseActionResult = Schema.NullOr(
  Schema.Struct({
    actionCompleted: Schema.Literal(true),
    observation: Schema.optional(ComputerUseAppState),
    observationError: Schema.optional(Schema.String),
  }),
);
export type ComputerUseActionResult = typeof ComputerUseActionResult.Type;

/** A text-only observation: elementIndex values in `text` work with its observationId. */
export const ComputerUseTextSnapshot = Schema.Struct({
  app: Schema.String,
  windowId: ComputerUseWindowId,
  observationId: ComputerUseObservationId,
  text: Schema.String,
});
export type ComputerUseTextSnapshot = typeof ComputerUseTextSnapshot.Type;

export const ComputerUseActResult = Schema.Struct({
  completedSteps: Schema.Int,
  totalSteps: Schema.Int,
  elapsedMs: Schema.Int,
  failedStep: Schema.optional(
    Schema.Struct({
      index: Schema.Int,
      action: ComputerUseActStepAction,
      reason: Schema.String,
    }),
  ),
  stoppedByUser: Schema.optional(Schema.Boolean),
  background: Schema.optional(
    Schema.Struct({
      app: Schema.String,
      text: Schema.optional(Schema.String),
      pointer: Schema.optional(
        Schema.Struct({
          xPercent: Schema.Finite,
          yPercent: Schema.Finite,
          target: Schema.String,
        }),
      ),
    }),
  ),
  snapshot: Schema.optional(ComputerUseTextSnapshot),
  observation: Schema.optional(ComputerUseAppState),
  observationError: Schema.optional(Schema.String),
});
export type ComputerUseActResult = typeof ComputerUseActResult.Type;

export const ComputerUseClientId = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
export const ComputerUseConnectionId = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
export const ComputerUseHost = Schema.Struct({
  clientId: ComputerUseClientId,
  environmentId: EnvironmentId,
  // Desktops and servers upgrade independently. Only advertise actions both sides understand.
  device: Schema.Struct({
    ...ComputerUseDevice.fields,
    supportedOperations: Schema.Array(Schema.String).pipe(
      Schema.decodeTo(ForwardCompatibleArray(ComputerUseOperation)),
    ),
  }),
});
export type ComputerUseHost = typeof ComputerUseHost.Type;

export const ComputerUseRequest = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  threadId: ThreadId,
  operation: ComputerUseOperation,
  input: Schema.Unknown,
  timeoutMs: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type ComputerUseRequest = typeof ComputerUseRequest.Type;

export const ComputerUseStreamEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("connected"), connectionId: ComputerUseConnectionId }),
  Schema.Struct({
    type: Schema.Literal("request"),
    connectionId: ComputerUseConnectionId,
    request: ComputerUseRequest,
  }),
  Schema.Struct({
    type: Schema.Literal("cancel"),
    connectionId: ComputerUseConnectionId,
    requestId: TrimmedNonEmptyString,
  }),
]);
export type ComputerUseStreamEvent = typeof ComputerUseStreamEvent.Type;

export const ComputerUseResponse = Schema.Struct({
  clientId: ComputerUseClientId,
  connectionId: ComputerUseConnectionId,
  requestId: TrimmedNonEmptyString,
  ok: Schema.Boolean,
  result: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.Struct({ _tag: TrimmedNonEmptyString, message: Schema.String })),
});
export type ComputerUseResponse = typeof ComputerUseResponse.Type;

const ScopeFields = {
  environmentId: EnvironmentId,
  threadId: ThreadId,
  providerSessionId: TrimmedNonEmptyString,
  providerInstanceId: ProviderInstanceId,
};

export class ComputerUseUnavailableError extends Schema.TaggedError<ComputerUseUnavailableError>()(
  "ComputerUseUnavailableError",
  { ...ScopeFields, reason: Schema.String },
) {}
export class ComputerUseDeviceSelectionRequiredError extends Schema.TaggedError<ComputerUseDeviceSelectionRequiredError>()(
  "ComputerUseDeviceSelectionRequiredError",
  { ...ScopeFields, devices: Schema.Array(ComputerUseDevice) },
) {}
export class ComputerUseDeviceNotFoundError extends Schema.TaggedError<ComputerUseDeviceNotFoundError>()(
  "ComputerUseDeviceNotFoundError",
  { ...ScopeFields, deviceId: ComputerUseDeviceId },
) {}
export class ComputerUseExecutionError extends Schema.TaggedError<ComputerUseExecutionError>()(
  "ComputerUseExecutionError",
  {
    ...ScopeFields,
    operation: ComputerUseOperation,
    deviceId: ComputerUseDeviceId,
    reason: Schema.String,
  },
) {}
export class ComputerUseTimeoutError extends Schema.TaggedError<ComputerUseTimeoutError>()(
  "ComputerUseTimeoutError",
  {
    ...ScopeFields,
    operation: ComputerUseOperation,
    deviceId: ComputerUseDeviceId,
    timeoutMs: Schema.Int,
  },
) {}

export const ComputerUseError = Schema.Union([
  ComputerUseUnavailableError,
  ComputerUseDeviceSelectionRequiredError,
  ComputerUseDeviceNotFoundError,
  ComputerUseExecutionError,
  ComputerUseTimeoutError,
]);
export type ComputerUseError = typeof ComputerUseError.Type;
