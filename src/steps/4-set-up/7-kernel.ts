import type { Chroot } from '../../lib/chroot.ts';
import { InstallError, info } from '../../lib/run.ts';


// ========================================================================= //
//                                  KERNEL                                   //
// ========================================================================= //

/**
 * Keep only the newest kernel, hold it, and make sure its boot image
 * (initrd) has live-boot and the kernel's modules. Returns its version.
 */
export async function prepareKernel(ch: Chroot): Promise<string> {
  const versions = (await ch.read('ls /boot')).split('\n')
    .map(f => /^vmlinuz-(.+)$/.exec(f)?.[1])
    .filter((v): v is string => v !== undefined)
    .sort(compareVersions);
  const kver = versions.at(-1);
  if (kver === undefined) {
    throw new InstallError('No kernel in the system image\'s /boot');
  }
  for (const old of versions.slice(0, -1)) {
    info(`Removing the older kernel ${old}`);
    await ch.apt(`purge linux-image-${old}`);
  }
  await ch.sh(`apt-mark hold linux-image-amd64 linux-image-${kver}`);
  info(`Kernel ${kver}, held`);

  await ch.sh(`update-initramfs -u -k ${kver}`);
  const list = await ch.read(`lsinitramfs /boot/initrd.img-${kver}`);
  if (!/(^|\n)\S*scripts\/live(\n|$)/.test(list)) {
    throw new InstallError(`The boot image for ${kver} has no live-boot ` +
      '(scripts/live). Is live-boot still installed?');
  }
  if (!list.includes(`lib/modules/${kver}/`)) {
    throw new InstallError(`The boot image has no modules for ${kver}`);
  }
  info('Boot image: live-boot OK, modules OK');
  return kver;
}

/**
 * "6.12.9-amd64" vs "6.12.10-amd64", number by number.
 */
function compareVersions(a: string, b: string): number {
  const pa = a.split(/[^0-9]+/).map(Number);
  const pb = b.split(/[^0-9]+/).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) {
      return d;
    }
  }
  return a.localeCompare(b);
}
