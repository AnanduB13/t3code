import { describe, expect, it } from "vite-plus/test";

import { hostDriveRows } from "./ThreadDetailsMachineLoad.logic";

const GiB = 1024 ** 3;

describe("hostDriveRows", () => {
  it("names each drive by label, else by where it is mounted, and grades its free space", () => {
    const rows = hostDriveRows(
      {
        diskFreeBytes: 100 * GiB,
        diskTotalBytes: 500 * GiB,
        disks: [
          { mount: "/", freeBytes: 100 * GiB, totalBytes: 500 * GiB, isT3Storage: true },
          { mount: "/srv/nas", label: "Backup", freeBytes: 2 * GiB, totalBytes: 4000 * GiB },
          { mount: "/mnt/scratch", freeBytes: 10 * GiB, totalBytes: 100 * GiB, busy: 0.7 },
          { mount: "D:\\", label: "Games", freeBytes: 400 * GiB, totalBytes: 1000 * GiB },
        ],
      },
      "none",
    );

    expect(rows.map(({ name, spaceLevel, busy }) => ({ name, spaceLevel, busy }))).toEqual([
      { name: null, spaceLevel: "none", busy: null },
      { name: "Backup", spaceLevel: "severe", busy: null },
      { name: "scratch", spaceLevel: "elevated", busy: 0.7 },
      { name: "Games (D:)", spaceLevel: "none", busy: null },
    ]);
  });

  it("leads with T3's storage when the server does not list it among the drives", () => {
    const fromOlderServer = hostDriveRows(
      { diskFreeBytes: 3 * GiB, diskTotalBytes: 500 * GiB },
      "severe",
    );
    expect(fromOlderServer).toMatchObject([
      { name: null, mount: null, isT3Storage: true, spaceLevel: "severe", usedPercent: 99 },
    ]);

    const onNetworkVolume = hostDriveRows(
      {
        diskFreeBytes: 300 * GiB,
        diskTotalBytes: 500 * GiB,
        disks: [{ mount: "/", freeBytes: 50 * GiB, totalBytes: 100 * GiB }],
      },
      "none",
    );
    expect(onNetworkVolume.map((row) => row.mount)).toEqual([null, "/"]);
  });
});
