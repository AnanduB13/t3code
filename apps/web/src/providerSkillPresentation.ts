import type { ServerProviderSkill } from "@t3tools/contracts";
import { msg, mSource } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";

function titleCaseWords(value: string): string {
  return value
    .split(/[\s:_-]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(" ");
}

export function formatProviderSkillDisplayName(
  skill: Pick<ServerProviderSkill, "name" | "displayName">,
): string {
  return skill.displayName?.trim() || titleCaseWords(skill.name);
}

export function formatProviderSkillInstallSource(
  skill: Pick<ServerProviderSkill, "path" | "scope">,
  resolve: MessageResolver = mSource,
): string | null {
  const normalizedPath = skill.path.replaceAll("\\", "/");
  if (normalizedPath.includes("/.codex/plugins/") || normalizedPath.includes("/.agents/plugins/")) {
    return resolve(msg({ context: "skill install source" })`App`);
  }

  const scope = skill.scope?.trim().toLowerCase();
  if (scope === "system") return resolve(msg({ context: "skill install source" })`System`);
  if (scope === "project" || scope === "workspace" || scope === "local") {
    return resolve(msg({ context: "skill install source" })`Project`);
  }
  if (scope === "user" || scope === "personal") {
    return resolve(msg({ context: "skill install source" })`Personal`);
  }
  return scope ? titleCaseWords(scope) : null;
}
