import type { BuildResult } from '@vivienneos/builder';
import {
  InstallError, missingTools, removeTree,
} from '@vivienneos/builder/system';
import type { Tool } from '@vivienneos/builder/system';

import type { Partitions } from '../config.ts';
import { checkStick } from '../lib/disk.ts';
import type { Disk } from '../lib/disk.ts';
import { freshScratch } from '../lib/files.ts';
import { writeStick } from '../lib/stick.ts';
import { STICK_TOOLS } from './img.ts';
import { required } from './target.ts';
import type { Target, TargetOptions } from './target.ts';


// ========================================================================= //
//                                    USB                                    //
// ========================================================================= //

/**
 * Erase a USB stick or SD card and write the system to it: EFI, LIVE and
 * persistence partitions. Only a device the user named, checked (whole
 * disk, USB or SD unless allowAnyDisk, big enough, not in use, not
 * holding anything protected) and confirmed by typing its name. write()
 * refuses to run without that confirmation, and checks again right
 * before erasing that it's still the same disk.
 */
export class UsbTarget implements Target {
  readonly format = 'usb';
  readonly needsRoot = true;
  readonly tools: readonly Tool[] = STICK_TOOLS;
  readonly label: string;
  private readonly o: TargetOptions;
  private readonly device: string | null;
  private disk: Disk | null = null;

  constructor(o: TargetOptions) {
    this.o = o;
    this.device = o.device ?? null;
    this.label = this.device ?? '(no device given)';
  }

  async validate(): Promise<void> {
    if (this.device === null || this.device === '') {
      throw new InstallError('Give the stick to erase, e.g. --device ' +
        '/dev/sdb. It is never guessed. List disks with: lsblk -d -o ' +
        'NAME,SIZE,TRAN,MODEL');
    }
    const missing = missingTools([...this.tools]);
    if (missing !== null) {
      throw new InstallError(missing);
    }
    this.disk = await checkStick(this.device, this.partitions(), {
      allowAnyDisk: this.o.allowAnyDisk ?? false,
      protect: this.o.protect ?? [],
    });
  }

  async write(result: BuildResult): Promise<string> {
    if (this.disk === null) {
      throw new InstallError('The stick was never checked and confirmed, ' +
        'so nothing was written.');
    }
    const scratch = await freshScratch(this.o.workdir);
    await writeStick(this.disk, this.partitions(), result, scratch);
    await removeTree(scratch);
    return `${this.disk.path} is ready. Eject it, then boot from it.`;
  }

  private partitions(): Partitions {
    return required(this.o.partitions, 'the partition sizes');
  }
}
