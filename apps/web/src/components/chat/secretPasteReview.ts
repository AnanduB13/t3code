import type { ComposerContextClipboardFragment, ProjectId } from "@t3tools/contracts";
import type { SecretPaste } from "@t3tools/client-runtime/text-paste";

export interface SecretPasteReview {
  id: string;
  detected: SecretPaste;
  fragment: ComposerContextClipboardFragment | null;
  names: string[];
  projectId: ProjectId | null | undefined;
  selection: { start: number; end: number };
  bypassAutoAttachment: boolean;
  target: string;
  prompt: string;
  insertedBefore?: boolean;
  insertedAfter?: boolean;
  saving: boolean;
  error: string | null;
  editing: number | null;
  revealed: boolean;
}

export function queueSecretPaste(
  pending: SecretPasteReview[],
  paste: Omit<SecretPasteReview, "names" | "saving" | "error" | "editing" | "revealed">,
): SecretPasteReview[] {
  const used = new Set(pending.flatMap((row) => row.names));
  const names = paste.detected.entries.map(({ name }) => {
    let candidate = name;
    for (let n = 2; used.has(candidate); n++) {
      // Credential names must end in KEY, TOKEN, DATABASE_URL, etc.
      const split = name.endsWith("DATABASE_URL")
        ? name.length - "DATABASE_URL".length
        : name.lastIndexOf("_") + 1;
      candidate = (name.slice(0, split) || "ALT_") + n + "_" + name.slice(split);
    }
    used.add(candidate);
    return candidate;
  });
  return [
    { ...paste, names, saving: false, error: null, editing: null, revealed: false },
    ...pending.map((row) => (row.revealed ? { ...row, revealed: false } : row)),
  ];
}

// Keep the original paste order even when the newest row is saved first.
export function finishSecretReview(
  pending: SecretPasteReview[],
  id: string,
  nextPrompt?: string,
): SecretPasteReview[] {
  const index = pending.findIndex((row) => row.id === id);
  const completed = pending[index];
  if (!completed) return pending;
  const { start, end } = completed.selection;
  return pending.flatMap((row, position) => {
    if (row.id === id) return [];
    if (nextPrompt === undefined || row.prompt !== completed.prompt) return [row];
    const delta = nextPrompt.length - completed.prompt.length;
    const selection = row.selection;
    if (selection.start === start && selection.end === end) {
      const cursor = position < index ? end + delta : start;
      return [
        {
          ...row,
          prompt: nextPrompt,
          insertedBefore: position < index || row.insertedBefore === true,
          insertedAfter: position > index || row.insertedAfter === true,
          selection: { start: cursor, end: cursor },
        },
      ];
    }
    if (selection.end <= start) return [{ ...row, prompt: nextPrompt }];
    if (selection.start >= end)
      return [
        {
          ...row,
          prompt: nextPrompt,
          selection: { start: selection.start + delta, end: selection.end + delta },
        },
      ];
    // Overlapping selections can no longer replace their original text safely.
    return [row];
  });
}

export function secretPasteText(row: SecretPasteReview, store: boolean) {
  const text = store ? row.detected.references(row.names) : row.detected.plainText();
  const { start, end } = row.selection;
  // A name next to a saved reference would become part of that variable.
  const adjacentBefore =
    store && /\$[A-Z][A-Z0-9_]*$/.test(row.prompt.slice(0, start)) && /^[\w$]/.test(text);
  const adjacentAfter =
    store && /\$[A-Z][A-Z0-9_]*$/.test(text) && /^[\w$]/.test(row.prompt.slice(end));
  const before =
    (row.insertedBefore || adjacentBefore) &&
    start > 0 &&
    !/\s/.test(row.prompt[start - 1]!) &&
    !/^\s/.test(text);
  const after =
    (row.insertedAfter || adjacentAfter) &&
    end < row.prompt.length &&
    !/\s/.test(row.prompt[end]!) &&
    !/\s$/.test(text);
  return (before ? " " : "") + text + (after ? " " : "");
}
