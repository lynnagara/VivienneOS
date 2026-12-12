import path from 'node:path';

import type { BuildResult } from '@vivienneos/builder';
import {
  BUILD_TOOLS, InstallError, PKG, missingTools, removeTree,
} from '@vivienneos/builder/system';
import type { Tool } from '@vivienneos/builder/system';

import { checkOutputFile, freshScratch } from '../lib/files.ts';
import { writeStick } from '../lib/stick.ts';
import { required } from './target.ts';
import type { Target, TargetOptions } from './target.ts';


// ========================================================================= //
//                                    IMG                                    //
// ========================================================================= //

/**
 * What writing a stick or an image needs, besides what the build needs
 * (mount, chroot ...): together, the same list the installer always
 * checked.
 */
export const STICK_TOOLS: Tool[] = [
  ...BUILD_TOOLS.filter(t => ['mount', 'umount', 'findmnt', 'chroot',
    'sync'].includes(t.name)),
  { name: 'sfdisk', pkg: PKG.utilLinux },
  { name: 'losetup', pkg: PKG.utilLinux },
  { name: 'lsblk', pkg: PKG.utilLinux },
  { name: 'blkid', pkg: PKG.utilLinux },
  { name: 'wipefs', pkg: PKG.utilLinux },
  { name: 'blockdev', pkg: PKG.utilLinux },
  { name: 'mkfs.vfat', pkg: PKG.dosfs },
  { name: 'fsck.vfat', pkg: PKG.dosfs },
];

/**
 * A disk image file of partitions.image_size, laid out like a stick:
 * write it to one with dd, or boot it in a virtual machine.
 */
export class ImgTarget implements Target {
  readonly format = 'img';
  readonly needsRoot = true;
  readonly tools: readonly Tool[] = STICK_TOOLS;
  readonly label: string;
  private readonly o: TargetOptions;
  private readonly file: string;

  constructor(o: TargetOptions) {
    this.o = o;
    this.file = path.resolve(required(o.path, 'the image file to make'));
    this.label = this.file;
  }

  async validate(): Promise<void> {
    required(this.o.partitions, 'the partition sizes');
    const missing = missingTools([...this.tools]);
    if (missing !== null) {
      throw new InstallError(missing);
    }
    checkOutputFile(this.file);
  }

  async write(result: BuildResult): Promise<string> {
    const scratch = await freshScratch(this.o.workdir);
    await writeStick(this.file, required(this.o.partitions,
      'the partition sizes'), result, scratch);
    await removeTree(scratch);
    return `${this.file} is ready. Write it to a stick with dd, or boot ` +
      'it in a virtual machine.';
  }
}
