import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { BuildConfig } from '../config.ts';
import { Chroot, inChroot } from '../lib/chroot.ts';
import { RESULT_LAYOUT } from '../build-result.ts';
import { installPackages, setUpApt } from './4-set-up/1-packages.ts';
import { installTools, lockDown, setUpSystem } from './4-set-up/2-system.ts';
import { createAccounts } from './4-set-up/3-accounts.ts';
import {
  installFlatpaks, setDconfDefaults, setUpFirewall,
} from './4-set-up/4-desktop.ts';
import { applyBranding } from './4-set-up/5-branding.ts';
import { applyCustom } from './4-set-up/6-your-changes.ts';
import { prepareKernel } from './4-set-up/7-kernel.ts';
import {
  cleanImage, fetchBootLoader, packageList, saveBuildConfig,
} from './4-set-up/8-finish.ts';


// ========================================================================= //
//                                  STEP 4                                   //
// ========================================================================= //

/**
 * Turn the unpacked Debian system into VivienneOS, inside a chroot. The
 * parts run in the order of the files in 4-set-up/. Puts the kernel, boot
 * image, package list and signed boot loader in the result folder `out`
 * (the system image itself is step 5). `record` goes into the settings
 * saved in the system. Returns the kernel version, and the saved
 * settings' SHA-256.
 */
export async function setUpVivienneOS(c: BuildConfig, rootfs: string,
  out: string, record: Record<string, unknown>)
  : Promise<{ kernel: string, configHash: string }> {
  const ch = new Chroot(rootfs);
  const at = (p: string) => path.join(out, p);
  const efiDir = path.dirname(at(RESULT_LAYOUT.shim));
  fs.mkdirSync(path.dirname(at(RESULT_LAYOUT.packages)), { recursive: true });
  let kver = '';
  let saved = '';

  await inChroot(ch, true, async () => {
    // ** 1. Packages ** //
    await setUpApt(ch, c);
    await installPackages(ch, c);
    // ** 2. System: time, name, live-config, security, update tools ** //
    await setUpSystem(ch, c);
    await lockDown(ch);
    await installTools(ch, c);
    // ** 3. Accounts ** //
    await createAccounts(ch, c);
    // ** 4. Desktop: Flatpak, GNOME defaults, firewall ** //
    await installFlatpaks(ch, c);
    await setDconfDefaults(ch, c);
    await setUpFirewall(ch, c);
    // ** 5. Branding ** //
    await applyBranding(ch, c);
    // ** 6. Your own files and script ** //
    await applyCustom(ch, c);
    // ** 7. Kernel and boot image ** //
    kver = await prepareKernel(ch);
    // ** 8. Boot loader, records, clean up ** //
    saved = saveBuildConfig(ch, c, record);
    await fetchBootLoader(ch, efiDir);
    fs.writeFileSync(at(RESULT_LAYOUT.packages), await packageList(ch));
    await cleanImage(ch);
  });

  // The kernel and boot image, next to the system image as on the stick.
  for (const [from, to] of [[`boot/vmlinuz-${kver}`, RESULT_LAYOUT.vmlinuz],
    [`boot/initrd.img-${kver}`, RESULT_LAYOUT.initrd]] as const) {
    fs.copyFileSync(ch.path(from), at(to));
    fs.chmodSync(at(to), 0o644);
  }
  return {
    kernel: kver,
    configHash: crypto.createHash('sha256').update(saved).digest('hex'),
  };
}
