// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect has no free-space query.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import type {
  HostDiskSnapshot,
  HostGpu,
  HostPressure,
  HostPressureAgent,
  HostPressureLevel,
  HostPressureSevereSince,
  HostResourcesSnapshot,
} from "@t3tools/contracts";
import {
  CALM_HOST_PRESSURE,
  HOST_PRESSURE_KINDS,
  hostDiskSpaceLevel,
  hostPressureRanking,
  ThreadId,
} from "@t3tools/contracts";
import * as AgentScope from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { windowsPowerShellPath } from "@t3tools/shared/windowsSystem";
import * as Cache from "effect/Cache";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as Config from "../config.ts";
import { macAgentUsage } from "./Model.ts";
import * as NativeTelemetryClient from "./NativeTelemetryClient.ts";
import { readWindowsFixedDrivesNative, type WindowsFixedDrive } from "./windowsFixedDrives.ts";

export class HostResources extends Context.Service<
  HostResources,
  {
    readonly read: Effect.Effect<HostResourcesSnapshot>;
    /** Changes only; samples while someone listens. */
    readonly pressure: Stream.Stream<HostPressure>;
    /** The latest pressure, sampling once when nobody listens. */
    readonly readPressure: Effect.Effect<HostPressure>;
  }
>()("t3/resourceTelemetry/HostResources") {}

interface HostCpuSample {
  readonly times: {
    readonly user: number;
    readonly nice: number;
    readonly sys: number;
    readonly idle: number;
    readonly irq: number;
  };
}

interface HostStatfsSample {
  readonly blocks: number;
  readonly bsize: number;
  readonly bavail: number;
}

export const HostSystemProbes = Context.Reference<{
  readonly statfs: (path: string) => Promise<HostStatfsSample>;
  readonly realpath: (path: string) => Promise<string>;
  readonly cpus: () => ReadonlyArray<HostCpuSample>;
  readonly totalmem: () => number;
  readonly freemem: () => number;
  readonly loadavg: () => ReadonlyArray<number>;
  readonly availableParallelism: () => number;
}>("t3/resourceTelemetry/HostResources/HostSystemProbes", {
  defaultValue: () => ({
    statfs: (path) => NodeFSP.statfs(path),
    realpath: (path) => NodeFSP.realpath(path),
    cpus: () => NodeOS.cpus(),
    totalmem: () => NodeOS.totalmem(),
    freemem: () => NodeOS.freemem(),
    loadavg: () => NodeOS.loadavg(),
    availableParallelism: () => NodeOS.availableParallelism(),
  }),
});

// Linux CPU list syntax, as in Cpus_allowed_list: "0-3,8,10-11".
function parseCpuList(list: string): ReadonlySet<number> | null {
  const cpus = new Set<number>();
  for (const range of list.split(",")) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(range.trim());
    if (!match) return null;
    for (let cpu = Number(match[1]); cpu <= Number(match[2] ?? match[1]); cpu++) cpus.add(cpu);
  }
  return cpus;
}

// os.cpus() compacts online CPUs, so its indices are not CPU ids; /proc/stat lines are keyed.
function pinnedCpu(stat: string, allowed: ReadonlySet<number>) {
  const cpu = { idle: 0, total: 0, count: 0 };
  for (const [, id, fields] of stat.matchAll(/^cpu(\d+) (.+)$/gm)) {
    if (!allowed.has(Number(id))) continue;
    const counters = (fields ?? "").trim().split(/\s+/).map(Number);
    const at = (index: number) => counters[index] ?? 0;
    // user nice system idle iowait irq softirq steal
    const idle = at(3) + at(4);
    cpu.idle += idle;
    cpu.total += idle + at(0) + at(1) + at(2) + at(5) + at(6) + at(7);
    cpu.count++;
  }
  return cpu.count > 0 ? cpu : null;
}

function readCpu(getCpus: () => ReadonlyArray<HostCpuSample>) {
  const cpus = getCpus();
  const cpu = cpus.reduce(
    (sum, { times }) => ({
      idle: sum.idle + times.idle,
      total: sum.total + times.user + times.nice + times.sys + times.idle + times.irq,
    }),
    { idle: 0, total: 0 },
  );
  return { ...cpu, count: cpus.length };
}

interface CpuLimit {
  /** CPUs the cgroup's cpu.max allows, and the cgroup's usage_usec. */
  readonly quota: number | null;
  readonly usage: number | null;
}

/** CPU time so far on the CPUs the server may use, and what its own cgroup has used of its quota. */
type CpuReading = ReturnType<typeof readCpu> &
  CpuLimit & {
    /** Cgroups above the server's that have a cpu.max, by path: their limit holds the server too. */
    readonly ancestors: ReadonlyMap<string, CpuLimit>;
    readonly at: number;
  };

/**
 * Share of CPU time idle between two readings. A cgroup at its quota has none left however idle
 * the host is, so the smallest share among the host, the server's cgroup and those above it counts.
 */
function cpuIdleBetween(before: CpuReading | null, after: CpuReading | null): number | null {
  if (
    before === null ||
    after === null ||
    after.at - before.at > CPU_SAMPLE_MAX_AGE_MS ||
    before.count !== after.count ||
    after.total <= before.total ||
    after.idle < before.idle
  ) {
    return null;
  }
  const elapsedMicros = (after.at - before.at) * 1000;
  const idleUnder = (earlier: CpuLimit | undefined, limit: CpuLimit) =>
    limit.quota === null ||
    limit.usage === null ||
    earlier === undefined ||
    earlier.usage === null ||
    elapsedMicros <= 0
      ? 1
      : 1 - (limit.usage - earlier.usage) / elapsedMicros / Math.min(limit.quota, after.count);
  return Math.max(
    0,
    Math.min(
      (after.idle - before.idle) / (after.total - before.total),
      idleUnder(before, after),
      ...Array.from(after.ancestors, ([path, limit]) =>
        idleUnder(before.ancestors.get(path), limit),
      ),
    ),
  );
}

function darwinAvailableMemory(output: string): number | null {
  const pageSize = /page size of (\d+) bytes/.exec(output)?.[1];
  const free = /^Pages free:\s+(\d+)\./m.exec(output)?.[1];
  const inactive = /^Pages inactive:\s+(\d+)\./m.exec(output)?.[1];
  const speculative = /^Pages speculative:\s+(\d+)\./m.exec(output)?.[1];
  if (!pageSize || !free || !inactive || !speculative) return null;
  // vm_stat excludes speculative from free; add it once, without overlapping purgeable pages.
  const available = (Number(free) + Number(inactive) + Number(speculative)) * Number(pageSize);
  return Number.isSafeInteger(available) && Number(pageSize) > 0 ? available : null;
}

/** A PSI file's `some` or `full` average over 10 or 60 s, in percent. */
function psiAverage(text: string, kind: "some" | "full", window: "avg10" | "avg60"): number | null {
  const value = new RegExp(`^${kind} .*\\b${window}=(\\d+(?:\\.\\d+)?)`, "m").exec(text)?.[1];
  return value === undefined ? null : Number(value);
}

export interface PressureSample {
  /** Linux PSI avg10 percentages for memory: the host's, or the server cgroup's without the slice. */
  readonly memorySome: number | null;
  readonly memoryFull: number | null;
  readonly agentsMemoryFull: number | null;
  /** Linux MemAvailable over MemTotal. */
  readonly memoryAvailableShare: number | null;
  /** macOS `kern.memorystatus_vm_pressure_level`: 1 normal, 2 warning, 4 critical. */
  readonly darwinMemoryLevel: number | null;
  /** Linux PSI avg60 percentages; a minute, so a build's burst is not an overload. */
  readonly cpuSome: number | null;
  readonly ioFull: number | null;
  /** Share of up to the last minute the disks under T3's data were busy; null where unreadable. */
  readonly ioBusy: number | null;
  /** One-minute load average per CPU, where PSI is missing. */
  readonly loadPerCpu: number | null;
  /** Share of CPU time idle since the previous sample. */
  readonly cpuIdle: number | null;
  readonly diskFreeBytes: number | null;
  readonly diskTotalBytes: number | null;
}

export interface PressureLevels {
  readonly memory: HostPressureLevel;
  readonly cpu: HostPressureLevel;
  readonly io: HostPressureLevel;
  readonly disk: HostPressureLevel;
}

export const CALM: PressureLevels = { memory: "none", cpu: "none", io: "none", disk: "none" };

const RANK = { none: 0, elevated: 1, severe: 2 } as const;
// A level is left only well below where it was entered, so it does not flicker.
const EXIT_RATIO = 0.4;
const SATURATED_CPU_IDLE = 0.1;
const SHORT_MEMORY_SHARE = 0.1;

const worst = (levels: ReadonlyArray<HostPressureLevel>): HostPressureLevel =>
  levels.reduce((left, right) => (RANK[right] > RANK[left] ? right : left), "none");

function grade(
  previous: HostPressureLevel,
  value: number | null,
  elevated: number,
  severe: number,
): HostPressureLevel {
  if (value === null) return "none";
  const holds = (level: HostPressureLevel, threshold: number) =>
    value >= (RANK[previous] >= RANK[level] ? threshold * EXIT_RATIO : threshold);
  if (holds("severe", severe)) return "severe";
  return holds("elevated", elevated) ? "elevated" : "none";
}

const cpuPsiLevel = (previous: HostPressureLevel, cpuSome: number) =>
  grade(previous, cpuSome, 25, 60);

const ioPsiLevel = (previous: HostPressureLevel, ioFull: number) => grade(previous, ioFull, 10, 30);

interface DiskReading {
  /** Milliseconds each block device has had a request in flight, by stat path or major:minor. */
  readonly busyMillis: ReadonlyMap<string, number>;
  readonly at: number;
}

/** Share of the time between two readings that one device had work in flight. */
function deviceBusyBetween(before: DiskReading, after: DiskReading, device: string): number | null {
  const elapsed = after.at - before.at;
  const earlier = before.busyMillis.get(device);
  const later = after.busyMillis.get(device);
  if (elapsed <= 0 || earlier === undefined || later === undefined || later < earlier) return null;
  return Math.min(1, (later - earlier) / elapsed);
}

/** Share of the time between two readings that the busiest of the devices had work in flight. */
function diskBusyBetween(before: DiskReading, after: DiskReading): number | null {
  let busiest: number | null = null;
  for (const device of after.busyMillis.keys()) {
    const busy = deviceBusyBetween(before, after, device);
    if (busy === null) return null;
    busiest = Math.max(busiest ?? 0, busy);
  }
  return busiest;
}

/** Field 10 of a block device's sysfs stat file: milliseconds it has had a request in flight. */
function ioTicks(stat: string): number | null {
  const ticks = Number(stat.trim().split(/\s+/)[9]);
  return Number.isFinite(ticks) ? ticks : null;
}

/** The same counter for every block device in /proc/diskstats, by major:minor. */
export function parseDiskStats(diskstats: string): ReadonlyMap<string, number> {
  const busyMillis = new Map<string, number>();
  for (const line of diskstats.split("\n")) {
    // major minor name, then the sysfs stat fields: io_ticks is the 13th.
    const fields = line.trim().split(/\s+/);
    const ticks = Number(fields[12]);
    if (Number.isFinite(ticks)) busyMillis.set(`${fields[0]}:${fields[1]}`, ticks);
  }
  return busyMillis;
}

const MAX_GPUS = 4;
const GPU_VENDORS: Readonly<Record<string, string>> = {
  "0x1002": "AMD",
  "0x10de": "NVIDIA",
  "0x8086": "Intel",
};

/**
 * Whether the graphics chip at a PCI address is part of the processor rather than a card. Such a
 * chip shares its bus with other processor parts; a card has the bus to itself, with only its own
 * sound and USB functions. `neighbours` are the other devices on that bus.
 */
export function isBuiltInGraphics(
  address: string,
  neighbours: ReadonlyArray<{ readonly address: string; readonly deviceClass: string }>,
): boolean {
  const slot = address.slice(0, address.lastIndexOf("."));
  return neighbours.some(
    (neighbour) =>
      !neighbour.address.startsWith(`${slot}.`) || !/^0x(03|04|0c)/.test(neighbour.deviceClass),
  );
}

const udevProperty = (record: string, key: string) =>
  new RegExp(`^E:${key}=(.+)$`, "m").exec(record)?.[1] ?? null;

/**
 * Waiting work counts as CPU overload only while the CPUs are nearly all busy, with the same
 * hysteresis. Load also counts disk waits, and host PSI also counts a cgroup outside T3 held at
 * its own cpu.max.
 */
function whileCpusBusy(
  previous: HostPressureLevel,
  level: HostPressureLevel,
  idle: number,
): HostPressureLevel {
  const busy = (at: HostPressureLevel) =>
    idle < (RANK[previous] >= RANK[at] ? SATURATED_CPU_IDLE / EXIT_RATIO : SATURATED_CPU_IDLE);
  if (level === "severe" && busy("severe")) return "severe";
  return level !== "none" && busy("elevated") ? "elevated" : "none";
}

const diskLevel = (previous: HostPressureLevel, free: number, total: number) =>
  hostDiskSpaceLevel(free, total, previous);

/**
 * `full` means every task waited. The agents slice is throttled first, so it gets looser
 * thresholds. Host PSI also rises for a cgroup outside T3 stalled at its own limit, so beside
 * the slice it counts only while memory is short. An unreadable kind keeps its level.
 */
export function nextPressureLevels(
  previous: PressureLevels,
  sample: PressureSample,
): PressureLevels {
  const memoryRead =
    sample.memorySome !== null ||
    sample.memoryFull !== null ||
    sample.agentsMemoryFull !== null ||
    sample.darwinMemoryLevel !== null;
  // No hysteresis: the memory level also follows the agents slice, so it cannot hold this gate open.
  const hostMemoryCounts =
    sample.agentsMemoryFull === null ||
    sample.memoryAvailableShare === null ||
    sample.memoryAvailableShare < SHORT_MEMORY_SHARE;
  const memory = memoryRead
    ? worst([
        hostMemoryCounts
          ? grade(previous.memory, sample.memorySome, 10, Number.POSITIVE_INFINITY)
          : "none",
        hostMemoryCounts ? grade(previous.memory, sample.memoryFull, 2, 10) : "none",
        grade(previous.memory, sample.agentsMemoryFull, 5, 20),
        sample.darwinMemoryLevel === null
          ? "none"
          : sample.darwinMemoryLevel >= 4
            ? "severe"
            : sample.darwinMemoryLevel >= 2
              ? "elevated"
              : "none",
      ])
    : previous.memory;
  const cpu =
    sample.cpuSome !== null
      ? sample.cpuIdle === null
        ? cpuPsiLevel(previous.cpu, sample.cpuSome)
        : whileCpusBusy(previous.cpu, cpuPsiLevel(previous.cpu, sample.cpuSome), sample.cpuIdle)
      : sample.loadPerCpu !== null && sample.cpuIdle !== null
        ? whileCpusBusy(
            previous.cpu,
            grade(previous.cpu, sample.loadPerCpu, 1.5, 3),
            sample.cpuIdle,
          )
        : previous.cpu;
  // Host PSI counts stalls on every disk. A stall on T3's own disks keeps them busy at least as
  // long, so their busy share caps it: a saturated backup drive does not slow agents.
  const io =
    sample.ioFull === null
      ? previous.io
      : ioPsiLevel(
          previous.io,
          sample.ioBusy === null ? sample.ioFull : Math.min(sample.ioFull, sample.ioBusy * 100),
        );
  const disk =
    sample.diskFreeBytes === null || sample.diskTotalBytes === null
      ? previous.disk
      : diskLevel(previous.disk, sample.diskFreeBytes, sample.diskTotalBytes);
  return { memory, cpu, io, disk };
}

const PRESSURE_INTERVAL = "5 seconds";
const MAC_MEMORY_WARNING_BYTES = 8 * 1024 ** 3;
// Sampling stops while nobody listens; after a longer gap a problem may have cleared and returned.
const EPISODE_GAP_MS = 30_000;
const MAX_UNREAD_PRESSURE_SAMPLES = 6;
const HEAVIEST_AGENT_COUNT = 3;
const CPU_SAMPLE_MAX_AGE_MS = 30_000;
// The minute PSI averages over.
const DISK_BUSY_WINDOW_MS = 60_000;

/** Up to about an eighth coarser, so ordinary growth does not push an update every sample. */
function roundCoarsely(bytes: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0) return 0;
  const step = 2 ** Math.max(20, Math.floor(Math.log2(bytes)) - 3);
  return Math.ceil(bytes / step) * step;
}

/** Half a core below two cores, whole cores above; a busy agent never reads as 0 cores. */
function roundCores(cores: number): number {
  if (!Number.isFinite(cores) || cores <= 0) return 0;
  return cores < 2 ? Math.max(0.5, Math.round(cores * 2) / 2) : Math.round(cores);
}

/** Ranked by exact size: rounding first would tie close agents and could drop the largest. */
function heaviestAgents(
  agents: ReadonlyArray<HostPressureAgent>,
  by: "memory" | "cpu",
): ReadonlyArray<HostPressureAgent> {
  const size = (agent: HostPressureAgent) =>
    by === "memory" ? agent.memoryBytes : (agent.cpuCores ?? 0);
  return agents
    .filter((agent) => size(agent) > 0)
    .toSorted((left, right) => size(right) - size(left))
    .slice(0, HEAVIEST_AGENT_COUNT)
    .map((agent) => ({
      ...agent,
      memoryBytes: roundCoarsely(agent.memoryBytes),
      cpuCores: agent.cpuCores === null ? null : roundCores(agent.cpuCores),
    }));
}

const CGROUP_ROOT = "/sys/fs/cgroup";
const MAX_REPORTED_DISKS = 16;
// Node's default libuv threadpool has 4 workers; cap uncancelable native FS probes at 2 primary
// (for baseDir + worktreesDir) + 1 optional so stalled mounts never starve pressure checks or `/proc` I/O.
const MAX_IN_FLIGHT_PRIMARY_PROBES = 2;
const MAX_IN_FLIGHT_OPTIONAL_PROBES = 1;

export interface DiscoveredMount {
  readonly mount: string;
  readonly label?: string;
  readonly isT3Storage: boolean;
  /** Linux block device as major:minor, the key of udev's records and /proc/diskstats. */
  readonly device?: string;
}

const LINUX_STORAGE_FS_TYPES = new Set([
  "ext2",
  "ext3",
  "ext4",
  "xfs",
  "btrfs",
  "f2fs",
  "jfs",
  "reiserfs",
  "vfat",
  "exfat",
  "ntfs",
  "ntfs3",
  "fuseblk",
  "bcachefs",
  "apfs",
  "hfs",
  "hfsplus",
  "ufs",
  "nilfs2",
  "drvfs",
]);

const LINUX_IGNORED_MOUNT_PREFIXES = [
  "/boot",
  "/efi",
  "/recovery",
  "/snap",
  "/dev",
  "/proc",
  "/sys",
  "/run",
  "/etc",
  "/usr",
  "/var/lib/docker",
  "/var/lib/containers",
  "/var/lib/kubelet",
  "/var/lib/snapd",
  "/var/snap",
] as const;

const unescapeMountField = (value: string) =>
  value.replace(/\\([0-7]{3})/g, (_, oct: string) => String.fromCharCode(Number.parseInt(oct, 8)));

const normalizePosixPath = (path: string) =>
  path.length > 1 && path.endsWith("/") ? path.replace(/\/+$/, "") : path;

const posixPathContains = (parent: string, target: string) => {
  const base = normalizePosixPath(parent);
  const child = normalizePosixPath(target);
  return base === "/" || child === base || child.startsWith(`${base}/`);
};

const linuxMountDedupKey = (
  majorMinor: string,
  fsType: string,
  mountSource: string,
  mountPoint: string,
) => {
  if (majorMinor && (!majorMinor.startsWith("0:") || fsType === "9p")) return `dev:${majorMinor}`;
  if (mountSource.startsWith("/dev/")) return `src:${mountSource}`;
  return `mount:${mountPoint}`;
};

const prefersMountCandidate = (
  candidate: { readonly mount: string; readonly root: string },
  current: { readonly mount: string; readonly root: string },
) => {
  if ((candidate.mount === "/") !== (current.mount === "/")) return candidate.mount === "/";
  if ((candidate.root === "/") !== (current.root === "/")) return candidate.root === "/";
  if (candidate.mount.length !== current.mount.length) {
    return candidate.mount.length < current.mount.length;
  }
  return candidate.mount < current.mount;
};

/**
 * Local storage mounts from Linux `/proc/self/mountinfo`, deduplicated across bind mounts and
 * btrfs subvolumes. Matches `t3Dirs` before deduplicating so a bind mount such as
 * `~/.t3 -> /work/.t3` maps back to `/work`.
 */
export function parseLinuxMounts(
  mountInfo: string,
  t3Dirs: ReadonlyArray<string>,
): ReadonlyArray<DiscoveredMount> {
  interface RawLinuxMount {
    readonly mount: string;
    readonly root: string;
    readonly fsType: string;
    readonly source: string;
    readonly options: ReadonlyArray<string>;
    readonly superOptions: ReadonlyArray<string>;
    readonly key: string;
  }

  const visibleByMount = new Map<string, RawLinuxMount>();
  for (const line of mountInfo.split("\n")) {
    if (!line.trim()) continue;
    const fields = line.split(" ");
    const separator = fields.indexOf("-", 6);
    if (separator === -1) continue;
    const majorMinor = fields[2] ?? "";
    const root = unescapeMountField(fields[3] ?? "");
    const mount = normalizePosixPath(unescapeMountField(fields[4] ?? ""));
    if (!mount.startsWith("/")) continue;
    const options = (fields[5] ?? "").split(",");
    const fsType = fields[separator + 1] ?? "";
    const source = unescapeMountField(fields[separator + 2] ?? "");
    const superOptions = (fields[separator + 3] ?? "").split(/[,;]/);
    visibleByMount.set(mount, {
      mount,
      root,
      fsType,
      source,
      options,
      superOptions,
      key: linuxMountDedupKey(majorMinor, fsType, source, mount),
    });
  }
  const visible = [...visibleByMount.values()];

  const t3Keys = new Set<string>();
  for (const dir of t3Dirs) {
    let deepest: RawLinuxMount | null = null;
    for (const entry of visible) {
      if (!posixPathContains(entry.mount, dir)) continue;
      if (deepest === null || entry.mount.length > deepest.mount.length) deepest = entry;
    }
    if (deepest !== null) t3Keys.add(deepest.key);
  }

  const kept = new Map<string, RawLinuxMount>();
  for (const entry of visible) {
    const isWslDrive =
      entry.fsType === "9p" &&
      entry.superOptions.includes("aname=drvfs") &&
      entry.superOptions.some((option) => /^path=[A-Za-z]:\\?$/.test(option));
    if (!LINUX_STORAGE_FS_TYPES.has(entry.fsType) && !isWslDrive) continue;
    if (/^\/dev\/(?:loop|zram|ram|sr)\d*/.test(entry.source)) continue;
    if (entry.options.includes("ro") && entry.mount !== "/") continue;
    const isT3 = t3Keys.has(entry.key);
    if (
      !isT3 &&
      !posixPathContains("/run/media", entry.mount) &&
      LINUX_IGNORED_MOUNT_PREFIXES.some((prefix) => posixPathContains(prefix, entry.mount))
    ) {
      continue;
    }
    const existing = kept.get(entry.key);
    if (existing === undefined || prefersMountCandidate(entry, existing)) {
      kept.set(entry.key, entry);
    }
  }

  return [...kept.values()].map((entry) => ({
    mount: entry.mount,
    isT3Storage: t3Keys.has(entry.key),
  }));
}

/**
 * The block device (major:minor) under each mount point in Linux `/proc/self/mountinfo`, as
 * `parseLinuxMounts` sees it: the last mount on a point covers earlier ones. Virtual devices
 * (major 0: btrfs subvolumes, overlay, network) have no drive of their own and are left out.
 */
export function linuxMountDevices(mountInfo: string): ReadonlyMap<string, string> {
  const devices = new Map<string, string>();
  for (const line of mountInfo.split("\n")) {
    const fields = line.split(" ");
    const majorMinor = fields[2] ?? "";
    const mount = normalizePosixPath(unescapeMountField(fields[4] ?? ""));
    if (/^[1-9]\d*:\d+$/.test(majorMinor)) devices.set(mount, majorMinor);
    else devices.delete(mount);
  }
  return devices;
}

const darwinMountDedupKey = (device: string, fsType: string) => {
  if (fsType === "apfs") {
    const container = /^\/dev\/(disk\d+)s\d+/.exec(device)?.[1];
    if (container) return `apfs:${container}`;
  }
  return device;
};

/**
 * Local storage mounts from macOS `/sbin/mount`. Excludes `nobrowse` system/simulator volumes
 * and read-only disk images, and collapses volumes that share an APFS container.
 */
export function parseDarwinMounts(
  output: string,
  t3Dirs: ReadonlyArray<string>,
): ReadonlyArray<DiscoveredMount> {
  interface RawDarwinMount {
    readonly device: string;
    readonly mount: string;
    readonly fsType: string;
    readonly flags: ReadonlySet<string>;
    readonly key: string;
  }

  const parsed: Array<RawDarwinMount> = [];
  for (const line of output.split("\n")) {
    const match = /^(.+?) on (\/.*) \(([^()]+)\)$/.exec(line.trim());
    if (!match) continue;
    const device = match[1]!;
    const mount = normalizePosixPath(match[2]!);
    const parts = match[3]!.split(",").map((part) => part.trim());
    const fsType = parts[0] ?? "";
    const flags = new Set(parts.slice(1));
    parsed.push({
      device,
      mount,
      fsType,
      flags,
      key: darwinMountDedupKey(device, fsType),
    });
  }

  const t3Keys = new Set<string>();
  for (const dir of t3Dirs) {
    let deepest: RawDarwinMount | null = null;
    for (const entry of parsed) {
      if (!posixPathContains(entry.mount, dir)) continue;
      if (deepest === null || entry.mount.length > deepest.mount.length) deepest = entry;
    }
    if (deepest !== null) t3Keys.add(deepest.key);
  }

  const kept = new Map<string, RawDarwinMount>();
  for (const entry of parsed) {
    if (!entry.device.startsWith("/dev/")) continue;
    if (!entry.flags.has("local")) continue;
    if (entry.flags.has("nobrowse")) continue;
    if (entry.flags.has("read-only") && entry.mount !== "/") continue;
    const isT3 = t3Keys.has(entry.key);
    if (entry.mount !== "/" && !entry.mount.startsWith("/Volumes/") && !isT3) continue;
    const existing = kept.get(entry.key);
    if (
      existing === undefined ||
      prefersMountCandidate({ mount: entry.mount, root: "/" }, { mount: existing.mount, root: "/" })
    ) {
      kept.set(entry.key, entry);
    }
  }

  return [...kept.values()].map((entry) => {
    const volumeName = entry.mount.startsWith("/Volumes/")
      ? entry.mount.slice("/Volumes/".length).trim()
      : "";
    return {
      mount: entry.mount,
      ...(volumeName ? { label: volumeName } : {}),
      isT3Storage: t3Keys.has(entry.key),
    };
  });
}

const windowsDriveLetter = (path: string) => /^([A-Za-z]):/.exec(path.trim())?.[1]?.toUpperCase();

function buildWindowsMounts(
  drives: ReadonlyArray<WindowsFixedDrive>,
  t3Dirs: ReadonlyArray<string>,
): ReadonlyArray<DiscoveredMount> {
  const t3Letters = new Set<string>();
  for (const dir of t3Dirs) {
    const letter = windowsDriveLetter(dir);
    if (letter) t3Letters.add(letter);
  }
  const kept = new Map<string, DiscoveredMount>();
  for (const drive of drives) {
    const rawMount = drive.mount.trim();
    const rawLabel = drive.label.trim();
    if (!/^[A-Za-z]:\\?$/.test(rawMount)) continue;
    const letter = rawMount[0]!.toUpperCase();
    if (kept.has(letter)) continue;
    kept.set(letter, {
      mount: `${letter}:\\`,
      ...(rawLabel ? { label: rawLabel } : {}),
      isT3Storage: t3Letters.has(letter),
    });
  }
  return [...kept.values()];
}

/** Local fixed drives from PowerShell `[System.IO.DriveInfo]::GetDrives()` TSV output. */
function parseWindowsDrives(
  output: string,
  t3Dirs: ReadonlyArray<string>,
): ReadonlyArray<DiscoveredMount> {
  const drives: Array<WindowsFixedDrive> = [];
  for (const rawLine of output.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    const tab = rawLine.indexOf("\t");
    const mount = (tab === -1 ? rawLine : rawLine.slice(0, tab)).trim();
    const label = tab === -1 ? "" : rawLine.slice(tab + 1).trim();
    drives.push({ mount, label });
  }
  return buildWindowsMounts(drives, t3Dirs);
}

function cgroupNumber(text: string, pattern: RegExp): number | null {
  const value = pattern.exec(text)?.[1];
  return value === undefined ? null : Number(value);
}

const make = Effect.fn("makeHostResources")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const platform = yield* HostProcess.Platform;
  const hostEnv = yield* HostProcess.Environment;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const agentScope = yield* AgentScope.AgentScope;
  const nativeTelemetry = yield* NativeTelemetryClient.NativeTelemetryClient;
  const probes = yield* HostSystemProbes;
  const config = yield* Config.ServerConfig;
  const scope = yield* Scope.Scope;
  const levels = yield* Ref.make(CALM);
  const severeSince = yield* Ref.make<HostPressureSevereSince>({});
  const macWarning = yield* Ref.make<{ since: number; lastSeen: number; critical: boolean } | null>(
    null,
  );
  const lastSampledAt = yield* Ref.make<number | null>(null);
  const unreadSamples = yield* Ref.make({ memory: 0, cpu: 0, io: 0, disk: 0 });
  const lastHostCpu = yield* Ref.make<CpuReading | null>(null);
  const diskReadings = yield* Ref.make<ReadonlyArray<DiskReading>>([]);
  const lastAgentCpu = yield* Ref.make<{
    readonly at: number;
    readonly usage: ReadonlyMap<string, number>;
  } | null>(null);

  const readFile = (path: string) => fs.readFileString(path).pipe(Effect.orElseSucceed(() => ""));

  // cgroup v2 only; the server's own cgroup, which is `/` inside a container.
  const serverCgroup = Effect.gen(function* () {
    const path =
      platform === "linux"
        ? /^0::(\/.*)$/m.exec(yield* readFile("/proc/self/cgroup"))?.[1]
        : undefined;
    return path === undefined ? null : `${CGROUP_ROOT}${path.replace(/\/$/, "")}`;
  });

  const readCpuLimit = Effect.fnUntraced(function* (cgroup: string | null) {
    const cpuMax = cgroup
      ? /^(\d+) (\d+)$/.exec((yield* readFile(`${cgroup}/cpu.max`)).trim())
      : null;
    return {
      quota: cpuMax ? Number(cpuMax[1]) / Number(cpuMax[2]) : null,
      usage: cpuMax
        ? cgroupNumber(yield* readFile(`${cgroup}/cpu.stat`), /^usage_usec (\d+)$/m)
        : null,
    } satisfies CpuLimit;
  });

  const readServerCpu = Effect.fnUntraced(function* (
    cgroup: string | null,
    options?: { readonly ancestors: boolean },
  ) {
    // Affinity (cpuset) pins the server to some CPUs; idle CPUs outside it are of no use.
    const allowedCpus =
      platform === "linux"
        ? parseCpuList(
            /^Cpus_allowed_list:\s*(\S+)$/m.exec(yield* readFile("/proc/self/status"))?.[1] ?? "",
          )
        : null;
    const cpu =
      (allowedCpus ? pinnedCpu(yield* readFile("/proc/stat"), allowedCpus) : null) ??
      readCpu(probes.cpus);
    const ancestors = new Map<string, CpuLimit>();
    if (cgroup !== null && options?.ancestors) {
      for (
        let parent = cgroup.slice(0, cgroup.lastIndexOf("/"));
        parent.length >= CGROUP_ROOT.length;
        parent = parent.slice(0, parent.lastIndexOf("/"))
      ) {
        const limit = yield* readCpuLimit(parent);
        if (limit.quota !== null) ancestors.set(parent, limit);
      }
    }
    return {
      ...cpu,
      ...(yield* readCpuLimit(cgroup)),
      ancestors,
      at: yield* Clock.currentTimeMillis,
    } satisfies CpuReading;
  });

  // libuv cannot cancel started `statfs`/`realpath` calls; keep separate bounded budgets for primary
  // T3 storage (2) and optional discovery (1) so total probes stay below libuv's 4-worker default.
  type StatfsResult = {
    readonly blocks: number;
    readonly bsize: number;
    readonly bavail: number;
  } | null;
  const pendingStatfs = new Map<
    string,
    { readonly promise: Promise<StatfsResult>; timedOut: boolean }
  >();
  const pendingRealPath = new Set<string>();
  let inFlightPrimaryProbes = 0;
  let inFlightOptionalProbes = 0;

  const readDiskSpace = (directory: string, options?: { readonly optional?: boolean }) => {
    const optional = options?.optional === true;
    return Effect.suspend(() => {
      const existing = pendingStatfs.get(directory);
      if (existing !== undefined) {
        if (existing.timedOut) return Effect.succeed(null);
        return Effect.promise(() => existing.promise).pipe(
          Effect.timeoutOption("1 second"),
          Effect.map((stats) => (stats._tag === "Some" ? stats.value : null)),
        );
      }
      if (
        (optional && pendingRealPath.has(directory)) ||
        (optional
          ? inFlightOptionalProbes >= MAX_IN_FLIGHT_OPTIONAL_PROBES
          : inFlightPrimaryProbes >= MAX_IN_FLIGHT_PRIMARY_PROBES)
      ) {
        return Effect.succeed(null);
      }
      if (optional) inFlightOptionalProbes++;
      else inFlightPrimaryProbes++;
      // An unreadable volume is reported as unknown, not as an error.
      const entry = {
        promise: probes
          .statfs(directory)
          .catch(() => null)
          .finally(() => {
            pendingStatfs.delete(directory);
            if (optional) inFlightOptionalProbes--;
            else inFlightPrimaryProbes--;
          }),
        timedOut: false,
      };
      pendingStatfs.set(directory, entry);
      return Effect.promise(() => entry.promise).pipe(
        // A hung network mount must not hold the sample.
        Effect.timeoutOption("1 second"),
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            entry.timedOut = true;
          }),
        ),
        Effect.map((stats) => {
          if (stats._tag === "None") {
            entry.timedOut = true;
            return null;
          }
          return stats.value;
        }),
      );
    }).pipe(
      Effect.map((stats) => {
        if (stats === null) return null;
        const total = Math.round(stats.blocks * stats.bsize);
        const free = Math.min(total, Math.max(0, Math.round(stats.bavail * stats.bsize)));
        if (!Number.isSafeInteger(total) || !Number.isSafeInteger(free) || total < 0 || free < 0) {
          return null;
        }
        return { free, total };
      }),
    );
  };

  const pickWorstDiskSpace = (
    previous: HostPressureLevel,
    volumes: ReadonlyArray<{ readonly free: number; readonly total: number } | null>,
  ) => {
    const rank = (volume: { readonly free: number; readonly total: number }) =>
      RANK[diskLevel(previous, volume.free, volume.total)];
    return volumes.reduce<{ readonly free: number; readonly total: number } | null>(
      (chosen, volume) =>
        volume !== null &&
        (chosen === null ||
          rank(volume) > rank(chosen) ||
          (rank(volume) === rank(chosen) && volume.free < chosen.free))
          ? volume
          : chosen,
      null,
    );
  };

  const t3DiskDirs = [...new Set([config.baseDir, config.worktreesDir])];

  // The volume under the most pressure decides, so a severe small volume is not hidden by a larger one.
  const diskSpace = Effect.gen(function* () {
    const previous = (yield* Ref.get(levels)).disk;
    const volumes = yield* Effect.forEach(t3DiskDirs, (dir) => readDiskSpace(dir), {
      concurrency: MAX_IN_FLIGHT_PRIMARY_PROBES,
    });
    return pickWorstDiskSpace(previous, volumes);
  });

  const resolvedStorageDirs = new Map<string, string>();

  // Resolve symlinked storage dirs (e.g. `~/.t3 -> /work/.t3`) once per discovery TTL before matching mounts.
  const resolveStorageDir = (directory: string) =>
    Effect.promise<string | null>(() => {
      if (
        pendingRealPath.has(directory) ||
        pendingStatfs.has(directory) ||
        inFlightOptionalProbes >= MAX_IN_FLIGHT_OPTIONAL_PROBES
      ) {
        return Promise.resolve(null);
      }
      pendingRealPath.add(directory);
      inFlightOptionalProbes++;
      return probes
        .realpath(directory)
        .catch(() => null)
        .finally(() => {
          pendingRealPath.delete(directory);
          inFlightOptionalProbes--;
        });
    }).pipe(
      Effect.timeoutOption("500 millis"),
      Effect.map((result) => {
        if (result._tag === "Some" && result.value !== null) {
          resolvedStorageDirs.set(directory, result.value);
          return result.value;
        }
        return resolvedStorageDirs.get(directory) ?? directory;
      }),
    );

  const discoverSubprocessMounts = Effect.fn("HostResources.discoverMounts")(function* () {
    const resolvedDirs = yield* Effect.forEach(t3DiskDirs, resolveStorageDir, { concurrency: 1 });
    if (platform === "darwin") {
      const output = yield* spawner
        .string(ChildProcess.make("/sbin/mount", [], { stdin: "ignore", stderr: "ignore" }))
        .pipe(
          Effect.timeout("1 second"),
          Effect.orElseSucceed(() => ""),
        );
      return parseDarwinMounts(output, resolvedDirs);
    }
    if (platform === "win32") {
      const nativeDrives = yield* readWindowsFixedDrivesNative();
      if (nativeDrives !== null) {
        return buildWindowsMounts(nativeDrives, resolvedDirs);
      }
      const output = yield* spawner
        .string(
          ChildProcess.make(
            windowsPowerShellPath(hostEnv),
            [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); [System.IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady } | ForEach-Object { \"$($_.Name)`t$($_.VolumeLabel)\" }",
            ],
            { stdin: "ignore", stderr: "ignore" },
          ),
        )
        .pipe(
          // Windows PowerShell often needs several seconds to cold-start.
          Effect.timeout("15 seconds"),
          Effect.orElseSucceed(() => ""),
        );
      return parseWindowsDrives(output, resolvedDirs);
    }
    return [] as ReadonlyArray<DiscoveredMount>;
  });

  // Cache subprocess discovery on macOS/Windows (short TTL when empty so a slow cold start recovers).
  const subprocessMountCache = yield* Cache.makeWith(
    (_key: "mounts") => discoverSubprocessMounts(),
    {
      capacity: 1,
      timeToLive: (exit) =>
        Exit.isSuccess(exit) && exit.value.length > 0 && platform === "win32"
          ? Duration.minutes(5)
          : Duration.seconds(30),
    },
  );

  const discoverMounts = Effect.gen(function* () {
    if (platform === "linux") {
      // Read Linux mountinfo fresh so unmounted drives disappear immediately instead of probing their parent.
      const resolvedDirs = yield* Effect.forEach(t3DiskDirs, resolveStorageDir, { concurrency: 1 });
      const mountInfo = yield* readFile("/proc/self/mountinfo");
      const devices = linuxMountDevices(mountInfo);
      return parseLinuxMounts(mountInfo, resolvedDirs).map((entry): DiscoveredMount => {
        const device = devices.get(entry.mount);
        return device === undefined ? entry : { ...entry, device };
      });
    }
    // Await from a scope-owned fiber: the sample deadline would otherwise interrupt the lookup, so a
    // slow PowerShell start would never be cached and Windows would never list its other drives.
    const lookup = yield* Cache.get(subprocessMountCache, "mounts").pipe(Effect.forkIn(scope));
    return yield* Fiber.join(lookup);
  });

  // One small procfs file covers every drive; read before and after the sample's pause.
  const readDriveIo = Effect.gen(function* () {
    if (platform !== "linux") return null;
    const busyMillis = parseDiskStats(yield* readFile("/proc/diskstats"));
    return { busyMillis, at: yield* Clock.currentTimeMillis } satisfies DiskReading;
  });

  const readDriveModel = Effect.fnUntraced(function* (device: string, record: string) {
    let model = udevProperty(record, "ID_MODEL");
    if (model === null) {
      // An LVM or encrypted volume has no model of its own; the drive under it has.
      const [below] = yield* fs
        .readDirectory(`/sys/dev/block/${device}/slaves`)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      if (below === undefined) return null;
      const drive = (yield* readFile(`/sys/dev/block/${device}/slaves/${below}/dev`)).trim();
      model = udevProperty(yield* readFile(`/run/udev/data/b${drive}`), "ID_MODEL");
    }
    return model?.replaceAll("_", " ").trim() || null;
  });

  // udev's record of the device: one small file under /run, no process and no disk access.
  const readLinuxDrive = Effect.fnUntraced(function* (device: string) {
    const record = yield* readFile(`/run/udev/data/b${device}`);
    const label = udevProperty(record, "ID_FS_LABEL_ENC")
      ?.replace(/\\x([0-9a-f]{2})/gi, (_, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      )
      .trim();
    return { label: label || null, model: yield* readDriveModel(device, record) };
  });

  /** `io` holds drive readings from before and after the sample's pause, for how busy each was. */
  const sampleDisks = Effect.fnUntraced(function* (
    io: { readonly before: DiskReading; readonly after: DiskReading } | null,
  ) {
    const previous = (yield* Ref.get(levels)).disk;
    const primaryStats = yield* Effect.forEach(t3DiskDirs, (dir) => readDiskSpace(dir), {
      concurrency: MAX_IN_FLIGHT_PRIMARY_PROBES,
    });
    const disk = pickWorstDiskSpace(previous, primaryStats);
    const statsByPath = new Map(t3DiskDirs.map((dir, index) => [dir, primaryStats[index] ?? null]));
    let mounts: ReadonlyArray<DiscoveredMount> = [];
    // Reserve primary slots strictly for `t3DiskDirs`; run all optional discovery and mount probes
    // (T3-first) under one shared deadline so slow drives never starve pressure checks or the 5 s RPC.
    yield* Effect.gen(function* () {
      const discovered = yield* discoverMounts;
      mounts = [
        ...discovered.filter((entry) => entry.isT3Storage),
        ...discovered.filter((entry) => !entry.isT3Storage),
      ].slice(0, MAX_REPORTED_DISKS);
      const optionalMounts = mounts
        .filter((entry) => !statsByPath.has(entry.mount))
        .map((entry) => entry.mount);
      yield* Effect.forEach(
        optionalMounts,
        (mount) =>
          readDiskSpace(mount, { optional: true }).pipe(
            Effect.tap((stats) =>
              Effect.sync(() => {
                statsByPath.set(mount, stats);
              }),
            ),
          ),
        { concurrency: MAX_IN_FLIGHT_OPTIONAL_PROBES, discard: true },
      );
    }).pipe(Effect.timeoutOption(platform === "win32" ? "2 seconds" : "1500 millis"));
    const disks: Array<HostDiskSnapshot> = [];
    for (const entry of mounts) {
      const stats = statsByPath.get(entry.mount) ?? null;
      if (stats === null || stats.total <= 0) continue;
      const drive = entry.device === undefined ? null : yield* readLinuxDrive(entry.device);
      const label = entry.label ?? drive?.label;
      const busy =
        entry.device === undefined || io === null
          ? null
          : deviceBusyBetween(io.before, io.after, entry.device);
      disks.push({
        mount: entry.mount,
        ...(label ? { label } : {}),
        freeBytes: stats.free,
        totalBytes: stats.total,
        ...(entry.isT3Storage ? { isT3Storage: true } : {}),
        ...(drive?.model ? { model: drive.model } : {}),
        ...(busy === null ? {} : { busy }),
      });
    }
    disks.sort((left, right) => {
      const t3Delta = Number(right.isT3Storage === true) - Number(left.isT3Storage === true);
      if (t3Delta !== 0) return t3Delta;
      if (right.totalBytes !== left.totalBytes) return right.totalBytes - left.totalBytes;
      return left.mount.localeCompare(right.mount);
    });
    return { disk, disks };
  });

  // A device stays under its mount, so a directory is resolved once. The null left by a stat
  // that hangs on a dead mount keeps another from starting every sample.
  const blockDeviceStats = new Map<string, string | null>();
  const blockDeviceStat = (directory: string) =>
    Effect.suspend(() => {
      const known = blockDeviceStats.get(directory);
      if (known !== undefined) return Effect.succeed(known);
      blockDeviceStats.set(directory, null);
      return fs.stat(directory).pipe(
        Effect.map(({ dev }) => {
          // Linux dev_t, as glibc packs it; /sys/dev/block is keyed by major:minor.
          const major = ((dev >> 32n) & 0xfffff000n) | ((dev >> 8n) & 0xfffn);
          const minor = ((dev >> 12n) & 0xffffff00n) | (dev & 0xffn);
          const path = `/sys/dev/block/${major}:${minor}/stat`;
          blockDeviceStats.set(directory, path);
          return path;
        }),
        // A directory that does not exist yet is tried again.
        Effect.orElseSucceed(() => (blockDeviceStats.delete(directory), null)),
        Effect.timeoutOption("1 second"),
        Effect.map(Option.getOrNull),
      );
    });

  // Null unless every directory sits on a block device with counters (not NFS, btrfs or overlay):
  // a disk left out could be the one that stalls.
  const readDiskBusy = Effect.gen(function* () {
    const busyMillis = new Map<string, number>();
    for (const directory of new Set([config.baseDir, config.worktreesDir])) {
      const path = yield* blockDeviceStat(directory);
      if (path === null) return null;
      const ticks = ioTicks(yield* readFile(path));
      if (ticks === null) return null;
      busyMillis.set(path, ticks);
    }
    return { busyMillis, at: yield* Clock.currentTimeMillis } satisfies DiskReading;
  });

  /** How busy T3's disks were over up to the last minute, read while host PSI would raise a level. */
  const diskBusy = Effect.gen(function* () {
    let latest = yield* readDiskBusy;
    if (latest === null) return null;
    const at = latest.at;
    const recent = (yield* Ref.get(diskReadings)).filter(
      (reading) => at - reading.at <= DISK_BUSY_WINDOW_MS,
    );
    let earliest = recent[0];
    if (earliest === undefined) {
      // No recent reading to compare with, as on the first sample: take a second one now.
      earliest = latest;
      yield* Effect.sleep("200 millis");
      latest = yield* readDiskBusy;
      if (latest === null) return null;
    }
    yield* Ref.set(diskReadings, [...recent, latest]);
    return diskBusyBetween(earliest, latest);
  });

  const PCI_DEVICES = "/sys/bus/pci/devices";
  const builtInGraphics = Effect.fnUntraced(function* (card: string) {
    const address = (yield* fs
      .readLink(`/sys/class/drm/${card}/device`)
      .pipe(Effect.orElseSucceed(() => "")))
      .split("/")
      .at(-1);
    if (address === undefined || !/^[\da-f]{4}:[\da-f]{2}:[\da-f]{2}\.[0-7]$/.test(address)) {
      return false;
    }
    const bus = address.slice(0, address.lastIndexOf(":") + 1);
    const neighbours = (yield* fs
      .readDirectory(PCI_DEVICES)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))).filter(
      (other) => other !== address && other.startsWith(bus),
    );
    return isBuiltInGraphics(
      address,
      yield* Effect.forEach(neighbours, (other) =>
        readFile(`${PCI_DEVICES}/${other}/class`).pipe(
          Effect.map((deviceClass) => ({ address: other, deviceClass: deviceClass.trim() })),
        ),
      ),
    );
  });

  // Only cards, not the processor's own graphics, and only drivers that publish their load in
  // sysfs, as amdgpu does; asking a vendor tool would start a process every sample.
  const readGpus = Effect.gen(function* () {
    const cards = (yield* fs
      .readDirectory("/sys/class/drm")
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => [])))
      .filter((name) => /^card\d+$/.test(name))
      .toSorted()
      .slice(0, MAX_GPUS);
    const gpus = yield* Effect.forEach(cards, (card) =>
      Effect.gen(function* () {
        const read = (file: string) =>
          readFile(`/sys/class/drm/${card}/device/${file}`).pipe(Effect.map((text) => text.trim()));
        const number = (text: string) => (/^\d+$/.test(text) ? Number(text) : null);
        const busyPercent = number(yield* read("gpu_busy_percent"));
        const memoryTotalBytes = number(yield* read("mem_info_vram_total"));
        if (busyPercent === null && memoryTotalBytes === null) return null;
        if (yield* builtInGraphics(card)) return null;
        return {
          id: card,
          vendor: GPU_VENDORS[yield* read("vendor")] ?? null,
          utilization: busyPercent === null ? null : Math.min(1, busyPercent / 100),
          memoryUsedBytes:
            memoryTotalBytes === null ? null : number(yield* read("mem_info_vram_used")),
          memoryTotalBytes,
        } satisfies HostGpu;
      }),
    );
    return gpus.filter((gpu) => gpu !== null);
  });

  // Untraced: it runs every few seconds while a client listens.
  const samplePressure = Effect.fnUntraced(function* () {
    const linux = platform === "linux";
    const agents = linux ? yield* agentScope.controlGroups : undefined;
    // Without the agents slice, agents run in the server's cgroup (the container, in one), and
    // host PSI also counts other cgroups stalled at their own limits, so that cgroup's PSI counts.
    const serverCgroupPath = linux && agents === undefined ? yield* serverCgroup : null;
    const serverMemoryPsi =
      serverCgroupPath === null ? "" : yield* readFile(`${serverCgroupPath}/memory.pressure`);
    const memoryPsi = linux ? serverMemoryPsi || (yield* readFile("/proc/pressure/memory")) : "";
    const cpuPsi = linux ? yield* readFile("/proc/pressure/cpu") : "";
    // Host I/O PSI counts threads idling on io_uring (e.g. Ghostty) as stalled with the disk idle.
    const ioCgroup = agents === undefined ? serverCgroupPath : `${CGROUP_ROOT}${agents.slice}`;
    const ioPsi = linux
      ? (ioCgroup === null ? "" : yield* readFile(`${ioCgroup}/io.pressure`)) ||
        (yield* readFile(`${CGROUP_ROOT}/io.pressure`)) ||
        (yield* readFile("/proc/pressure/io"))
      : "";
    const agentsPsi =
      agents === undefined ? "" : yield* readFile(`/sys/fs/cgroup${agents.slice}/memory.pressure`);
    const meminfo = agents === undefined ? "" : yield* readFile("/proc/meminfo");
    const memoryAvailable = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo)?.[1];
    const memoryTotal = /^MemTotal:\s+(\d+)\s+kB$/m.exec(meminfo)?.[1];
    // The running sidecar reads it: under pressure a newly spawned `sysctl` may never start.
    const darwinMemoryLevel =
      platform === "darwin"
        ? yield* nativeTelemetry.memoryPressureLevel.pipe(Effect.orElseSucceed(() => null))
        : null;
    const cpuSome = psiAverage(cpuPsi, "some", "avg60");
    // Windows reports a zero load average, which would read as calm.
    const loadPerCpu =
      cpuSome === null && platform !== "win32"
        ? probes.loadavg()[0]! / Math.max(1, probes.availableParallelism())
        : null;
    const previous = yield* Ref.get(levels);
    // Host PSI also counts tasks a cgroup outside T3 holds back at its own cpu.max, so a level it
    // would raise is checked against the CPUs and the quotas the server itself has.
    const cgroup =
      cpuSome !== null && cpuPsiLevel(previous.cpu, cpuSome) !== "none"
        ? yield* serverCgroup
        : undefined;
    // Load can far exceed busy CPUs (Linux counts disk waits; a swapping Mac read 9.6 on 8 cores
    // at 85% idle), so it means work waits for a CPU only while the CPUs are nearly all busy.
    let hostCpu =
      loadPerCpu !== null
        ? {
            ...readCpu(probes.cpus),
            quota: null,
            usage: null,
            ancestors: new Map<string, CpuLimit>(),
            at: yield* Clock.currentTimeMillis,
          }
        : cgroup !== undefined
          ? yield* readServerCpu(cgroup, { ancestors: true })
          : null;
    let cpuIdle = cpuIdleBetween(yield* Ref.get(lastHostCpu), hostCpu);
    if (cgroup !== undefined && cpuIdle === null) {
      // No recent reading to compare with, as on the first sample: take a second one now.
      const earlier = hostCpu;
      yield* Effect.sleep("200 millis");
      hostCpu = yield* readServerCpu(cgroup, { ancestors: true });
      cpuIdle = cpuIdleBetween(earlier, hostCpu);
    }
    yield* Ref.set(lastHostCpu, hostCpu);
    const disk = yield* diskSpace;
    const ioFull = psiAverage(ioPsi, "full", "avg60");
    const ioBusy =
      ioFull !== null && ioPsiLevel(previous.io, ioFull) !== "none" ? yield* diskBusy : null;
    const sample: PressureSample = {
      memorySome: psiAverage(memoryPsi, "some", "avg10"),
      memoryFull: psiAverage(memoryPsi, "full", "avg10"),
      agentsMemoryFull: psiAverage(agentsPsi, "full", "avg10"),
      memoryAvailableShare:
        memoryAvailable === undefined || memoryTotal === undefined || Number(memoryTotal) === 0
          ? null
          : Number(memoryAvailable) / Number(memoryTotal),
      darwinMemoryLevel,
      cpuSome,
      ioFull,
      ioBusy,
      loadPerCpu,
      cpuIdle,
      diskFreeBytes: disk?.free ?? null,
      diskTotalBytes: disk?.total ?? null,
    };
    const unread = yield* Ref.updateAndGet(unreadSamples, (counts) => ({
      memory:
        sample.memorySome === null &&
        sample.memoryFull === null &&
        sample.agentsMemoryFull === null &&
        darwinMemoryLevel === null
          ? counts.memory + 1
          : 0,
      cpu: cpuSome === null && (loadPerCpu === null || cpuIdle === null) ? counts.cpu + 1 : 0,
      io: sample.ioFull === null ? counts.io + 1 : 0,
      disk: disk === null ? counts.disk + 1 : 0,
    }));
    const graded = nextPressureLevels(previous, sample);
    // A dead sidecar or a vanished mount must not leave a warning up long after it ended.
    const next = {
      memory: unread.memory >= MAX_UNREAD_PRESSURE_SAMPLES ? "none" : graded.memory,
      cpu: unread.cpu >= MAX_UNREAD_PRESSURE_SAMPLES ? "none" : graded.cpu,
      io: unread.io >= MAX_UNREAD_PRESSURE_SAMPLES ? "none" : graded.io,
      disk: unread.disk >= MAX_UNREAD_PRESSURE_SAMPLES ? "none" : graded.disk,
    } satisfies PressureLevels;
    yield* Ref.set(levels, next);
    const now = yield* Clock.currentTimeMillis;
    const sampledBefore = yield* Ref.getAndSet(lastSampledAt, now);
    const unwatched = sampledBefore === null || now - sampledBefore > EPISODE_GAP_MS;
    const since = yield* Ref.updateAndGet(severeSince, (previous) =>
      Object.fromEntries(
        HOST_PRESSURE_KINDS.flatMap((kind) =>
          next[kind] === "severe"
            ? [[kind, (unwatched ? undefined : previous[kind]) ?? now] as const]
            : [],
        ),
      ),
    );

    // CPU use is a difference of two readings, so it is read every sample while the scopes exist.
    const cpuUsage = new Map(
      agents === undefined
        ? []
        : yield* Effect.forEach(agents.scopes, (scope) =>
            readFile(`/sys/fs/cgroup${scope.path}/cpu.stat`).pipe(
              Effect.map(
                (stat) => [scope.path, cgroupNumber(stat, /^usage_usec (\d+)$/m)] as const,
              ),
            ),
          ),
    );
    const previousCpu = yield* Ref.getAndSet(lastAgentCpu, {
      at: now,
      usage: new Map(
        [...cpuUsage].flatMap(([path, usage]) => (usage === null ? [] : [[path, usage] as const])),
      ),
    });
    const elapsedMicros =
      previousCpu === null || now - previousCpu.at > CPU_SAMPLE_MAX_AGE_MS
        ? null
        : (now - previousCpu.at) * 1000;
    const macMemory = platform === "darwin" && next.memory !== "none";
    const footprints =
      macMemory && nativeTelemetry.processFootprints
        ? yield* nativeTelemetry.processFootprints.pipe(Effect.orElseSucceed(() => []))
        : [];
    const appBytes = footprints.reduce((total, row) => total + (row.footprintBytes ?? 0), 0);
    const overLimit = appBytes > MAC_MEMORY_WARNING_BYTES;
    const roots = agentScope.processes?.roots;
    const macAgents = overLimit && roots?.size ? macAgentUsage(roots, footprints) : [];
    // One normal poll can be a blip. Two clear the dismissal even inside the episode gap.
    if (platform === "darwin" && previous.memory === "none" && next.memory === "none") {
      yield* Ref.set(macWarning, null);
    }
    const critical = next.memory === "severe";
    const warning = overLimit
      ? yield* Ref.updateAndGet(macWarning, (last) => ({
          since:
            !last || now - last.lastSeen > EPISODE_GAP_MS || (critical && !last.critical)
              ? now
              : last.since,
          lastSeen: now,
          critical,
        }))
      : null;
    const agentUsage =
      agents === undefined || (next.memory === "none" && next.cpu === "none")
        ? macAgents
        : yield* Effect.forEach(agents.scopes, (scope) =>
            readFile(`/sys/fs/cgroup${scope.path}/memory.current`).pipe(
              Effect.map((text): HostPressureAgent => {
                const usage = cpuUsage.get(scope.path);
                const before = previousCpu?.usage.get(scope.path);
                return {
                  threadId: scope.threadId === undefined ? null : ThreadId.make(scope.threadId),
                  agent: scope.agent,
                  memoryBytes: Number(text.trim()) || 0,
                  cpuCores:
                    elapsedMicros === null ||
                    elapsedMicros <= 0 ||
                    usage === null ||
                    usage === undefined ||
                    before === undefined
                      ? null
                      : Math.max(0, usage - before) / elapsedMicros,
                };
              }),
            ),
          );
    const pressure = {
      ...next,
      ...(macMemory
        ? {
            macOSMemory: warning
              ? {
                  since: warning.since,
                  agentBytes:
                    macAgents.length === 0
                      ? null
                      : roundCoarsely(macAgents.reduce((sum, agent) => sum + agent.memoryBytes, 0)),
                }
              : null,
          }
        : {}),
      diskFreeBytes: next.disk === "none" || disk === null ? null : roundCoarsely(disk.free),
      severeSince: since,
    };
    return {
      ...pressure,
      heaviestAgents: heaviestAgents(agentUsage, hostPressureRanking(pressure)),
    } satisfies HostPressure;
  });

  const sample = Effect.fn("HostResources.sample")(function* () {
    const cgroup = yield* serverCgroup;
    const driveIoBefore = yield* readDriveIo;
    const previousCpu = yield* readServerCpu(cgroup);
    yield* Effect.sleep("200 millis");
    const cpu = yield* readServerCpu(cgroup);
    const driveIoAfter = yield* readDriveIo;
    const elapsedMicros = (cpu.at - previousCpu.at) * 1000;
    const totalDelta = cpu.total - previousCpu.total;
    const idleDelta = cpu.idle - previousCpu.idle;
    let cpuCount = cpu.count;
    const hostUtilization =
      previousCpu.count === cpu.count && totalDelta > 0 && idleDelta >= 0
        ? Math.min(1, Math.max(0, 1 - idleDelta / totalDelta))
        : null;
    let cpuUtilization = hostUtilization;
    if (cpu.quota !== null) {
      const capacity = Math.min(cpu.quota, cpu.count);
      cpuCount = Math.max(1, Math.floor(capacity));
      const cgroupIdle =
        previousCpu.usage !== null && cpu.usage !== null && elapsedMicros > 0
          ? capacity - (cpu.usage - previousCpu.usage) / elapsedMicros
          : null;
      // Agents can run in sibling cgroups (agentScope.ts), so a busy host still counts.
      const hostIdle = hostUtilization === null ? null : cpu.count * (1 - hostUtilization);
      const idle =
        cgroupIdle === null || hostIdle === null
          ? (cgroupIdle ?? hostIdle)
          : Math.min(cgroupIdle, hostIdle);
      cpuUtilization = idle === null ? null : Math.min(1, Math.max(0, 1 - idle / capacity));
    }

    let totalMemoryBytes = probes.totalmem();
    // On Windows libuv returns GlobalMemoryStatusEx.ullAvailPhys, including standby memory.
    let availableMemoryBytes = probes.freemem();
    if (platform === "linux") {
      const meminfo = yield* readFile("/proc/meminfo");
      const available = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo)?.[1];
      if (available) availableMemoryBytes = Number(available) * 1024;
    } else if (platform === "darwin") {
      const output = yield* spawner
        .string(ChildProcess.make("/usr/bin/vm_stat", [], { stdin: "ignore", stderr: "ignore" }))
        .pipe(
          Effect.timeout("1 second"),
          Effect.orElseSucceed(() => ""),
        );
      availableMemoryBytes = darwinAvailableMemory(output) ?? availableMemoryBytes;
    }
    // Agents in a slice outside the server's cgroup use host memory, not the server's memory.max.
    const agents = cgroup ? yield* agentScope.controlGroups : undefined;
    const agentsOutsideServer =
      agents !== undefined && !`${CGROUP_ROOT}${agents.slice}/`.startsWith(`${cgroup}/`);
    const memoryMax =
      cgroup && !agentsOutsideServer
        ? cgroupNumber(yield* readFile(`${cgroup}/memory.max`), /^(\d+)$/m)
        : null;
    const memoryCurrent =
      memoryMax === null
        ? null
        : cgroupNumber(yield* readFile(`${cgroup}/memory.current`), /^(\d+)$/m);
    // Without usage, a capped total would read as a near-empty cgroup; keep host values instead.
    if (memoryMax !== null && memoryCurrent !== null) {
      totalMemoryBytes = Math.min(totalMemoryBytes, memoryMax);
      // inactive_file is page cache the kernel reclaims before hitting memory.max.
      const stat = yield* readFile(`${cgroup}/memory.stat`);
      const reclaimable = cgroupNumber(stat, /^inactive_file (\d+)$/m) ?? 0;
      availableMemoryBytes = Math.min(
        availableMemoryBytes,
        memoryMax - (memoryCurrent - reclaimable),
      );
    }
    const { disk, disks } = yield* sampleDisks(
      driveIoBefore === null || driveIoAfter === null
        ? null
        : { before: driveIoBefore, after: driveIoAfter },
    );
    const gpus = platform === "linux" ? yield* readGpus : [];
    return {
      sampledAt: DateTime.toEpochMillis(yield* DateTime.now),
      cpuUtilization,
      cpuCount,
      availableMemoryBytes: Math.min(totalMemoryBytes, Math.max(0, availableMemoryBytes)),
      totalMemoryBytes,
      diskFreeBytes: disk?.free ?? null,
      diskTotalBytes: disk?.total ?? null,
      ...(disks.length > 0 ? { disks } : {}),
      ...(gpus.length > 0 ? { gpus } : {}),
    };
  });

  const cache = yield* Cache.make({
    capacity: 1,
    lookup: (_key: "host") => sample(),
    timeToLive: "5 seconds",
  });
  const pressure = yield* Stream.fromEffectSchedule(
    samplePressure(),
    Schedule.spaced(PRESSURE_INTERVAL),
  ).pipe(
    Stream.changesWith((previous, next) => JSON.stringify(previous) === JSON.stringify(next)),
    Stream.share({ capacity: 1, strategy: "sliding", replay: 1 }),
  );
  const readPressure = Stream.runHead(pressure).pipe(
    Effect.map((latest) => (latest._tag === "Some" ? latest.value : CALM_HOST_PRESSURE)),
  );
  return HostResources.of({ read: Cache.get(cache, "host"), pressure, readPressure });
});

export const layer = Layer.effect(HostResources, make());
