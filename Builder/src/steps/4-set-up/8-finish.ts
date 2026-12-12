import fs from 'node:fs';
import path from 'node:path';

import type { Chroot } from '../../lib/chroot.ts';
import type { BuildConfig } from '../../config.ts';
import { info } from '../../lib/run.ts';


// ========================================================================= //
//                                BOOT LOADER                                //
// ========================================================================= //

/**
 * Debian's signed shim and GRUB, so the stick boots with Secure Boot on.
 * Taken from Debian's packages and saved to outDir as BOOTX64.EFI and
 * grubx64.efi.
 */
export async function fetchBootLoader(ch: Chroot, outDir: string)
  : Promise<void> {
  info('Getting Debian\'s signed boot loader ...');
  // The packages' file names can be symlinks (absolute or relative) to
  // versioned files, so follow them inside the unpacked folder.
  await ch.sh(`
    rm -rf /tmp/efi && mkdir -p /tmp/efi/x /tmp/efi/out && cd /tmp/efi
    apt-get download shim-signed grub-efi-amd64-signed
    for f in *.deb; do dpkg-deb -x "$f" x; done
    get() {
      f=$(find x -name "$1" | head -1)
      [ -n "$f" ] || { echo "$1 not found in the packages"; exit 1; }
      while [ -L "$f" ]; do
        t=$(readlink "$f")
        case "$t" in /*) f="x$t" ;; *) f="$(dirname "$f")/$t" ;; esac
      done
      cp "$f" "out/$2"
    }
    get shimx64.efi.signed BOOTX64.EFI
    get grubx64.efi.signed grubx64.efi
  `);
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of ['BOOTX64.EFI', 'grubx64.efi']) {
    fs.copyFileSync(ch.path(`tmp/efi/out/${f}`), path.join(outDir, f));
  }
  await ch.sh('rm -rf /tmp/efi');
}


// ========================================================================= //
//                                  RECORDS                                  //
// ========================================================================= //

/**
 * The settings used, without passwords or this PC's paths. `record` adds
 * settings from outside the build (the agent passes the partitions, as
 * before the split) after the build's own. Returns the file's text.
 */
export function saveBuildConfig(ch: Chroot, c: BuildConfig,
  record: Record<string, unknown> = {}): string {
  const copy = structuredClone({ ...c, ...record }) as BuildConfig;
  for (const a of copy.accounts) {
    delete a.password;
    delete a.password_hash;
    a.picture = a.picture && path.basename(a.picture);
  }
  const d = copy.desktop;
  d.dconf_defaults = d.dconf_defaults.map(f => path.basename(f));
  d.wallpaper = d.wallpaper && path.basename(d.wallpaper);
  d.login_logo = d.login_logo && path.basename(d.login_logo);
  copy.overlay_dir = copy.overlay_dir && path.basename(copy.overlay_dir);
  copy.post_install_script = copy.post_install_script &&
    path.basename(copy.post_install_script);
  const text = JSON.stringify(copy, null, 2) + '\n';
  ch.write('etc/vivienneos/build-config.json', text);
  return text;
}

/**
 * live/filesystem.packages: the package list, as on the ISO.
 */
export async function packageList(ch: Chroot): Promise<string> {
  return await ch.read('dpkg-query -W -f \'${Package} ${Version}\\n\'') +
    '\n';
}


// ========================================================================= //
//                                 CLEAN UP                                  //
// ========================================================================= //

/**
 * Remove what shouldn't be shared between sticks or kept in the image:
 * caches, package lists, logs and machine IDs.
 */
export async function cleanImage(ch: Chroot): Promise<void> {
  await ch.sh(`
    apt-get clean
    rm -rf /var/lib/apt/lists/* /var/cache/apt/*.bin
    : > /etc/machine-id
    rm -f /var/lib/dbus/machine-id
    find /var/log -type f -exec truncate -s 0 {} +
    rm -rf /var/log/journal/* /tmp/* /var/tmp/* /root/.bash_history
  `);
}
