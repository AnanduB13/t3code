/** The row's new index: it passes a neighbour once it covers more than half of it. */
export function queuedPromptDropIndex(
  heights: ReadonlyArray<number>,
  from: number,
  translation: number,
): number {
  const step = translation < 0 ? -1 : 1;
  let index = from;
  let distance = Math.abs(translation);
  for (;;) {
    const neighbour = heights[index + step];
    if (neighbour === undefined || distance <= neighbour / 2) return index;
    distance -= neighbour;
    index += step;
  }
}

/** Where a row dropped at `to` comes to rest, relative to where it was lifted. */
export function queuedPromptRestOffset(
  heights: ReadonlyArray<number>,
  from: number,
  to: number,
): number {
  const passed = to < from ? heights.slice(to, from) : heights.slice(from + 1, to + 1);
  const distance = passed.reduce((sum, height) => sum + height, 0);
  return to < from ? -distance : distance;
}

/** Keeps the lifted row between the first and last slot. */
export function clampQueuedPromptDrag(
  heights: ReadonlyArray<number>,
  from: number,
  translation: number,
): number {
  return Math.min(
    queuedPromptRestOffset(heights, from, heights.length - 1),
    Math.max(queuedPromptRestOffset(heights, from, 0), translation),
  );
}

/** How far a resting row slides to open the slot the lifted row would drop into. */
export function queuedPromptGapOffset(
  index: number,
  drag: { readonly from: number; readonly to: number; readonly heights: ReadonlyArray<number> },
): number {
  const height = drag.heights[drag.from] ?? 0;
  if (index > drag.from && index <= drag.to) return -height;
  if (index < drag.from && index >= drag.to) return height;
  return 0;
}

export function moveQueuedPrompt<T>(
  items: ReadonlyArray<T>,
  from: number,
  to: number,
): ReadonlyArray<T> {
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
