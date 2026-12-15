import type { UsageProviderKind, UsageSource } from "@t3tools/contracts";
import { msg, mSource, part, plural } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";

const SOURCE_LABEL: Record<UsageProviderKind, string> = {
  codex: "Codex",
  claude: "Claude Code",
  grok: "Grok",
  cursor: "Cursor",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  pi: "Pi",
  muse: "Muse",
};

export function describeUsageSources(
  sources: readonly UsageSource[],
  resolve: MessageResolver = mSource,
): string {
  if (sources.length === 0) return resolve(msg("No local CLI histories reported"));
  return sources
    .map((source) => {
      const label = SOURCE_LABEL[source.fingerprint.provider];
      if (source.status === "missing") return resolve(msg`${{ label }} not found`);
      if (source.status === "failed") return resolve(msg`${{ label }} unavailable`);
      const count = source.distinctSessions;
      const sessions = count.toLocaleString();
      return source.status === "partial"
        ? resolve(
            msg`${plural(
              { count },
              {
                one: part`${{ label }} ${{ sessions }} session (partial)`,
                other: part`${{ label }} ${{ sessions }} sessions (partial)`,
              },
            )}`,
          )
        : resolve(
            msg`${plural(
              { count },
              {
                one: part`${{ label }} ${{ sessions }} session`,
                other: part`${{ label }} ${{ sessions }} sessions`,
              },
            )}`,
          );
    })
    .join(" · ");
}
