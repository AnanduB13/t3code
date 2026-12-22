import { msg } from "gt-i18n";
import { PROJECT_VARIABLE_NAME, type ProjectVariableProblem } from "@t3tools/contracts";
import * as Redacted from "effect/Redacted";
import { detectPastedSecrets } from "./secretRequest.ts";

const prefixes: ReadonlyArray<readonly [string, string]> = [
  ["sk-or-", "OPENROUTER_API_KEY"],
  ["sk-ant-", "ANTHROPIC_API_KEY"],
  ["sk-", "OPENAI_API_KEY"],
  ["sk_", "STRIPE_SECRET_KEY"],
  ["rk_", "STRIPE_RESTRICTED_KEY"],
  ["gh", "GITHUB_TOKEN"],
  ["glpat-", "GITLAB_TOKEN"],
  ["gsk_", "GROQ_API_KEY"],
  ["AIza", "GOOGLE_API_KEY"],
  ["xox", "SLACK_TOKEN"],
  ["npm_", "NPM_TOKEN"],
  ["hf_", "HF_TOKEN"],
  ["AKIA", "AWS_ACCESS_KEY"],
  ["eyJ", "ACCESS_TOKEN"],
  ["-----BEGIN", "PRIVATE_KEY"],
];
const known =
  /-----BEGIN ([A-Z ]{0,32}PRIVATE KEY)-----[\s\S]+?-----END \1-----|\b(?:(?:sk-|[sr]k_(?:live|test)_|gh[pousr]_|github_pat_|glpat-|gsk_|AIza|xox[baprs]-|npm_|hf_|AKIA)[A-Za-z0-9_-]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})/g;
const assigned =
  /\b((?:[a-z_][\w-]{0,110})?(?:api[_ -]?key|[_-]key|token|secret|password|passwd|credentials|dsn|database_url))["']?\s*[:=]\s*(?:Bearer[ \t]+)?(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s,;"'\x60]+))|\bBearer[ \t]+([\w.+/~=-]{8,})|\b([a-z][\w+.-]{1,20}:\/\/[^\s/:@]+:[^\s/@]+@[^\s"']+)/gi;

export interface SecretPaste {
  readonly occurrences: ReadonlyArray<{
    readonly start: number;
    readonly end: number;
    readonly index: number;
  }>;
  readonly entries: ReadonlyArray<{
    readonly name: string;
    readonly value: Redacted.Redacted<string>;
    readonly mask: string;
  }>;
  readonly references: (names: readonly string[]) => string;
}

export function secretSaveProblem(problem: ProjectVariableProblem) {
  switch (problem) {
    case "not-ignored":
      return msg("Git must ignore .env.local and leave it untracked.");
    case "unsafe-file":
      return msg("Cannot safely append to .env.local. Check the file and permissions.");
    case "invalid-value":
      return msg("This value needs encrypted storage. Change it in Project Settings.");
    case "settings-changed":
      return msg("Storage changed. Refresh and try again.");
  }
}

export function variableNameError(names: readonly string[]) {
  if (names.length > 32) return msg("Store up to 32 variables at a time.");
  if (names.some((name) => name.length > 128 || !PROJECT_VARIABLE_NAME.test(name))) {
    return msg("Use uppercase names like API_KEY, APP_TOKEN, APP_SECRET or DB_PASSWORD.");
  }
  return new Set(names).size === names.length
    ? null
    : msg("Use a different name for each variable.");
}

/** Run before the clipboard can become either draft text or an uploaded file. */
export function detectSecretPaste(text: string): SecretPaste | null {
  const matches: Array<{ start: number; value: string; name: string }> = [];
  const add = (start: number, value: string, suggested?: string) => {
    if (
      /^(?:\$(?:\w+|\{\w+\})$|<[^>]+>$|\{\{|process\.env\.|import\.meta\.env\.|\*+$|x+$|null$|undefined$)/i.test(
        value,
      )
    )
      return;
    const name =
      suggested && suggested.length <= 64 && PROJECT_VARIABLE_NAME.test(suggested)
        ? suggested
        : (prefixes.find(([prefix]) => value.startsWith(prefix))?.[1] ?? "API_KEY");
    matches.push({ start, value, name });
  };
  for (const match of text.matchAll(assigned)) {
    const value = match[2] ?? match[3] ?? match[4] ?? match[5] ?? match[6];
    if (!value || value.length < 4) continue;
    add(
      match.index + match[0].lastIndexOf(value),
      value,
      match[1]?.replace(/[- ]/g, "_").toUpperCase() ?? (match[5] ? "ACCESS_TOKEN" : "DATABASE_URL"),
    );
  }
  // An assigned credential may also occur without its label elsewhere in the paste.
  const searched = new Set<string>();
  for (const { start, value, name } of matches.slice()) {
    if (searched.size >= 32) break;
    if (value.length < 8 || searched.has(value)) continue;
    searched.add(value);
    for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + value.length)) {
      if (at !== start) matches.push({ start: at, value, name });
    }
  }
  for (const match of text.matchAll(known)) add(match.index, match[0]);
  // Check each standalone token even if another line already matched a known prefix.
  // Allow trailing base64 padding without swallowing the name in NAME=value.
  for (const match of text.matchAll(/^[ \t]*([\w+/.-]{28,512}={0,2})[ \t]*$/gm)) {
    const value = match[1]!;
    if (
      /[a-z]/.test(value) &&
      /[A-Z]/.test(value) &&
      /\d/.test(value) &&
      new Set(value).size >= 14 &&
      !value.includes("/../")
    ) {
      add(match.index + match[0].indexOf(value), value);
    }
  }
  if (!matches.length) return null;

  const entries: SecretPaste["entries"][number][] = [];
  const indices = new Map<string, number>();
  const occurrences: SecretPaste["occurrences"][number][] = [];
  let end = 0;
  for (const { start, value, name } of matches.sort(
    (a, b) => a.start - b.start || b.value.length - a.value.length,
  )) {
    if (start < end) continue;
    let index = indices.get(value);
    if (index === undefined) {
      index = entries.length;
      indices.set(value, index);
      entries.push({ name, value: Redacted.make(value), mask: maskSecret(value) });
    }
    end = start + value.length;
    occurrences.push({ start, end, index });
  }
  return {
    entries,
    occurrences,
    references: (names) => {
      let cursor = 0;
      let result = "";
      for (const { start, end, index } of occurrences) {
        result += text.slice(cursor, start) + "$" + names[index];
        cursor = end;
      }
      return result + text.slice(cursor);
    },
  };
}

/**
 * Every key in a paste, for a message box: known API key formats first, so they keep their own
 * names, then passwords, tokens, connection strings and private keys in the rest. `text` is what
 * may enter the draft; a secret's own `text` is what pasting it as is puts back.
 */
export function detectComposerSecrets(text: string, formatted = text) {
  const known = detectPastedSecrets(text, formatted);
  const rest = known?.text ?? formatted;
  const paste = detectSecretPaste(rest);
  if (!paste) return known;
  const found = paste.entries.map(({ name, value }) => {
    const raw = Redacted.value(value);
    return { name, value: raw, text: raw };
  });
  let cursor = 0;
  let remaining = "";
  for (const { start, end, index } of paste.occurrences) {
    const before = rest.slice(cursor, start);
    const lineStart = cursor + before.lastIndexOf("\n") + 1;
    const prefix = rest.slice(lineStart, start);
    const suffix = /^(["']?[ \t]*)(?:\r?\n|$)/.exec(rest.slice(end));
    // A standalone assignment leaves with its key, including its original quoting.
    if (
      (lineStart === 0 || rest[lineStart - 1] === "\n") &&
      /^[ \t]*(?:export[ \t]+)?(?:[\w.-]+[ \t]*[:=][ \t]*["']?)?$/.test(prefix) &&
      suffix
    ) {
      const secret = found[index]!;
      secret.text = prefix + secret.value + suffix[1]!;
      remaining += rest.slice(cursor, lineStart);
      cursor = end + suffix[0].length;
    } else {
      remaining += before;
      cursor = end;
    }
  }
  remaining += rest.slice(cursor);
  const secrets = known?.secrets ?? [];
  return {
    // A known key repeated in the prose around it is one key.
    secrets: [
      ...secrets,
      ...found.filter((secret) => !secrets.some((key) => key.value === secret.value)),
    ],
    text: remaining.trim() ? remaining : "",
  };
}

export function maskSecret(value: string) {
  return value.length > 12 && !/[\r\n]/.test(value)
    ? value.slice(0, 3) + "••••••••" + value.slice(-4)
    : "••••••••";
}
