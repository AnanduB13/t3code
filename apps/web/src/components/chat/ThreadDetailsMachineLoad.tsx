import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, HostPressureLevel, HostResourcesSnapshot } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, plural, part } from "gt-react";
import { use, useState, useSyncExternalStore } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { HiddenThreadContext } from "./backgroundThread";
import { type HostDriveRow, hostDriveRows, percentOf } from "./ThreadDetailsMachineLoad.logic";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { UsageRow, type UsageTone } from "./ThreadDetailsUsage";

const IDLE_HOST_RESOURCES_ATOM = Atom.make(
  AsyncResult.initial<HostResourcesSnapshot, never>(),
).pipe(Atom.withLabel("thread-details:machine-load:idle"));

function subscribeDocumentVisibility(onStoreChange: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("visibilitychange", onStoreChange);
  return () => document.removeEventListener("visibilitychange", onStoreChange);
}

function readDocumentVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

const readServerDocumentVisible = () => true;

const toneOf = (level: HostPressureLevel | undefined): UsageTone =>
  level === "severe" ? "error" : level === "elevated" ? "warning" : null;

// A gauge: its color follows how busy the processor is, also while no work waits for one.
const BUSY = 0.6;
const SATURATED = 0.9;
function gaugeToneOf(utilization: number | null, level?: HostPressureLevel): UsageTone {
  const busy = utilization ?? 0;
  if (level === "severe" || busy >= SATURATED) return "error";
  return level === "elevated" || busy >= BUSY ? "warning" : null;
}
// A drive this busy says so in its row; the tooltip always gives the share.
const DRIVE_BUSY = 0.5;

function DriveTooltip({ drive }: { readonly drive: HostDriveRow }) {
  const gt = useGT();
  const free = formatBytes(drive.freeBytes);
  const busy = drive.busy === null ? null : percentOf(drive.busy);
  return (
    <div className="flex flex-col gap-0.5 text-foreground">
      {drive.spaceLevel === "severe" ? (
        <>
          <span className="text-error-foreground">
            {gt`Almost out of disk space · ${{ free }} free`}
          </span>
          {drive.isT3Storage ? (
            <span className="text-muted-foreground">
              {gt`Agents fail once the disk is full. Free space or remove unused worktrees.`}
            </span>
          ) : null}
        </>
      ) : drive.spaceLevel === "elevated" ? (
        <span className="text-warning-foreground">
          {gt`Running low on disk space · ${{ free }} free`}
        </span>
      ) : null}
      {drive.model !== null ? <span>{drive.model}</span> : null}
      <span>{gt`${{ free }} free of ${{ total: formatBytes(drive.totalBytes) }}`}</span>
      {busy !== null ? <span>{gt`Reading or writing ${{ busy }}% of the time`}</span> : null}
      {drive.mount !== null ? <span className="text-muted-foreground">{drive.mount}</span> : null}
      {drive.isT3Storage ? (
        <span className="text-muted-foreground">{gt`Where T3 Code keeps its data and worktrees`}</span>
      ) : null}
    </div>
  );
}

/** CPU, memory, drives and GPUs of the machine the thread runs on, each colored by its own trouble. */
export function ThreadDetailsMachineLoad({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const hiddenThread = use(HiddenThreadContext);
  const documentVisible = useSyncExternalStore(
    subscribeDocumentVisibility,
    readDocumentVisible,
    readServerDocumentVisible,
  );
  const pollingActive = !hiddenThread && documentVisible;
  const result = useAtomValue(
    pollingActive
      ? serverEnvironment.liveHostResources({ environmentId, input: {} })
      : IDLE_HOST_RESOURCES_ATOM,
  );
  const pressure = useAtomValue(environmentHostPressureAtom, (pressures) =>
    pressures.get(environmentId),
  );
  const connected = useAtomValue(
    environmentPresentations.presentationsAtom,
    (presentations) => presentations.get(environmentId)?.connection.phase === "connected",
  );
  // A reconnecting query keeps its last sample, also briefly after it reconnects. Live gauges
  // stay hidden until a sample newer than the one held when the connection dropped arrives.
  const sample = result._tag === "Success" ? result.value : null;
  const [staleSample, setStaleSample] = useState<typeof sample>(null);
  if (!connected && sample !== null && sample !== staleSample) setStaleSample(sample);
  if (!connected || sample === null || sample === staleSample) return null;
  const snapshot = sample;
  const usedMemory = snapshot.totalMemoryBytes - snapshot.availableMemoryBytes;
  const cpuWaits = pressure !== undefined && pressure.cpu !== "none";
  const diskSpeedTone = toneOf(pressure?.io);
  const drives = hostDriveRows(snapshot, pressure?.disk);
  const gpus = snapshot.gpus ?? [];
  return (
    <ThreadDetailsSection
      headingId="thread-details-machine-load-heading"
      title={gt`Machine load`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      {/* Values stay on one line; a long drive name is cut short instead. */}
      <div className="grid grid-cols-[minmax(0,auto)_minmax(1.5rem,1fr)_max-content] gap-x-3 text-xs">
        <UsageRow
          label={gt({ context: "machine load row label" })`CPU`}
          fill={snapshot.cpuUtilization === null ? null : percentOf(snapshot.cpuUtilization)}
          tone={gaugeToneOf(snapshot.cpuUtilization, pressure?.cpu)}
          muted
          value={
            snapshot.cpuUtilization === null
              ? gt`Unavailable`
              : `${percentOf(snapshot.cpuUtilization)}%`
          }
          tooltip={
            <span className="text-foreground">
              {!cpuWaits
                ? gt`${plural(
                    { count: snapshot.cpuCount },
                    {
                      one: part`${{ count: snapshot.cpuCount }} CPU`,
                      other: part`${{ count: snapshot.cpuCount }} CPUs`,
                    },
                  )}`
                : gt`Work waits for a free CPU most of the time, so agents and builds run slowly.`}
            </span>
          }
        />
        <UsageRow
          label={gt({ context: "machine load row label" })`Memory`}
          fill={
            snapshot.totalMemoryBytes > 0 ? percentOf(usedMemory / snapshot.totalMemoryBytes) : null
          }
          tone={toneOf(pressure?.memory)}
          muted
          value={`${formatBytes(usedMemory)} / ${formatBytes(snapshot.totalMemoryBytes)}`}
          tooltip={
            <span className="text-foreground">
              {pressure?.memory === undefined || pressure.memory === "none"
                ? gt`${{ available: formatBytes(snapshot.availableMemoryBytes) }} available`
                : gt`Agents keep waiting while the system frees up memory.`}
            </span>
          }
        />
        {drives.map((drive) => {
          const free = formatBytes(drive.freeBytes);
          return (
            <UsageRow
              key={drive.key}
              label={drive.name ?? gt({ context: "machine load row label" })`Disk`}
              fill={drive.usedPercent}
              tone={toneOf(drive.spaceLevel)}
              muted
              value={
                drive.busy !== null && drive.busy >= DRIVE_BUSY
                  ? gt({
                      context: "a drive's free space, while it reads or writes",
                    })`${{ free }} free · busy`
                  : gt`${{ free }} free`
              }
              tooltip={<DriveTooltip drive={drive} />}
            />
          );
        })}
        {/* A slow disk has no gauge of its own, so its row appears only while work waits on it. */}
        {diskSpeedTone !== null ? (
          <UsageRow
            label={gt({ context: "machine load row label" })`Disk speed`}
            fill={null}
            tone={diskSpeedTone}
            muted
            value={
              diskSpeedTone === "error"
                ? gt({ context: "disk speed" })`Very slow`
                : gt({ context: "disk speed" })`Slow`
            }
            tooltip={
              <span className="text-foreground">
                {gt`Work waits on disk reads and writes, so agents run slowly.`}
              </span>
            }
          />
        ) : null}
        {gpus.map((gpu, index) => {
          const memory =
            gpu.memoryUsedBytes !== null &&
            gpu.memoryTotalBytes !== null &&
            gpu.memoryTotalBytes > 0
              ? { used: gpu.memoryUsedBytes, total: gpu.memoryTotalBytes }
              : null;
          const memoryText =
            memory === null ? null : `${formatBytes(memory.used)} / ${formatBytes(memory.total)}`;
          const name = gt({ context: "machine load row label" })`GPU`;
          return (
            <UsageRow
              key={gpu.id}
              label={gpus.length > 1 ? `${name} ${index + 1}` : name}
              fill={
                gpu.utilization !== null
                  ? percentOf(gpu.utilization)
                  : memory === null
                    ? null
                    : percentOf(memory.used / memory.total)
              }
              tone={gaugeToneOf(gpu.utilization)}
              muted
              value={
                gpu.utilization !== null
                  ? `${percentOf(gpu.utilization)}%`
                  : (memoryText ?? gt`Unavailable`)
              }
              tooltip={
                <div className="flex flex-col gap-0.5 text-foreground">
                  {gpu.vendor !== null ? <span>{gpu.vendor}</span> : null}
                  {memoryText !== null ? (
                    <span>{gt`${{ memory: memoryText }} video memory`}</span>
                  ) : null}
                </div>
              }
            />
          );
        })}
      </div>
    </ThreadDetailsSection>
  );
}
