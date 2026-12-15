import { useUser } from "@clerk/react";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { msg, mSource, part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  BarChart3Icon,
  FlameIcon,
  MessageSquareIcon,
  RefreshCwIcon,
  ScanLineIcon,
} from "lucide-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { useThreadShells } from "../../state/entities";
import { cn } from "../../lib/utils";
import type { MessageResolver } from "../../i18n/messages";
import { SettingsPageContainer } from "./settingsLayout";
import { deriveUsageStats } from "./usageStats";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { providerUsageQuery } from "../../state/providerUsage";
import { Tooltip, TooltipPopup, TooltipProvider, TooltipTrigger } from "../ui/tooltip";

const EMPTY_USAGE_ATOM = Atom.make(
  AsyncResult.success({
    providers: [],
    tokenUsage: { lifetimeTokens: 0, peakThreadTokens: 0, trackedThreads: 0, daily: [] },
  }),
).pipe(Atom.withLabel("provider-usage:empty"));

function formatReset(value: string | null | undefined, resolve: MessageResolver = mSource) {
  if (!value) return resolve(msg("Reset time unavailable"));
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return resolve(msg("Reset time unavailable"));
  const formatted = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
  return resolve(msg`Resets ${{ date: formatted }}`);
}

// Built once: the activity grid formats a year of days and tokens on every render.
const compactTokenFormat = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumFractionDigits: 1,
});
const standardTokenFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function formatTokens(value: number) {
  return (value >= 10_000 ? compactTokenFormat : standardTokenFormat).format(value);
}

function useProfileEnvironmentId() {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const availableEnvironmentIds = new Set(
    environments.map((environment) => environment.environmentId),
  );

  if (primaryEnvironmentId !== null && availableEnvironmentIds.has(primaryEnvironmentId)) {
    return primaryEnvironmentId;
  }
  return environments[0]?.environmentId ?? null;
}

function UsageLimits() {
  const gt = useGT();
  const resolveMessage = useMessages();
  const environmentId = useProfileEnvironmentId();
  const atom =
    environmentId === null ? EMPTY_USAGE_ATOM : providerUsageQuery({ environmentId, input: {} });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const providers = AsyncResult.isSuccess(result)
    ? result.value.providers.filter(
        (provider) => provider.provider === "codex" || provider.provider === "claudeAgent",
      )
    : [];
  const tokenUsage = AsyncResult.isSuccess(result) ? result.value.tokenUsage : null;
  return (
    <section className="space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold">
            <T>Plan usage remaining</T>
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            <T>Current provider quota windows; refreshed every five minutes</T>
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={result.waiting}
          className="inline-flex size-8 items-center justify-center rounded-lg border bg-card text-muted-foreground transition hover:text-foreground disabled:opacity-50"
          aria-label={gt`Refresh provider usage`}
        >
          <RefreshCwIcon className={cn("size-3.5", result.waiting && "animate-spin")} />
        </button>
      </div>
      {tokenUsage ? (
        <div className="grid overflow-hidden rounded-2xl border bg-card shadow-sm sm:grid-cols-3">
          {[
            {
              label: gt`Lifetime tokens`,
              value: formatTokens(tokenUsage.lifetimeTokens),
              title: tokenUsage.lifetimeTokens.toLocaleString(),
            },
            {
              label: gt`Peak chat`,
              value: formatTokens(tokenUsage.peakThreadTokens),
              title: tokenUsage.peakThreadTokens.toLocaleString(),
            },
            {
              label: gt`Chats with token data`,
              value: tokenUsage.trackedThreads.toLocaleString(),
              title: tokenUsage.trackedThreads.toLocaleString(),
            },
          ].map((metric) => (
            <Tooltip key={metric.label}>
              <TooltipTrigger
                render={
                  <div className="flex items-center gap-3 border-t border-border/60 px-4 py-4 first:border-t-0 sm:block sm:border-l sm:border-t-0 sm:first:border-l-0 sm:text-center" />
                }
              >
                <ScanLineIcon className="size-4 text-muted-foreground sm:mx-auto sm:mb-2" />
                <div className="text-lg font-semibold tabular-nums">{metric.value}</div>
                <div className="text-xs text-muted-foreground">{metric.label}</div>
              </TooltipTrigger>
              <TooltipPopup side="top">{metric.title}</TooltipPopup>
            </Tooltip>
          ))}
        </div>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        {result.waiting && providers.length === 0
          ? ["Codex", "Claude"].map((name) => (
              <div key={name} className="h-36 animate-pulse rounded-2xl border bg-card" />
            ))
          : providers.map((provider) => (
              <div key={provider.instanceId} className="rounded-2xl border bg-card p-4 shadow-sm">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-medium">{provider.displayName}</h3>
                    {provider.plan && (
                      <p className="text-xs capitalize text-muted-foreground">
                        {provider.plan.replaceAll("_", " ")}
                      </p>
                    )}
                  </div>
                  <span
                    className={cn(
                      "rounded-full px-2 py-1 text-3xs font-medium",
                      provider.status === "available"
                        ? "bg-success/10 text-success-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {provider.status === "available"
                      ? gt({ context: "provider usage status" })`Live`
                      : gt({ context: "provider usage status" })`Unavailable`}
                  </span>
                </div>
                {provider.windows.length > 0 ? (
                  <div className="space-y-4">
                    {provider.windows.map((window) => (
                      <div key={window.id}>
                        <div className="mb-1.5 flex items-baseline justify-between gap-3">
                          <span className="text-xs text-muted-foreground">{window.label}</span>
                          <span className="text-sm font-semibold tabular-nums">
                            <T>
                              <Var>{Math.round(window.remainingPercent)}</Var>% left
                            </T>
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn(
                              "h-full rounded-full transition-[width]",
                              window.remainingPercent <= 10
                                ? "bg-destructive"
                                : window.remainingPercent <= 25
                                  ? "bg-warning"
                                  : "bg-primary",
                            )}
                            style={{ width: `${window.remainingPercent}%` }}
                          />
                        </div>
                        <p className="mt-1.5 text-3xs text-muted-foreground">
                          {formatReset(window.resetsAt, resolveMessage)}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {provider.message ?? gt`No usage windows were reported for this account.`}
                  </p>
                )}
              </div>
            ))}
        {!result.waiting && providers.length === 0 && (
          <div className="col-span-full rounded-2xl border bg-card px-5 py-8 text-center text-sm text-muted-foreground">
            <T>
              No provider usage is available for this environment yet. Connect Codex or Claude Code
              in Provider settings, then refresh.
            </T>
          </div>
        )}
      </div>
    </section>
  );
}

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "T3"
  );
}

function ProfileIdentity({
  name,
  subtitle,
  imageUrl,
}: {
  name: string;
  subtitle: string;
  imageUrl?: string;
}) {
  return (
    <div className="flex flex-col items-center py-2 text-center">
      {imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          className="size-20 rounded-full border border-border object-cover shadow-sm"
        />
      ) : (
        <div className="grid size-20 place-items-center rounded-full bg-primary text-xl font-semibold text-primary-foreground shadow-sm">
          {initials(name)}
        </div>
      )}
      <h1 className="mt-4 text-xl font-semibold tracking-tight">{name}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
    </div>
  );
}

function LocalIdentity() {
  const gt = useGT();
  return (
    <ProfileIdentity
      name={gt`Local profile`}
      subtitle={gt`Usage across your connected environments`}
    />
  );
}

function ConnectedIdentity() {
  const gt = useGT();
  const { isLoaded, user } = useUser();
  if (!isLoaded || !user) return <LocalIdentity />;
  const name = user.fullName ?? user.username ?? gt`T3 Code user`;
  const subtitle = user.username
    ? `@${user.username}`
    : (user.primaryEmailAddress?.emailAddress ?? "T3 Connect");
  return <ProfileIdentity name={name} subtitle={subtitle} imageUrl={user.imageUrl} />;
}

const dayFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function formatDay(date: string) {
  return dayFormat.format(new Date(`${date}T00:00:00Z`));
}

function ActivityGrid({
  days,
  dailyTokens,
}: {
  days: ReturnType<typeof deriveUsageStats>["days"];
  dailyTokens: ReadonlyMap<string, number>;
}) {
  const gt = useGT();
  const maxChats = Math.max(1, ...days.map((day) => day.count));
  const maxTokens = Math.max(1, ...dailyTokens.values());
  const months = [...new Set(days.map((day) => day.date.slice(0, 7)))];
  return (
    <TooltipProvider delay={0} closeDelay={0}>
      <div className="overflow-x-auto pb-1">
        <div
          className="grid min-w-[680px] grid-flow-col grid-rows-7 gap-1"
          aria-label={gt`Conversation activity during the last year`}
        >
          {days.map((day) => {
            const tokens = dailyTokens.get(day.date) ?? 0;
            const activity = tokens > 0 ? tokens / maxTokens : day.count / maxChats;
            const level = activity === 0 ? 0 : Math.max(1, Math.ceil(activity * 4));
            const date = formatDay(day.date);
            const dayLabel = gt`${{ date }}: ${plural(
              { tokenCount: tokens },
              {
                one: part`${{ tokens: tokens.toLocaleString() }} token`,
                other: part`${{ tokens: tokens.toLocaleString() }} tokens`,
              },
            )} processed, ${plural(
              { chatCount: day.count },
              {
                one: part`${{ chats: day.count.toLocaleString() }} chat`,
                other: part`${{ chats: day.count.toLocaleString() }} chats`,
              },
            )} started`;
            return (
              <Tooltip key={day.date}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={dayLabel}
                      className={cn(
                        "aspect-square min-w-2.5 rounded-xs outline-none transition-[box-shadow,transform] hover:ring-2 hover:ring-primary/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        level === 0 && "bg-muted/70",
                        level === 1 && "bg-primary/25",
                        level === 2 && "bg-primary/45",
                        level === 3 && "bg-primary/70",
                        level === 4 && "bg-primary",
                      )}
                    />
                  }
                />
                <TooltipPopup side="top" sideOffset={8} className="min-w-40">
                  <div className="font-medium text-foreground">{date}</div>
                  <div className="mt-1 flex items-center justify-between gap-5 tabular-nums">
                    <span className="text-muted-foreground">
                      <T>Tokens processed</T>
                    </span>
                    <span className="font-semibold">{formatTokens(tokens)}</span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-5 tabular-nums">
                    <span className="text-muted-foreground">
                      <T>Chats started</T>
                    </span>
                    <span className="font-semibold">{day.count.toLocaleString()}</span>
                  </div>
                </TooltipPopup>
              </Tooltip>
            );
          })}
        </div>
        <div className="mt-2 flex min-w-[680px] justify-between text-3xs text-muted-foreground/70">
          {months.map((month) => (
            <span key={month}>
              {new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" }).format(
                new Date(`${month}-01T00:00:00Z`),
              )}
            </span>
          ))}
        </div>
      </div>
    </TooltipProvider>
  );
}

function ActivitySection({ days }: { days: ReturnType<typeof deriveUsageStats>["days"] }) {
  const environmentId = useProfileEnvironmentId();
  const result = useAtomValue(
    environmentId === null ? EMPTY_USAGE_ATOM : providerUsageQuery({ environmentId, input: {} }),
  );
  const dailyTokens = new Map(
    AsyncResult.isSuccess(result)
      ? result.value.tokenUsage.daily.map((day) => [day.date, day.tokens] as const)
      : [],
  );
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold">
          <T>Activity</T>
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          <T>Daily chats and processed tokens during the last 52 weeks</T>
        </p>
      </div>
      <div className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
        <ActivityGrid days={days} dailyTokens={dailyTokens} />
      </div>
    </section>
  );
}

export function ProfileSettingsPanel() {
  const gt = useGT();
  const threads = useThreadShells();
  const stats = deriveUsageStats(threads);
  const metrics = [
    { label: gt`Total chats`, value: stats.totalChats.toLocaleString(), icon: MessageSquareIcon },
    { label: gt`Active days`, value: stats.activeDays.toLocaleString(), icon: BarChart3Icon },
    {
      label: gt`Current streak`,
      value: gt({ context: "number of days" })`${{ count: stats.currentStreak }}d`,
      icon: FlameIcon,
    },
    {
      label: gt`Longest streak`,
      value: gt({ context: "number of days" })`${{ count: stats.longestStreak }}d`,
      icon: FlameIcon,
    },
  ];
  return (
    <SettingsPageContainer className="max-w-5xl gap-7">
      {hasCloudPublicConfig() ? <ConnectedIdentity /> : <LocalIdentity />}
      <div className="grid overflow-hidden rounded-2xl border bg-card shadow-sm sm:grid-cols-4">
        {metrics.map(({ label, value, icon: Icon }) => (
          <div
            key={label}
            className="flex items-center gap-3 border-t border-border/60 px-4 py-4 first:border-t-0 sm:block sm:border-l sm:border-t-0 sm:first:border-l-0 sm:text-center"
          >
            <Icon className="size-4 text-muted-foreground sm:mx-auto sm:mb-2" />
            <div className="text-lg font-semibold tabular-nums">{value}</div>
            <div className="text-xs text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>
      <UsageLimits />
      <ActivitySection days={stats.days} />
      <div className="grid gap-6 md:grid-cols-2">
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">
            <T>Activity insights</T>
          </h2>
          <div className="rounded-2xl border bg-card px-4 shadow-sm">
            <div className="flex items-center justify-between border-b border-border/60 py-3 text-sm">
              <span className="text-muted-foreground">
                <T>Busiest day</T>
              </span>
              <span className="font-medium">
                {stats.busiestDay
                  ? `${formatDay(stats.busiestDay.date)} · ${stats.busiestDay.count}`
                  : "–"}
              </span>
            </div>
            <div className="flex items-center justify-between py-3 text-sm">
              <span className="text-muted-foreground">
                <T>Average per active day</T>
              </span>
              <span className="font-medium tabular-nums">
                {stats.activeDays === 0 ? "–" : (stats.totalChats / stats.activeDays).toFixed(1)}
              </span>
            </div>
          </div>
        </section>
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">
            <T>Provider usage</T>
          </h2>
          <div className="rounded-2xl border bg-card px-4 shadow-sm">
            {stats.providers.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                <T>Provider usage will appear after your first chat.</T>
              </p>
            ) : (
              stats.providers.slice(0, 5).map((provider) => (
                <div
                  key={provider.provider}
                  className="border-b border-border/60 py-3 last:border-b-0"
                >
                  <div className="mb-2 flex items-center justify-between text-sm">
                    <span>{provider.provider}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {provider.count} · {provider.percentage}%
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${provider.percentage}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </SettingsPageContainer>
  );
}
