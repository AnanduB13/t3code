import type { ComputerUseElement } from "@t3tools/contracts";

export interface ComputerUseTargetQuery {
  readonly target: string;
  readonly role?: string | undefined;
}

export interface ComputerUseTargetMatch {
  /** The element to act on: the matched element or its nearest interactive ancestor. */
  readonly element: ComputerUseElement;
  readonly score: number;
}

const normalize = (value: string) =>
  value.normalize("NFKC").toLocaleLowerCase().replaceAll(/\s+/g, " ").trim();

const roleName = (element: ComputerUseElement) =>
  `${element.role ?? ""} ${element.subRole ?? ""}`
    .replaceAll(/\bAX/g, "")
    .replaceAll(/[^a-zA-Z ]/g, "")
    .toLocaleLowerCase();

const TEXT_INPUT_ROLES = ["textfield", "textarea", "searchfield", "combobox", "textbox"];
const ROLE_ALIASES: Record<string, readonly string[]> = {
  field: TEXT_INPUT_ROLES,
  input: TEXT_INPUT_ROLES,
  textfield: TEXT_INPUT_ROLES,
  textbox: TEXT_INPUT_ROLES,
  search: ["searchfield", "textfield", "combobox"],
  searchfield: ["searchfield", "textfield", "combobox"],
  menu: ["menuitem", "menubutton", "popupbutton", "menu"],
  dropdown: ["popupbutton", "combobox", "menubutton"],
  toggle: ["checkbox", "switch"],
};

const matchesRole = (element: ComputerUseElement, role: string) => {
  const wanted = normalize(role).replaceAll(/[^a-z]/g, "");
  if (!wanted) return true;
  const actual = roleName(element).replaceAll(" ", "");
  return (ROLE_ALIASES[wanted] ?? [wanted]).some((candidate) => actual.includes(candidate));
};

const textScore = (value: string | undefined, query: string) => {
  if (!value) return 0;
  const text = normalize(value);
  if (!text) return 0;
  if (text === query) return 100;
  if (text.startsWith(query)) return 70;
  const index = text.indexOf(query);
  if (index < 0) return 0;
  return /[\p{L}\p{N}]/u.test(text[index - 1] ?? "") ? 50 : 60;
};

const hasBounds = (element: ComputerUseElement) =>
  element.x !== undefined &&
  element.y !== undefined &&
  (element.width ?? 0) > 0 &&
  (element.height ?? 0) > 0;

const interactiveAncestor = (
  elements: readonly ComputerUseElement[],
  element: ComputerUseElement,
): ComputerUseElement | undefined => {
  let current = element;
  for (let level = 0; level < 3 && current.parentIndex !== undefined; level += 1) {
    const parent = elements[current.parentIndex];
    if (!parent) return undefined;
    if (parent.interactive && parent.enabled !== false && hasBounds(parent)) return parent;
    current = parent;
  }
  return undefined;
};

const center = (element: ComputerUseElement) => ({
  x: element.x! + element.width! / 2,
  y: element.y! + element.height! / 2,
});
const contains = (element: ComputerUseElement, point: { x: number; y: number }) =>
  point.x >= element.x! &&
  point.y >= element.y! &&
  point.x <= element.x! + element.width! &&
  point.y <= element.y! + element.height!;

/** Ranks visible, enabled elements whose label or value matches the query, best first. */
export const findTargetCandidates = (
  elements: readonly ComputerUseElement[],
  query: ComputerUseTargetQuery,
): ComputerUseTargetMatch[] => {
  const text = normalize(query.target);
  if (!text) return [];
  const best = new Map<number, ComputerUseTargetMatch>();
  for (const element of elements) {
    if (element.enabled === false || !hasBounds(element)) continue;
    const score = Math.max(textScore(element.label, text) + 5, textScore(element.value, text));
    if (score <= 5) continue;
    const ancestor = element.interactive ? undefined : interactiveAncestor(elements, element);
    const resolved = ancestor ?? element;
    if (query.role && !matchesRole(resolved, query.role)) continue;
    const total = score + (element.interactive ? 20 : ancestor ? 15 : 0);
    const previous = best.get(resolved.index);
    if (!previous || previous.score < total) {
      best.set(resolved.index, { element: resolved, score: total });
    }
  }
  return [...best.values()].sort(
    (left, right) => right.score - left.score || left.element.index - right.element.index,
  );
};

const describeCandidate = (element: ComputerUseElement) =>
  `[${element.index}] ${roleName(element).trim() || "element"}${element.label ? ` "${element.label}"` : ""}${element.value ? ` value="${element.value.slice(0, 60)}"` : ""}`;

/**
 * Picks the single element a step means. Ties are allowed only when every tied
 * element covers the same point, such as a label inside its own button.
 */
export const resolveTarget = (
  elements: readonly ComputerUseElement[],
  query: ComputerUseTargetQuery,
): ComputerUseElement => {
  const candidates = findTargetCandidates(elements, query);
  const [first] = candidates;
  const roleNote = query.role ? ` with role ${JSON.stringify(query.role)}` : "";
  if (!first) {
    throw new Error(
      `No visible enabled element matches ${JSON.stringify(query.target)}${roleNote}.`,
    );
  }
  const tied = candidates.filter((candidate) => candidate.score === first.score);
  if (tied.length === 1) return first.element;
  const smallest = tied.reduce((left, right) =>
    left.element.width! * left.element.height! <= right.element.width! * right.element.height!
      ? left
      : right,
  ).element;
  const point = center(smallest);
  if (tied.every(({ element }) => contains(element, point))) return smallest;
  throw new Error(
    `${tied.length} elements match ${JSON.stringify(query.target)}${roleNote}: ${tied
      .slice(0, 5)
      .map(({ element }) => describeCandidate(element))
      .join("; ")}. Add role, use more exact text, or click by elementIndex from the snapshot.`,
  );
};

export const targetPoint = center;

const COMPACT_VALUE_LIMIT = 160;
const compactText = (value: string) =>
  value.length <= COMPACT_VALUE_LIMIT ? value : `${value.slice(0, COMPACT_VALUE_LIMIT - 1)}…`;

/**
 * A token-lean tree for text-only observations: controls and readable text only,
 * no rectangles. Indices match the full element list for elementIndex actions.
 */
export const describeCompactTree = (
  elements: readonly ComputerUseElement[],
  maximumCharacters = 8_000,
): string => {
  const lines: string[] = [];
  let length = 0;
  let omitted = 0;
  for (const element of elements) {
    const readable = element.label || element.value || element.selectedText;
    if (!element.interactive && !readable && !element.focused) continue;
    if (!hasBounds(element) && !element.focused) continue;
    const state = [
      element.focused ? "focused" : null,
      element.enabled === false ? "disabled" : null,
    ].filter((value) => value !== null);
    const line = `${" ".repeat(Math.min(element.depth, 8))}[${element.index}] ${roleName(element).trim() || "element"}${element.label ? ` ${JSON.stringify(compactText(element.label))}` : ""}${element.value && element.value !== element.label ? ` value=${JSON.stringify(compactText(element.value))}` : ""}${state.length > 0 ? ` (${state.join(",")})` : ""}`;
    if (length + line.length + 1 > maximumCharacters) {
      omitted += 1;
      continue;
    }
    lines.push(line);
    length += line.length + 1;
  }
  if (omitted > 0) {
    lines.push(
      `… ${omitted} more elements omitted. Use observe="screenshot" or computer_get_app_state for the full tree.`,
    );
  }
  return lines.join("\n");
};
