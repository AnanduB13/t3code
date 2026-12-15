import type {
  ComputerUseActResult,
  ComputerUseActionResult,
  ComputerUseAppState,
} from "@t3tools/contracts";
import { McpSchema } from "effect/ai";

const stateParts = (state: ComputerUseAppState) => {
  const { screenshot, text, elements, ...application } = state;
  return {
    metadata: {
      ...application,
      screenshot: {
        mimeType: screenshot.mimeType,
        width: screenshot.width,
        height: screenshot.height,
      },
    },
    text,
    elements,
    image: {
      type: "image" as const,
      data: new Uint8Array(Buffer.from(screenshot.data, "base64")),
      mimeType: screenshot.mimeType,
    },
  };
};

/** Leads with the outcome; a text snapshot replaces the image unless one was asked for. */
const actToolResult = (result: ComputerUseActResult) => {
  const { observation, snapshot, ...outcome } = result;
  if (observation) {
    const { metadata, text, image } = stateParts(observation);
    const header = { ...outcome, observation: metadata };
    return new McpSchema.CallToolResult({
      isError: false,
      structuredContent: header,
      content: [{ type: "text", text: `${JSON.stringify(header)}\n${text}` }, image],
    });
  }
  const header = snapshot
    ? {
        ...outcome,
        app: snapshot.app,
        windowId: snapshot.windowId,
        observationId: snapshot.observationId,
      }
    : outcome;
  return new McpSchema.CallToolResult({
    isError: false,
    structuredContent: header,
    content: [
      {
        type: "text",
        text: snapshot ? `${JSON.stringify(header)}\n${snapshot.text}` : JSON.stringify(header),
      },
    ],
  });
};

/** Keeps PNG bytes out of JSON and gives the model one readable accessibility tree. */
export function computerUseToolResult(
  result: ComputerUseAppState | ComputerUseActionResult | ComputerUseActResult,
) {
  if (result && "completedSteps" in result) return actToolResult(result);
  const state = result && ("observationId" in result ? result : result.observation);
  if (!state) {
    return new McpSchema.CallToolResult({
      isError: false,
      ...(result ? { structuredContent: result } : {}),
      content: [{ type: "text", text: JSON.stringify(result) }],
    });
  }
  const { metadata, text, elements, image } = stateParts(state);
  const actionCompleted = result !== null && "actionCompleted" in result;
  return new McpSchema.CallToolResult({
    isError: false,
    structuredContent: actionCompleted
      ? { actionCompleted: true, observation: { ...metadata, elements } }
      : { ...metadata, elements },
    content: [
      {
        type: "text",
        text: `${JSON.stringify(actionCompleted ? { actionCompleted: true, observation: metadata } : metadata)}\n${text}`,
      },
      image,
    ],
  });
}
