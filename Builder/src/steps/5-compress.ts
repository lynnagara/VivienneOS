import fs from 'node:fs';
import path from 'node:path';

import { mountedUnder, unmountCommand } from '../lib/chroot.ts';
import { InstallError, info, run } from '../lib/run.ts';


// ========================================================================= //
//                                  STEP 5                                   //
// ========================================================================= //

/**
 * The new filesystem.squashfs, from the finished rootfs, made at `out`.
 */
export async function compressSystem(rootfs: string, out: string)
  : Promise<string> {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const left = await mountedUnder(rootfs);
  if (left.length > 0) {
    throw new InstallError(`Still mounted: ${left.join(', ')}. ` +
      `Unmount them with\n  ${unmountCommand(left)}\nand run the ` +
      'installer again.');
  }
  fs.rmSync(out, { force: true });
  info('Compressing the system image (10-20 minutes) ...');
  await run('mksquashfs', [rootfs, out, '-comp', 'zstd', '-noappend',
    '-quiet', '-progress']);
  return out;
}
