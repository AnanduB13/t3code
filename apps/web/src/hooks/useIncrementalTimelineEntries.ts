import { useLocale, useMessages } from "gt-react";
import { useState } from "react";
import {
  deriveTimelineEntriesFromVisibleTurnItemsWithState,
  type TimelineEntriesInput,
  type TimelineEntriesProjection,
  type TimelineEntry,
} from "../session-logic";

function sameOptionalArray<T>(
  left: ReadonlyArray<T> | undefined,
  right: ReadonlyArray<T> | undefined,
): boolean {
  return left === right || ((left?.length ?? 0) === 0 && (right?.length ?? 0) === 0);
}

function sameOptionalMap<K, V>(
  left: ReadonlyMap<K, V> | undefined,
  right: ReadonlyMap<K, V> | undefined,
): boolean {
  return left === right || ((left?.size ?? 0) === 0 && (right?.size ?? 0) === 0);
}

function sameInput(left: TimelineEntriesInput, right: TimelineEntriesInput): boolean {
  return (
    left.visibleTurnItems === right.visibleTurnItems &&
    sameOptionalArray(left.optimisticMessages, right.optimisticMessages) &&
    sameOptionalArray(left.anchoredMessages, right.anchoredMessages) &&
    sameOptionalMap(left.attachmentUrlById, right.attachmentUrlById) &&
    left.attempts === right.attempts &&
    left.nodes === right.nodes &&
    left.plans === right.plans
  );
}

interface ProjectedTimeline {
  readonly threadKey: string | null;
  readonly locale: string;
  readonly customResolve: TimelineEntriesInput["resolve"];
  readonly projection: TimelineEntriesProjection;
}

// A closure instead of render-time setState: a changed input must not schedule another render.
function createTimelineProjector() {
  let current: ProjectedTimeline | undefined;
  // Require both the snapshot rows and the remembered timeline to stay alive so
  // neither cache extends the lifetime of the other.
  const byRows = new WeakMap<
    TimelineEntriesInput["visibleTurnItems"],
    WeakMap<ReadonlyArray<TimelineEntry>, ProjectedTimeline>
  >();
  return (
    threadKey: string | null,
    locale: string,
    customResolve: TimelineEntriesInput["resolve"],
    input: TimelineEntriesInput,
    remembered: ReadonlyArray<TimelineEntry> | null | undefined,
  ) => {
    if (current?.threadKey !== threadKey) {
      if (current && remembered !== undefined) {
        const { input: before, entries } = current.projection;
        if (
          entries.length > 0 &&
          before.optimisticMessages.length === 0 &&
          (before.anchoredMessages?.length ?? 0) === 0 &&
          (before.attachmentUrlById?.size ?? 0) === 0
        ) {
          byRows.set(before.visibleTurnItems, new WeakMap([[entries, current]]));
        }
      }
      const cached = remembered ? byRows.get(input.visibleTurnItems)?.get(remembered) : undefined;
      current =
        cached && cached.locale === locale && cached.customResolve === customResolve
          ? cached
          : undefined;
    }
    const previous =
      current?.threadKey === threadKey &&
      current.locale === locale &&
      current.customResolve === customResolve
        ? current.projection
        : null;
    if (previous && sameInput(previous.input, input)) return previous.entries;
    const projection = deriveTimelineEntriesFromVisibleTurnItemsWithState(input, previous);
    current = { threadKey, locale, customResolve, projection };
    return projection.entries;
  };
}

/**
 * Timeline entries for a thread, derived from the previous projection so
 * unchanged rows keep their identity and memoized rows skip rendering. A new
 * thread or locale starts from scratch unless `remembered` matches a cached
 * projection of the same rows.
 */
export function useIncrementalTimelineEntries(
  threadKey: string | null,
  timelineInput: TimelineEntriesInput,
  remembered?: ReadonlyArray<TimelineEntry> | null,
): TimelineEntriesProjection["entries"] {
  // Keyed on the locale: without a GTProvider, useMessages() returns a new function every render.
  const locale = useLocale();
  const resolve = useMessages();
  const [project] = useState(createTimelineProjector);
  return project(
    threadKey,
    locale,
    timelineInput.resolve,
    {
      ...timelineInput,
      resolve: timelineInput.resolve ?? resolve,
      locale,
    },
    remembered,
  );
}
