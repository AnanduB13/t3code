import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, HostPressureLevel, HostStorageVolume } from "@t3tools/contracts";
import { useGT, plural, part } from "gt-react";
import { type ReactNode, useId, useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { UsageRow, type UsageTone } from "./ThreadDetailsUsage";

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

const percent = (fraction: number) => Math.round(Math.max(0, Math.min(1, fraction)) * 100);

/** The machine the thread runs on, then each extra drive in its own group, each row colored by its own trouble. */
export function ThreadDetailsMachineLoad({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const result = useAtomValue(serverEnvironment.liveHostResources({ environmentId, input: {} }));
  const pressure = useAtomValue(environmentHostPressureAtom, (pressures) =>
    pressures.get(environmentId),
  );
  const connected = useAtomValue(
    environmentPresentations.presentationsAtom,
    (presentations) => presentations.get(environmentId)?.connection.phase === "connected",
  );
  const machineLabel = useAtomValue(
    environmentPresentations.presentationsAtom,
    (presentations) => presentations.get(environmentId)?.entry.target.label ?? null,
  );
  // A reconnecting query keeps its last sample, also briefly after it reconnects. Live gauges
  // stay hidden until a sample newer than the one held when the connection dropped arrives.
  const sample = result._tag === "Success" ? result.value : null;
  const [staleSample, setStaleSample] = useState<typeof sample>(null);
  if (!connected && sample !== null && sample !== staleSample) setStaleSample(sample);
  if (!connected || sample === null || sample === staleSample) return null;
  const snapshot = sample;
  const usedMemory = snapshot.totalMemoryBytes - snapshot.availableMemoryBytes;
  const diskFree = snapshot.diskFreeBytes ?? null;
  const diskTotal = snapshot.diskTotalBytes ?? null;
  const cpuWaits = pressure !== undefined && pressure.cpu !== "none";
  const diskSpeedTone = toneOf(pressure?.io);
  const volumes = snapshot.volumes ?? [];
  // The root volume has no name; it belongs to the machine, every other drive gets its own group.
  const systemVolume = volumes.find((volume) => volume.name === null) ?? null;
  const drives = volumes.filter((volume) => volume.name !== null);
  const gpus = snapshot.gpus ?? [];
  const diskLabel = gt({ context: "machine load row label" })`Disk`;
  return (
    <ThreadDetailsSection
      headingId="thread-details-machine-load-heading"
      title={gt`Machine load`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      {/* One grid for every group, so bars and values line up across the machine and its drives. */}
      <div className="grid grid-cols-[minmax(0,auto)_minmax(3rem,1fr)_max-content] gap-x-3 gap-y-2 text-xs">
        <MachineLoadGroup title={machineLabel ?? gt`This machine`}>
          <UsageRow
            label={gt({ context: "machine load row label" })`CPU`}
            fill={snapshot.cpuUtilization === null ? null : percent(snapshot.cpuUtilization)}
            tone={gaugeToneOf(snapshot.cpuUtilization, pressure?.cpu)}
            muted
            value={
              snapshot.cpuUtilization === null
                ? gt`Unavailable`
                : `${percent(snapshot.cpuUtilization)}%`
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
              snapshot.totalMemoryBytes > 0 ? percent(usedMemory / snapshot.totalMemoryBytes) : null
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
                    ? percent(gpu.utilization)
                    : memory === null
                      ? null
                      : percent(memory.used / memory.total)
                }
                tone={gaugeToneOf(gpu.utilization)}
                muted
                value={
                  gpu.utilization !== null
                    ? `${percent(gpu.utilization)}%`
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
          {systemVolume !== null ? (
            <SpaceRow label={diskLabel} volume={systemVolume} />
          ) : volumes.length === 0 && diskFree !== null && diskTotal !== null && diskTotal > 0 ? (
            <UsageRow
              label={diskLabel}
              fill={percent((diskTotal - diskFree) / diskTotal)}
              tone={toneOf(pressure?.disk)}
              muted
              value={gt`${{ free: formatBytes(diskFree) }} free`}
              tooltip={
                <span className="text-foreground">
                  {gt`Where T3 Code keeps its data and worktrees`}
                </span>
              }
            />
          ) : null}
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
        </MachineLoadGroup>
        {drives.map((volume) => (
          <MachineLoadGroup
            key={volume.mountPoint}
            title={volume.name ?? diskLabel}
            detail={volume.model}
          >
            <SpaceRow label={gt({ context: "a drive's storage space" })`Space`} volume={volume} />
            {volume.busy !== null ? (
              <UsageRow
                label={gt({ context: "how often a drive reads or writes" })`Activity`}
                fill={percent(volume.busy)}
                tone={null}
                muted
                value={gt`${{ busy: percent(volume.busy) }}% busy`}
                tooltip={
                  <span className="text-foreground">
                    {gt`Reading or writing ${{ busy: percent(volume.busy) }}% of the time`}
                  </span>
                }
              />
            ) : null}
          </MachineLoadGroup>
        ))}
      </div>
    </ThreadDetailsSection>
  );
}

/** A titled block of rows, so the machine and each extra drive read as separate things. */
function MachineLoadGroup({
  title,
  detail = null,
  children,
}: {
  readonly title: string;
  readonly detail?: string | null;
  readonly children: ReactNode;
}) {
  const headingId = useId();
  return (
    <div role="group" aria-labelledby={headingId} className="col-span-3 grid grid-cols-subgrid">
      <div className="col-span-3 flex h-6 min-w-0 items-center gap-1.5 px-2.5 text-2xs select-none">
        <span id={headingId} className="shrink-0 font-medium text-foreground/80">
          {title}
        </span>
        {detail !== null ? (
          <span className="min-w-0 truncate text-muted-foreground">{detail}</span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function SpaceRow({
  label,
  volume,
}: {
  readonly label: string;
  readonly volume: HostStorageVolume;
}) {
  const gt = useGT();
  const free = formatBytes(volume.freeBytes);
  return (
    <UsageRow
      label={label}
      fill={
        volume.totalBytes > 0
          ? percent((volume.totalBytes - volume.freeBytes) / volume.totalBytes)
          : null
      }
      tone={toneOf(volume.spaceLevel)}
      muted
      value={gt`${{ free }} free`}
      tooltip={
        <div className="flex flex-col gap-0.5 text-foreground">
          {volume.name === null && volume.model !== null ? <span>{volume.model}</span> : null}
          <span>{gt`${{ free }} free of ${{ total: formatBytes(volume.totalBytes) }}`}</span>
          <span className="text-muted-foreground">{volume.mountPoint}</span>
        </div>
      }
    />
  );
}
