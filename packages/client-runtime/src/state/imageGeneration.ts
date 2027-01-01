import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { isOrchestrationV2WorkActive, isProviderNativeSubagentThread } from "@t3tools/contracts";
import { generatedImagePaths } from "@t3tools/shared/generatedImageMarkdown";
import { isImageGenerationItem } from "@t3tools/shared/imageGeneration";
import { mSource, msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";
import * as Predicate from "effect/Predicate";

import { isSubagentShellActive } from "./threadSubagents.ts";

/**
 * What a subagent that generates images is doing. `working` is the time between or after its
 * images, so its row does not turn back into a plain agent row. `settled`: that work ended.
 */
export type ImageAgentActivity = "generating" | "working" | "settled";

function nextImageAgentActivity(
  previous: ImageAgentActivity | null,
  shell: Pick<OrchestrationV2ThreadShell, "generatingImage" | "activityRunStatus" | "status">,
): ImageAgentActivity | null {
  if (shell.generatingImage === true) return "generating";
  if (previous === null) return null;
  if (!isSubagentShellActive(shell)) return "settled";
  // A follow-up task on the same thread may have nothing to do with images.
  return previous === "settled" ? null : "working";
}

/** The subagents of one thread that generate images, by child thread. */
export type ImageAgentActivities = ReadonlyMap<ThreadId, ImageAgentActivity>;

export const NO_IMAGE_AGENTS: ImageAgentActivities = new Map();

/** Returns `previous` while nothing changed, so rows and lists reading it skip a render. */
export function nextImageAgentActivities(
  previous: ImageAgentActivities,
  shells: ReadonlyArray<OrchestrationV2ThreadShell>,
): ImageAgentActivities {
  const next = new Map<ThreadId, ImageAgentActivity>();
  let changed = false;
  for (const shell of shells) {
    const before = previous.get(shell.id) ?? null;
    const activity = nextImageAgentActivity(before, shell);
    if (activity !== before) changed = true;
    if (activity !== null) next.set(shell.id, activity);
  }
  if (!changed && next.size === previous.size) return previous;
  return next.size === 0 ? NO_IMAGE_AGENTS : next;
}

/**
 * The image agents whose rows can stop them. A provider's own subagent ends only with the
 * thread's background work, so its task keeps the line that offers that Stop.
 */
export function stoppableImageAgents(
  agents: ImageAgentActivities,
  shells: ReadonlyArray<OrchestrationV2ThreadShell>,
): ImageAgentActivities {
  const native = new Set(shells.filter(isProviderNativeSubagentThread).map((shell) => shell.id));
  const stoppable = [...agents].filter(([id]) => !native.has(id));
  return stoppable.length === agents.size ? agents : new Map(stoppable);
}

export interface ImageGenerationView {
  readonly status: "generating" | "working" | "ready" | "failed" | "stopped";
  /** Finished images, oldest first. */
  readonly paths: ReadonlyArray<string>;
  /** Images the row stands for, with those still being generated. */
  readonly count: number;
}

const NO_PATHS: ReadonlyArray<string> = [];

/** Images a finished subagent left behind. A shortened `result` can no longer name them itself. */
export function subagentImagePaths(
  agent: Pick<OrchestrationV2Subagent, "generatedImagePaths" | "result" | "status">,
): ReadonlyArray<string> {
  if (isOrchestrationV2WorkActive(agent.status) || agent.status === "failed") return NO_PATHS;
  return agent.generatedImagePaths ?? generatedImagePaths(agent.result ?? "");
}

/** The image row that replaces a subagent's row, or null to keep the plain one. */
export function subagentImageView(
  agent: Parameters<typeof subagentImagePaths>[0],
  activity: ImageAgentActivity | null,
): ImageGenerationView | null {
  // A failure, or a question only the plain row can point to.
  if (agent.status === "failed" || agent.status === "waiting") return null;
  if (isOrchestrationV2WorkActive(agent.status)) {
    if (activity === null) return null;
    return {
      status: activity === "generating" ? "generating" : "working",
      paths: NO_PATHS,
      count: 1,
    };
  }
  const paths = subagentImagePaths(agent);
  return paths.length === 0 ? null : { status: "ready", paths, count: paths.length };
}

function savedImagePath(item: OrchestrationV2TurnItem): string | null {
  if (item.type !== "dynamic_tool" || item.status !== "completed") return null;
  const path = Predicate.isObject(item.output) ? item.output.savedPath : undefined;
  return typeof path === "string" && path.trim() !== "" ? path : null;
}

/** One row for the images a thread generated itself, one after another. */
export function imageItemsView(items: ReadonlyArray<OrchestrationV2TurnItem>): ImageGenerationView {
  const paths = [...new Set(items.flatMap((item) => savedImagePath(item) ?? []))];
  const generating = items.filter((item) => isOrchestrationV2WorkActive(item.status)).length;
  if (generating > 0) return { status: "generating", paths, count: paths.length + generating };
  if (paths.length > 0) return { status: "ready", paths, count: paths.length };
  const failed = items.some((item) => item.status === "failed");
  const stopped = items.some(
    (item) => item.status === "cancelled" || item.status === "interrupted",
  );
  return { status: failed ? "failed" : stopped ? "stopped" : "ready", paths, count: items.length };
}

/** What an image was asked to show, for its row's title. */
export function imageItemPrompt(item: OrchestrationV2TurnItem): string | null {
  if (item.type !== "dynamic_tool" || !isImageGenerationItem(item)) return null;
  const prompt = Predicate.isObject(item.input) ? item.input.prompt : undefined;
  const text = typeof prompt === "string" ? prompt.replace(/\s+/gu, " ").trim() : "";
  return text === "" ? null : text;
}

export function imageGenerationLabel(
  view: Pick<ImageGenerationView, "status" | "count">,
  resolve: M = mSource,
): string {
  const { count } = view;
  switch (view.status) {
    case "generating":
      return resolve(
        msg`${plural({ count }, { one: part`Creating image`, other: part`Creating ${{ count }} images` })}`,
      );
    case "working":
      return resolve(msg({ context: "agent status" })`Working`);
    case "ready":
      return resolve(
        msg`${plural({ count }, { one: part`Image ready`, other: part`${{ count }} images` })}`,
      );
    case "failed":
      return resolve(msg("Could not create image"));
    case "stopped":
      return resolve(msg({ context: "agent status" })`Stopped`);
  }
}

/**
 * Drops the pending tasks of `stoppableImageAgents` that the latest run already shows as image
 * rows, which carry the same timer and Stop. An earlier run's row can be off screen, so its task stays listed.
 */
export function withoutImageRowTasks(input: {
  readonly tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
  readonly imageAgents: ImageAgentActivities;
  readonly latestRunId: RunId | null;
}): ReadonlyArray<OrchestrationV2PendingBackgroundTask> {
  const { tasks, imageAgents, latestRunId } = input;
  if (imageAgents.size === 0) return tasks;
  const kept = tasks.filter(
    (task) =>
      task.kind !== "subagent" ||
      task.childThreadId === undefined ||
      !imageAgents.has(task.childThreadId) ||
      (task.runId !== undefined && task.runId !== latestRunId),
  );
  return kept.length === tasks.length ? tasks : kept;
}
