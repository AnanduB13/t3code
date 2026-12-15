import {
  type HostDiskSnapshot,
  type HostPressureLevel,
  type HostResourcesSnapshot,
  hostDiskSpaceLevel,
} from "@t3tools/contracts";

export const percentOf = (fraction: number) => Math.round(Math.max(0, Math.min(1, fraction)) * 100);

const WINDOWS_DRIVE_ROOT = /^([A-Za-z]):\\?$/;

/** A Windows drive by label and letter; elsewhere its label, else the last part of its mount. */
function hostDiskName(disk: Pick<HostDiskSnapshot, "mount" | "label">): string | null {
  const driveMatch = WINDOWS_DRIVE_ROOT.exec(disk.mount);
  if (driveMatch) {
    const drive = `${driveMatch[1]!.toUpperCase()}:`;
    return disk.label ? `${disk.label} (${drive})` : drive;
  }
  return disk.label ?? disk.mount.split("/").findLast((segment) => segment !== "") ?? null;
}

export interface HostDriveRow {
  readonly key: string;
  /** Null for a root volume without a label, and for T3's storage outside the listed drives. */
  readonly name: string | null;
  /** Null for T3's storage outside the listed drives. */
  readonly mount: string | null;
  readonly model: string | null;
  readonly freeBytes: number;
  readonly totalBytes: number;
  readonly usedPercent: number;
  /** Share of the sample it had a read or write in flight; null where the server cannot tell. */
  readonly busy: number | null;
  readonly spaceLevel: HostPressureLevel;
  readonly isT3Storage: boolean;
}

/**
 * A row per drive the server lists, in its order (T3's storage first). When T3's storage is not
 * among them, as from an older server or with data on a network volume, a row for it leads,
 * colored by the server's disk pressure, so the panel never leaves out the storage agents need.
 */
export function hostDriveRows(
  snapshot: Pick<HostResourcesSnapshot, "diskFreeBytes" | "diskTotalBytes" | "disks">,
  diskPressure: HostPressureLevel | undefined,
): ReadonlyArray<HostDriveRow> {
  const rows: Array<HostDriveRow> = [];
  for (const disk of snapshot.disks ?? []) {
    if (disk.totalBytes <= 0) continue;
    const freeBytes = Math.min(disk.totalBytes, Math.max(0, disk.freeBytes));
    rows.push({
      key: disk.mount,
      name: hostDiskName(disk),
      mount: disk.mount,
      model: disk.model ?? null,
      freeBytes,
      totalBytes: disk.totalBytes,
      usedPercent: percentOf((disk.totalBytes - freeBytes) / disk.totalBytes),
      busy: disk.busy ?? null,
      spaceLevel: hostDiskSpaceLevel(freeBytes, disk.totalBytes),
      isT3Storage: disk.isT3Storage === true,
    });
  }
  const free = snapshot.diskFreeBytes ?? null;
  const total = snapshot.diskTotalBytes ?? null;
  if (rows.some((row) => row.isT3Storage) || free === null || total === null || total <= 0) {
    return rows;
  }
  const t3Free = Math.min(total, Math.max(0, free));
  return [
    {
      key: "t3-storage",
      name: null,
      mount: null,
      model: null,
      freeBytes: t3Free,
      totalBytes: total,
      usedPercent: percentOf((total - t3Free) / total),
      busy: null,
      spaceLevel: diskPressure ?? "none",
      isT3Storage: true,
    },
    ...rows,
  ];
}
