import { msg } from "gt-i18n";
import { PROJECT_VARIABLE_NAME, type ProjectVariableProblem } from "@t3tools/contracts";
import * as Redacted from "effect/Redacted";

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
  readonly plainText: () => string;
  readonly withValue: (index: number, value: Redacted.Redacted<string>) => SecretPaste;
  readonly entries: ReadonlyArray<{
    readonly start: number;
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
      suggested && PROJECT_VARIABLE_NAME.test(suggested)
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
  if (matches.length === 0) {
    const value = text.trim();
    if (
      /^[\w+/.=-]{28,512}$/.test(value) &&
      /[a-z]/.test(value) &&
      /[A-Z]/.test(value) &&
      /\d/.test(value) &&
      new Set(value).size >= 14 &&
      !value.includes("/../")
    ) {
      add(text.indexOf(value), value);
    }
  }
  if (!matches.length) return null;

  const entries: SecretPaste["entries"][number][] = [];
  const indices = new Map<string, number>();
  const parts: Array<string | number> = [];
  let end = 0;
  for (const { start, value, name } of matches.sort(
    (a, b) => a.start - b.start || b.value.length - a.value.length,
  )) {
    if (start < end) continue;
    let index = indices.get(value);
    if (index === undefined) {
      index = entries.length;
      indices.set(value, index);
      entries.push({ start, name, value: Redacted.make(value), mask: maskSecret(value) });
    }
    parts.push(text.slice(end, start), index);
    end = start + value.length;
  }
  parts.push(text.slice(end));
  return makePaste(parts, entries);
}

function maskSecret(value: string) {
  return value.length > 12 && !/[\r\n]/.test(value)
    ? value.slice(0, 3) + "••••••••" + value.slice(-4)
    : "••••••••";
}

// Keep the original match boundaries even when a correction no longer looks like a key.
function makePaste(
  parts: readonly (string | number)[],
  entries: SecretPaste["entries"],
): SecretPaste {
  const render = (replacement: (index: number) => string) =>
    parts.map((part) => (typeof part === "number" ? replacement(part) : part)).join("");
  return {
    entries,
    plainText: () => render((index) => Redacted.value(entries[index]!.value)),
    references: (names) => render((index) => "$" + names[index]),
    withValue: (index, value) =>
      makePaste(
        parts,
        entries.map((entry, i) =>
          i === index ? { ...entry, value, mask: maskSecret(Redacted.value(value)) } : entry,
        ),
      ),
  };
}
