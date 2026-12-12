import fs from 'node:fs';
import path from 'node:path';

import type { BuildResult } from '@vivienneos/builder';
import {
  InstallError, PKG, findTool, info, missingTools, removeTree, run,
} from '@vivienneos/builder/system';
import type { Tool } from '@vivienneos/builder/system';

import {
  checkOutputFile, freshScratch, grubCfgFor, makeViaPart,
} from '../lib/files.ts';
import { required } from './target.ts';
import type { Target, TargetOptions } from './target.ts';


// ========================================================================= //
//                                    ISO                                    //
// ========================================================================= //

/**
 * A bootable ISO file, for UEFI PCs (like the stick): boots in a virtual
 * machine, or written to a stick or DVD. It has no persistence partition,
 * so changes last until shutdown.
 *
 * The firmware starts Debian's signed shim and GRUB from a small FAT
 * image (El Torito, and also a GPT EFI partition when the ISO is written
 * to a stick). The boot menu is the build's, with the ISO's own UUID:
 * GRUB's UUID for an ISO is its volume modification date, which this
 * sets.
 */
export class IsoTarget implements Target {
  readonly format = 'iso';
  readonly needsRoot = false;
  readonly tools: readonly Tool[] = [
    { name: 'xorriso', pkg: PKG.xorriso },
    { name: 'mkfs.vfat', pkg: PKG.dosfs },
    { name: 'mmd', pkg: PKG.mtools },
    { name: 'mcopy', pkg: PKG.mtools },
  ];
  readonly label: string;
  private readonly o: TargetOptions;
  private readonly file: string;

  constructor(o: TargetOptions) {
    this.o = o;
    this.file = path.resolve(required(o.path, 'the ISO file to make'));
    this.label = this.file;
  }

  async validate(): Promise<void> {
    const missing = missingTools([...this.tools]);
    if (missing !== null) {
      throw new InstallError(missing);
    }
    checkOutputFile(this.file);
  }

  async write(result: BuildResult): Promise<string> {
    const scratch = await freshScratch(this.o.workdir);
    const p = result.paths;
    const date = isoDate(new Date());

    // ** The boot menu, the EFI boot image and a disk label ** //
    const grubCfg = path.join(scratch, 'grub.cfg');
    fs.writeFileSync(grubCfg, grubCfgFor(result, date.uuid));
    const diskInfo = path.join(scratch, 'info');
    fs.writeFileSync(diskInfo, `VivienneOS ${result.manifest.version} ` +
      `(${result.manifest.built_at})\n`);
    const efiImg = path.join(scratch, 'efi.img');
    await makeEfiImage(efiImg, [
      [p.shim, 'EFI/BOOT/BOOTX64.EFI'],
      [p.grub, 'EFI/BOOT/grubx64.efi'],
      [grubCfg, 'EFI/BOOT/grub.cfg'],
      [grubCfg, 'EFI/debian/grub.cfg'],
    ]);

    // ** The ISO ** //
    // The menu is also on the ISO itself, wherever Debian's GRUB looks.
    const files: [string, string][] = [
      ['/live/vmlinuz', p.vmlinuz],
      ['/live/initrd.img', p.initrd],
      ['/live/filesystem.squashfs', p.squashfs],
      ['/live/filesystem.packages', p.packages],
      ['/EFI/debian/grub.cfg', grubCfg],
      ['/boot/grub/grub.cfg', grubCfg],
      ['/.disk/info', diskInfo],
    ];
    info(`Making ${this.file} ...`);
    await makeViaPart(this.file, part => run(tool('xorriso'), [
      '-as', 'mkisofs',
      '-o', part,
      // Level 3: files over 4 GB (the system image may be one).
      '-iso-level', '3', '-r',
      '-V', 'VIVIENNEOS',
      `--modification-date=${date.digits}`,
      // The EFI image as a GPT EFI partition after the ISO, and as the
      // El Torito EFI boot image.
      '-partition_offset', '16',
      '-append_partition', '2', '0xef', efiImg,
      '-appended_part_as_gpt',
      '-c', '/boot.catalog',
      '-e', '--interval:appended_partition_2:all::', '-no-emul-boot',
      '-graft-points',
      ...files.map(([to, from]) => `${graftEscape(to)}=${graftEscape(from)}`),
    ]));
    await removeTree(scratch);
    return `${this.file} is ready. Boot it in a virtual machine (UEFI), ` +
      'or write it to a stick with dd. It keeps no changes after ' +
      'shutdown.';
  }
}

/**
 * The ISO's volume date: xorriso's digits, and GRUB's UUID for it.
 */
export function isoDate(d: Date): { digits: string, uuid: string } {
  const two = (n: number) => String(n).padStart(2, '0');
  const parts = [String(d.getUTCFullYear()), two(d.getUTCMonth() + 1),
    two(d.getUTCDate()), two(d.getUTCHours()), two(d.getUTCMinutes()),
    two(d.getUTCSeconds()), '00'];
  return { digits: parts.join(''), uuid: parts.join('-') };
}

/**
 * "=" and "\" are special in xorriso's graft points.
 */
export function graftEscape(p: string): string {
  return p.replace(/[\\=]/g, '\\$&');
}

/**
 * A FAT image holding these files, made without root: mkfs.vfat -C and
 * mtools.
 */
async function makeEfiImage(img: string, files: [string, string][])
  : Promise<void> {
  const bytes = files.reduce((n, [f]) => n + fs.statSync(f).size, 0);
  // KiB: the files, plus room for FAT's tables and rounding.
  const kib = Math.max(8192, Math.ceil(bytes * 1.25 / 1024) + 2048);
  await run(tool('mkfs.vfat'), ['-C', '-n', 'VIVIENNEOS', img,
    String(kib)], { stdio: ['ignore', 'ignore', 'inherit'] });
  const env = { ...process.env, MTOOLS_SKIP_CHECK: '1' };
  const dirs = [...new Set(files.map(([, to]) => path.posix.dirname(to)))];
  const all = new Set<string>();
  for (const d of dirs) {
    for (let p = d; p !== '.' && p !== '/'; p = path.posix.dirname(p)) {
      all.add(p);
    }
  }
  const sorted = [...all].sort((a, b) => a.split('/').length -
    b.split('/').length);
  await run(tool('mmd'), ['-i', img, ...sorted.map(d => '::/' + d)],
    { env });
  for (const [from, to] of files) {
    await run(tool('mcopy'), ['-i', img, from, '::/' + to], { env });
  }
}

/**
 * The tool's full path: mkfs.vfat is in /sbin, which a normal user's
 * PATH may not have.
 */
function tool(name: string): string {
  const p = findTool(name);
  if (p === null) {
    throw new InstallError(`${name} is missing`);
  }
  return p;
}
