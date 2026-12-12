import fs from 'node:fs';
import path from 'node:path';

import type { Chroot } from '../../lib/chroot.ts';
import type { BuildConfig } from '../../config.ts';
import { InstallError, info, shq } from '../../lib/run.ts';


// ========================================================================= //
//                                  FLATPAK                                  //
// ========================================================================= //

/**
 * Add the Flatpak remotes and install the apps system-wide, from the
 * first remote.
 */
export async function installFlatpaks(ch: Chroot, c: BuildConfig): Promise<void> {
  const f = c.flatpak;
  if (c.fast_install) {
    info('Skipping Flatpak and its apps (fast install)');
    return;
  }
  if (f.remotes.length === 0) {
    return;
  }
  for (const r of f.remotes) {
    await ch.sh(`flatpak remote-add --if-not-exists ${r.name} ` +
      shq(r.url));
  }
  if (f.apps.length > 0) {
    info(`Installing ${f.apps.join(', ')} (about 1 GB for the first app)`);
    await ch.sh(`flatpak install -y --noninteractive ${f.remotes[0]!.name} ` +
      f.apps.join(' '));
  }
}


// ========================================================================= //
//                                 DEFAULTS                                  //
// ========================================================================= //

/**
 * The dconf defaults every account starts with.
 */
export async function setDconfDefaults(ch: Chroot, c: BuildConfig)
  : Promise<void> {
  ch.write('etc/dconf/profile/user', 'user-db:user\nsystem-db:local\n');
  for (const file of c.desktop.dconf_defaults) {
    ch.copy(file, `etc/dconf/db/local.d/${path.basename(file)}`);
  }
  const kb = keyboardSources(c);
  if (kb !== null) {
    ch.write('etc/dconf/db/local.d/90-vivienneos-keyboard',
      `[org/gnome/desktop/input-sources]\nsources=${kb}\n`);
  }
  await ch.sh('dconf update');
}

/**
 * GNOME's own keyboard list, when the settings name a keyboard: GNOME
 * ignores /etc/default/keyboard once a dconf file lists layouts. The
 * named layouts come first ("de" + "nodeadkeys" -> 'de+nodeadkeys'), then
 * any input methods (like ibus) from the dconf files.
 */
function keyboardSources(c: BuildConfig): string | null {
  const kb = c.system.keyboard;
  if (kb.layout === null) {
    return null;
  }
  const variants = (kb.variant ?? '').split(',');
  const sources = kb.layout.split(',').map((l, i) => {
    const v = variants[i] ?? '';
    return `('xkb', '${v === '' ? l : `${l}+${v}`}')`;
  });
  for (const file of c.desktop.dconf_defaults) {
    for (const m of fs.readFileSync(file, 'utf8')
      .matchAll(/\('(?!xkb')[a-z]+', '[^']*'\)/g)) {
      if (!sources.includes(m[0])) {
        sources.push(m[0]);
      }
    }
  }
  return `[${sources.join(', ')}]`;
}


// ========================================================================= //
//                                 FIREWALL                                  //
// ========================================================================= //

/**
 * While ufw is off, its commands only write its rule files, which works
 * in a chroot; ENABLED=yes then starts it at every boot.
 */
export async function setUpFirewall(ch: Chroot, c: BuildConfig): Promise<void> {
  const fw = c.firewall;
  if (!fw.enabled) {
    return;
  }
  if (!ch.exists('usr/sbin/ufw')) {
    throw new InstallError('firewall.enabled is true, but ufw isn\'t ' +
      'installed: add it to packages.install');
  }
  await ch.sh(`ufw default ${fw.incoming} incoming && ` +
    `ufw default ${fw.outgoing} outgoing`);
  for (const r of fw.allow_in) {
    await ch.sh(['ufw allow in',
      r.proto === 'any' ? '' : `proto ${r.proto}`,
      `to ${r.to} port ${r.port}`,
      r.comment ? `comment ${shq(r.comment)}` : '',
    ].filter(Boolean).join(' '));
  }
  await ch.sh('sed -i "s/^ENABLED=.*/ENABLED=yes/" /etc/ufw/ufw.conf && ' +
    'systemctl enable ufw');
}
