import { detectSecretPaste } from "@t3tools/client-runtime/text-paste";
import * as Redacted from "effect/Redacted";

export interface PendingKey {
  readonly id: string;
  readonly name: string;
  readonly value: Redacted.Redacted<string>;
  readonly prefix: string;
  readonly suffix: string;
}

/** Only the non-secret lines may enter the editor, its undo history or the draft store. */
export function splitSecretPaste(text: string, nextId: () => string) {
  const paste = detectSecretPaste(text);
  if (!paste) return null;
  const keys = paste.entries.map(({ name, value }) => ({
    id: nextId(),
    name,
    value,
    prefix: "",
    suffix: "",
  }));
  let cursor = 0;
  let remaining = "";
  for (const { start, end, index } of paste.occurrences) {
    const before = text.slice(cursor, start);
    const lineStart = cursor + before.lastIndexOf("\n") + 1;
    const prefix = text.slice(lineStart, start);
    const suffix = /^(["']?[ \t]*)(?:\r?\n|$)/.exec(text.slice(end));
    // A standalone assignment travels with its chip, including its original quoting.
    if (
      (lineStart === 0 || text[lineStart - 1] === "\n") &&
      /^[ \t]*(?:export[ \t]+)?(?:[\w.-]+[ \t]*[:=][ \t]*["']?)?$/.test(prefix) &&
      suffix
    ) {
      const key = keys[index]!;
      key.prefix = prefix;
      key.suffix = suffix[1]!;
      remaining += text.slice(cursor, lineStart);
      cursor = end + suffix[0].length;
    } else {
      remaining += before;
      cursor = end;
    }
  }
  remaining += text.slice(cursor);
  return { keys, text: remaining.trim() ? remaining : "" };
}

export function plainKeyText(key: PendingKey) {
  return key.prefix + Redacted.value(key.value) + key.suffix;
}

export function replacePendingKey(keys: readonly PendingKey[], item: PendingKey) {
  return keys.filter((key) => key === item || key.name !== item.name);
}
