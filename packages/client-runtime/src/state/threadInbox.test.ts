import { EnvironmentId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createInboxReturnTracker,
  isThreadWorking,
  sortInboxThreadsByReturn,
} from "./threadInbox.ts";
import {
  hasUnseenCompletion,
  hasUnseenStop,
  resolveThreadListStatus,
  resolveThreadListWaitingKind,
  shouldRecedeThreadListRow,
} from "./threadStatus.ts";

const environmentId = EnvironmentId.make("environment-1");

function thread(id: string, working: boolean) {
  return {
    id: ThreadId.make(id),
    environmentId,
    createdAt: "2026-06-01T00:00:00.000Z",
    unsettledAt: null,
    latestRun: null,
    hasActionableProposedPlan: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    interactionMode: "default" as const,
    runtime: working
      ? {
          status: "running" as const,
          activeRunId: null,
          providerInstanceId: ProviderInstanceId.make("codex"),
          providerName: "Codex",
          lastError: null,
          updatedAt: "2026-06-01T00:00:00.000Z",
        }
      : null,
  };
}

describe("createInboxReturnTracker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });
  it("stamps a thread when it stops working, but never on the first observation", () => {
    const tracker = createInboxReturnTracker();
    const first = tracker.observe([thread("a", true), thread("b", false)]);
    expect(first.returnedAt(thread("a", true))).toBeUndefined();
    expect(first.returnedAt(thread("b", false))).toBeUndefined();

    const held = tracker.observe([thread("a", false), thread("b", false)]);
    vi.advanceTimersByTime(2_000);
    const second = tracker.observe([thread("a", false), thread("b", false)]);
    expect(second.returnedAt(thread("a", false))).toBeDefined();
    expect(second.returnedAt(thread("b", false))).toBeUndefined();
    expect(tracker.returnedAt(thread("a", false))).toBe(second.returnedAt(thread("a", false)));
    // An earlier observation keeps its answer, so lists built from it stay valid.
    expect(held.isWorking(thread("a", false))).toBe(true);
    expect(held.returnedAt(thread("a", false))).toBeUndefined();
  });

  it("holds only placement, then expires and notifies without another shell event", () => {
    const tracker = createInboxReturnTracker();
    const notify = vi.fn();
    const unsubscribe = tracker.subscribe(notify);
    tracker.observe([thread("a", true)]);
    tracker.observe([thread("a", false)]);
    expect(isThreadWorking(thread("a", false))).toBe(false);
    expect(tracker.isWorking(thread("a", false))).toBe(true);
    vi.advanceTimersByTime(1_999);
    tracker.observe([thread("a", false)]);
    expect(tracker.isWorking(thread("a", false))).toBe(true);
    expect(tracker.returnedAt(thread("a", false))).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(tracker.isWorking(thread("a", false))).toBe(false);
    expect(tracker.returnedAt(thread("a", false))).toBe(12_000);
    expect(notify).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("cancels a transient return on resume and grants a fresh grace after the next finish", () => {
    const tracker = createInboxReturnTracker();
    tracker.observe([thread("a", false)]);
    expect(tracker.isWorking(thread("a", false))).toBe(false);
    tracker.observe([thread("a", true)]);
    expect(tracker.isWorking(thread("a", true))).toBe(true);
    tracker.observe([thread("a", false)]);
    vi.advanceTimersByTime(1_500);
    tracker.observe([thread("a", true)]);
    vi.advanceTimersByTime(1_000);
    expect(tracker.returnedAt(thread("a", true))).toBeUndefined();
    tracker.observe([thread("a", false)]);
    vi.advanceTimersByTime(1_999);
    expect(tracker.isWorking(thread("a", false))).toBe(true);
    vi.advanceTimersByTime(1);
    expect(tracker.returnedAt(thread("a", false))).toBe(14_500);
  });

  it.each([{ hasPendingApprovals: true }, { pinnedAt: "2026-06-01T00:00:01Z" }])(
    "ends a grace immediately for attention or manual placement: %j",
    (change) => {
      const tracker = createInboxReturnTracker();
      tracker.observe([thread("a", true)]);
      tracker.observe([thread("a", false)]);
      tracker.observe([{ ...thread("a", false), ...change }]);
      expect(tracker.isWorking(thread("a", false))).toBe(false);
      expect(tracker.returnedAt(thread("a", false))).toBe(10_000);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("stamps stable returns without changing user-authored inbox order", () => {
    const tracker = createInboxReturnTracker();
    const a = {
      ...thread("a", false),
      createdAt: "1970-01-01T00:00:00Z",
      latestUserAuthoredMessageAt: "1970-01-01T00:00:08Z",
    };
    const b = {
      ...thread("b", false),
      createdAt: "1970-01-01T00:00:00Z",
      latestUserAuthoredMessageAt: "1970-01-01T00:00:07Z",
    };
    tracker.observe([thread("a", true), thread("b", true)]);
    tracker.observe([a, thread("b", true)]);
    vi.advanceTimersByTime(500);
    tracker.observe([a, b]);
    vi.advanceTimersByTime(1_500);
    expect(tracker.returnedAt(a)).toBe(12_000);
    expect(tracker.returnedAt(b)).toBeUndefined();
    vi.advanceTimersByTime(500);
    expect(sortInboxThreadsByReturn([a, b], tracker.returnedAt).map((entry) => entry.id)).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("resolveThreadListStatus", () => {
  const runtime = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: "2026-03-09T10:00:00.000Z",
  };
  const idle = { hasPendingApprovals: false, hasPendingUserInput: false, runtime: null };

  it("prioritizes awaiting input over a running runtime, below approval", () => {
    expect(
      resolveThreadListStatus({
        ...idle,
        hasPendingUserInput: true,
        runtime,
        blockedOnThreadWait: true,
      }),
    ).toBe("input");
    expect(
      resolveThreadListStatus({
        ...idle,
        hasPendingApprovals: true,
        hasPendingUserInput: true,
        blockedOnThreadWait: true,
        runtime,
      }),
    ).toBe("approval");
  });

  it("reports worktree setup as preparing, and failed only while the latest run failed", () => {
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "preparing" as const },
      }),
    ).toBe("preparing");
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "failed" as const, lastError: "boom" },
      }),
    ).toBe("failed");
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "completed" as const, lastError: "persisted" },
      }),
    ).toBe("ready");
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "idle" as const, lastError: "persisted" },
      }),
    ).toBe("waiting");
  });
});

describe("thread list row rules", () => {
  const run = (status: "completed" | "failed" | "interrupted" | "cancelled") => ({
    runId: RunId.make("run-1"),
    status,
    requestedAt: "2026-03-09T10:00:00.000Z",
    startedAt: "2026-03-09T10:00:00.000Z",
    completedAt: "2026-03-09T10:05:00.000Z",
    assistantMessageId: null,
  });
  const visitedBefore = "2026-03-09T10:04:00.000Z";
  const visitedAfter = "2026-03-09T10:06:00.000Z";

  it("marks only a completed run unseen, never a failed or stopped one", () => {
    expect(hasUnseenCompletion({ latestRun: run("completed"), lastVisitedAt: visitedBefore })).toBe(
      true,
    );
    expect(hasUnseenCompletion({ latestRun: run("completed"), lastVisitedAt: visitedAfter })).toBe(
      false,
    );
    for (const status of ["failed", "interrupted", "cancelled"] as const) {
      expect(hasUnseenCompletion({ latestRun: run(status), lastVisitedAt: visitedBefore })).toBe(
        false,
      );
    }
  });

  it.each(["interrupted", "cancelled"] as const)(
    "labels a %s run stopped until the user looks",
    (status) => {
      expect(hasUnseenStop({ latestRun: run(status), lastVisitedAt: visitedBefore })).toBe(true);
      expect(hasUnseenStop({ latestRun: run(status), lastVisitedAt: visitedAfter })).toBe(false);
      expect(hasUnseenStop({ latestRun: run(status), lastVisitedAt: undefined })).toBe(false);
      expect(hasUnseenStop({ latestRun: run("completed"), lastVisitedAt: visitedBefore })).toBe(
        false,
      );
    },
  );

  it("keeps a read thread awaiting approval or input prominent, and an unseen stop too", () => {
    const read = { isUnread: false, isWoke: false, isActive: false, isSelected: false };
    expect(shouldRecedeThreadListRow({ ...read, status: "approval" })).toBe(false);
    expect(shouldRecedeThreadListRow({ ...read, status: "input" })).toBe(false);
    expect(shouldRecedeThreadListRow({ ...read, status: "ready" })).toBe(true);
    expect(shouldRecedeThreadListRow({ ...read, status: "ready", isUnseenStop: true })).toBe(false);
  });

  it("names usage-limit failures limited and what a waiting thread is parked on", () => {
    const runtime = {
      status: "failed" as const,
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: "Codex",
      lastError: "limit",
      lastErrorClass: "usage_limit" as const,
      updatedAt: "2026-03-09T10:00:00.000Z",
    };
    expect(
      resolveThreadListStatus({ hasPendingApprovals: false, hasPendingUserInput: false, runtime }),
    ).toBe("limited");
    const idle = { ...runtime, status: "idle" as const, lastErrorClass: null };
    const monitor = { taskId: "watch", kind: "monitor" as const };
    const shell = { taskId: "build", kind: "background_task" as const };
    const command = { taskId: "dev", kind: "command" as const };
    expect(
      resolveThreadListWaitingKind({ runtime: idle, pendingBackgroundTasks: [monitor, command] }),
    ).toBe("monitoring");
    expect(
      resolveThreadListWaitingKind({ runtime: idle, pendingBackgroundTasks: [monitor, shell] }),
    ).toBe("background");
    expect(resolveThreadListWaitingKind({ runtime: idle, pendingBackgroundTasks: [command] })).toBe(
      null,
    );
  });
});
