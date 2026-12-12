import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';

import { GiB, MiB, parseSize } from '@vivienneos/builder';
import {
  InstallError, info, read, tryRead, unmount,
} from '@vivienneos/builder/system';

import type { Partitions } from '../config.ts';


// ========================================================================= //
//                                 THE STICK                                 //
// ========================================================================= //

/**
 * The stick to erase, checked and confirmed by the user. Runs before the
 * build, so the long build only starts once the stick is settled.
 * `protect`: paths whose disks must never be erased (the build folder,
 * this program, the ISO ...).
 */
export async function checkStick(device: string, p: Partitions, o: {
  allowAnyDisk: boolean,
  protect: string[],
}): Promise<Disk> {
  const disk = await findTarget(device, {
    allowAnyDisk: o.allowAnyDisk,
    minSize: minStickSize(parseSize(p.efi_size)!, parseSize(p.live_size)!,
      p.persistence_size === null ? null : parseSize(p.persistence_size)),
    protect: ['/', '/run/live/medium', ...o.protect],
  });
  if (!await confirmErase(disk)) {
    throw new InstallError('Stopped. Nothing was changed.');
  }
  // Now, not after the long build: if it can't be closed, you hear at once.
  await unmountDisk(disk.path);
  return disk;
}

/**
 * Close whatever the desktop opened from the stick. Never forced: if
 * something is using it, this stops and says so.
 */
export async function unmountDisk(dev: string): Promise<void> {
  for (const m of allMounts(await lsblk(dev))) {
    info(`Unmounting ${m}`);
    await unmount(m, false);
  }
}


// ========================================================================= //
//                                   TYPES                                   //
// ========================================================================= //

export interface Disk {
  path: string;
  size: number;
  model: string;
  serial: string;
  tran: string;
  removable: boolean;
  mounts: string[];
}

interface LsblkDev {
  path: string;
  type: string;
  size: number;
  tran: string | null;
  rm: boolean | string;
  model: string | null;
  serial: string | null;
  mountpoints?: (string | null)[];
  children?: LsblkDev[];
}


// ========================================================================= //
//                             FINDING THE DISK                              //
// ========================================================================= //

async function lsblk(dev: string): Promise<LsblkDev> {
  const out = await read('lsblk', ['--json', '--bytes', '--output',
    'PATH,TYPE,SIZE,TRAN,RM,MODEL,SERIAL,MOUNTPOINTS', dev]);
  const dev0 = (JSON.parse(out) as { blockdevices: LsblkDev[] })
    .blockdevices[0];
  if (!dev0) {
    throw new InstallError(`${dev}: lsblk doesn't know this device`);
  }
  return dev0;
}

/**
 * Every mount point on the disk and its partitions.
 */
function allMounts(d: LsblkDev): string[] {
  return [
    ...(d.mountpoints ?? []).filter((m): m is string => !!m),
    ...(d.children ?? []).flatMap(allMounts),
  ];
}

/**
 * The device paths of the disk and its partitions.
 */
function allPaths(d: LsblkDev): string[] {
  return [d.path, ...(d.children ?? []).flatMap(allPaths)];
}

function readSys(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

/**
 * The whole disks that a file or folder is stored on.
 */
async function disksHolding(file: string): Promise<string[]> {
  const src = await tryRead('findmnt', ['-n', '-o', 'SOURCE', '-T', file]);
  if (!src || !src.startsWith('/dev/')) {
    return [];
  }
  // -s walks from the partition (or LVM/LUKS device) down to the disks.
  const out = await tryRead('lsblk', ['-s', '-n', '-r', '-p', '-o',
    'PATH,TYPE', src.replace(/\[.*\]$/, '')]);
  return (out ?? '').split('\n').map(l => l.split(' '))
    .filter(([, type]) => type === 'disk').map(([p]) => p!);
}

/**
 * Check the target is a whole USB or SD disk, big enough, and not holding
 * anything the build needs. Returns what's known about it, for the
 * confirmation and the re-check right before erasing.
 */
async function findTarget(device: string, opts: {
  allowAnyDisk: boolean,
  minSize: number,
  protect: string[],
}): Promise<Disk> {
  let real: string;
  try {
    real = fs.realpathSync(device);
  } catch {
    throw new InstallError(`${device}: no such device. List disks with: ` +
      'lsblk -d -o NAME,SIZE,TRAN,MODEL');
  }
  if (!fs.statSync(real).isBlockDevice()) {
    throw new InstallError(`${device} isn't a disk device`);
  }
  const d = await lsblk(real);
  if (d.type !== 'disk') {
    const kind = d.type === 'part' ? 'partition' : d.type;
    throw new InstallError(`${device} is a ${kind}, not a whole disk. ` +
      `Give the disk itself, e.g. /dev/sdb rather than /dev/sdb1.`);
  }
  const disk: Disk = {
    path: d.path,
    size: d.size,
    model: (d.model ?? '').trim(),
    serial: (d.serial ?? '').trim(),
    tran: d.tran ?? '',
    removable: d.rm === true || d.rm === '1',
    mounts: allMounts(d),
  };

  // Built-in eMMC drives are "mmc" too; only a real SD card says "SD".
  const name = path.basename(disk.path);
  const sd = (disk.tran === 'mmc' || name.startsWith('mmcblk')) &&
    readSys(`/sys/block/${name}/device/type`) === 'SD';
  const usbOrSd = disk.tran === 'usb' || sd;
  if (!usbOrSd && !opts.allowAnyDisk) {
    throw new InstallError(`${disk.path} (${describe(disk)}) isn't a USB ` +
      `or SD disk. If you're sure, add --allow-any-disk.`);
  }
  if (disk.size < opts.minSize) {
    throw new InstallError(`${disk.path} is ${gb(disk.size)}; these ` +
      `settings need at least ${gb(opts.minSize)}.`);
  }
  // In use by this PC: mounted anywhere other than the desktop's own
  // folders for removable drives, or used as swap.
  const inUse = disk.mounts.filter(m => !/^\/(run\/)?media\//.test(m));
  if (inUse.length > 0) {
    throw new InstallError(`${disk.path} is in use by this PC (mounted at ` +
      `${inUse.join(', ')}). Pick another disk, or unmount it first.`);
  }
  const swaps = fs.readFileSync('/proc/swaps', 'utf8').split('\n').slice(1)
    .map(l => l.split(/\s+/)[0]).filter(Boolean);
  if (allPaths(d).some(p => swaps.includes(p))) {
    throw new InstallError(`${disk.path} is used as swap by this PC. ` +
      'Pick another disk.');
  }
  for (const p of opts.protect.filter(p => fs.existsSync(p))) {
    if ((await disksHolding(p)).includes(disk.path)) {
      throw new InstallError(`${disk.path} holds ${p}, which this PC or ` +
        `the build needs. Pick another disk.`);
    }
  }
  return disk;
}


// ========================================================================= //
//                                CONFIRMING                                 //
// ========================================================================= //

export function describe(d: Disk): string {
  return [gb(d.size), d.model || 'unknown model', d.tran.toUpperCase(),
    d.serial && `serial ${d.serial}`].filter(Boolean).join(', ');
}

function gb(bytes: number): string {
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

/**
 * Ask the user to type the device name. Returns true if they did.
 */
async function confirmErase(d: Disk): Promise<boolean> {
  const name = path.basename(d.path);
  console.log(`\nThis will ERASE EVERYTHING on ${d.path}:`);
  console.log(`    ${describe(d)}`);
  if (d.mounts.length > 0) {
    console.log(`    in use at ${d.mounts.join(', ')} (it will be ` +
      `unmounted)`);
  }
  const rl = readline.createInterface({ input: process.stdin,
    output: process.stdout });
  try {
    const answer = await rl.question(`Type ${name} to go on, or anything ` +
      `else to stop: `);
    return [name, d.path].includes(answer.trim());
  } finally {
    rl.close();
  }
}

/**
 * Right before erasing: is it still the same disk the user confirmed?
 */
export async function recheckStick(d: Disk): Promise<void> {
  const now = await lsblk(d.path);
  if (now.size !== d.size || (now.model ?? '').trim() !== d.model ||
      (now.serial ?? '').trim() !== d.serial) {
    throw new InstallError(`${d.path} has changed since you confirmed it ` +
      `(was ${describe(d)}). Nothing was written. Check the stick and ` +
      `start again.`);
  }
}

/**
 * Minimum disk size for these partitions. When persistence takes the rest
 * of the stick, at least 4 GiB of it; 4 MiB more covers the partition
 * table and alignment.
 */
function minStickSize(efi: number, live: number,
  persistence: number | null): number {
  return efi + live + (persistence ?? 4 * GiB) + 4 * MiB;
}
