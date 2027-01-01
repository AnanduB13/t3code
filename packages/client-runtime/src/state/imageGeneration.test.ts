import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  nextImageAgentActivities,
  NO_IMAGE_AGENTS,
  stoppableImageAgents,
  withoutImageRowTasks,
} from "./imageGeneration.ts";

const id = ThreadId.make("artist");
const shell = (generatingImage: boolean, status: "running" | "completed") =>
  ({
    id,
    status,
    activityRunStatus: status === "running" ? "running" : null,
    ...(generatingImage ? { generatingImage: true } : {}),
  }) as OrchestrationV2ThreadShell;

describe("nextImageAgentActivities", () => {
  it("holds the image row between images and drops it when the agent takes other work", () => {
    const steps = [
      shell(false, "running"),
      shell(true, "running"),
      shell(false, "running"),
      shell(true, "running"),
      shell(false, "completed"),
      shell(false, "running"),
    ];
    let agents = NO_IMAGE_AGENTS;
    const seen = steps.map((step) => {
      agents = nextImageAgentActivities(agents, [step]);
      return agents.get(id) ?? null;
    });
    expect(seen).toEqual([null, "generating", "working", "generating", "settled", null]);
    expect(nextImageAgentActivities(agents, [shell(false, "running")])).toBe(agents);
  });
});

it("keeps the background work line, and its Stop, for an image agent that has no Stop of its own", () => {
  const latestRunId = RunId.make("run");
  const tasks = [
    { taskId: "task", kind: "subagent" as const, childThreadId: id, runId: latestRunId },
  ];
  const left = (creationSource: "provider" | "mcp") => {
    const artist = {
      ...shell(true, "running"),
      creationSource,
      lineage: { relationshipToParent: "subagent" },
    } as OrchestrationV2ThreadShell;
    const agents = nextImageAgentActivities(NO_IMAGE_AGENTS, [artist]);
    const imageAgents = stoppableImageAgents(agents, [artist]);
    return withoutImageRowTasks({ tasks, imageAgents, latestRunId });
  };
  expect(left("mcp")).toEqual([]);
  expect(left("provider")).toEqual(tasks);
});
