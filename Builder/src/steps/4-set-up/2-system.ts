import path from 'node:path';

import { ASSETS_DIR as ASSETS } from '../../config.ts';
import type { BuildConfig } from '../../config.ts';
import type { Chroot } from '../../lib/chroot.ts';
import { InstallError, shq } from '../../lib/run.ts';


// ========================================================================= //
//                              SYSTEM SETTINGS                              //
// ========================================================================= //

export async function setUpSystem(ch: Chroot, c: BuildConfig): Promise<void> {
  const s = c.system;

  // ** Time ** //
  if (!ch.exists(`usr/share/zoneinfo/${s.timezone}`)) {
    throw new InstallError(`system.timezone: "${s.timezone}" isn't a time ` +
      'zone this Debian knows (see timedatectl list-timezones)');
  }
  await ch.sh(`ln -sf ${shq('/usr/share/zoneinfo/' + s.timezone)} ` +
    '/etc/localtime');
  ch.write('etc/timezone', s.timezone + '\n');
  ch.write('etc/adjtime',
    `0.0 0 0.0\n0\n${s.hardware_clock === 'local' ? 'LOCAL' : 'UTC'}\n`);
  await ch.sh('systemctl enable systemd-timesyncd');

  // ** Computer name ** //
  if (s.hostname !== null) {
    ch.write('etc/hostname', s.hostname + '\n');
    const hosts = ch.readFile('etc/hosts').split('\n')
      .filter(l => !l.startsWith('127.0.1.1'));
    hosts.splice(1, 0, `127.0.1.1\t${s.hostname}`);
    ch.write('etc/hosts', hosts.join('\n'));
  }

  // ** Language and keyboard ** //
  if (s.locale !== null) {
    await ch.sh(`sed -i 's/^# *\\(${s.locale} UTF-8\\)/\\1/' ` +
      `/etc/locale.gen && grep -q '^${s.locale} UTF-8' /etc/locale.gen && ` +
      `locale-gen && update-locale LANG=${s.locale}`);
  }
  if (s.keyboard.layout !== null) {
    ch.write('etc/default/keyboard', [
      'XKBMODEL="pc105"',
      `XKBLAYOUT="${s.keyboard.layout}"`,
      `XKBVARIANT="${s.keyboard.variant ?? ''}"`,
      'XKBOPTIONS=""',
      'BACKSPACE="guess"',
    ].join('\n') + '\n');
  }

  await markLiveConfigDone(ch, c);
}

/**
 * live-config sets up a throwaway session at every boot: an automatic
 * "user" login, UTC, hostname "debian" ... A marker file per part tells
 * it that part is already done, so the settings above stay.
 */
async function markLiveConfigDone(ch: Chroot, c: BuildConfig): Promise<void> {
  const parts = ['user-setup', 'live-debconfig_passwd', 'sudo', 'policykit',
    'login', 'gdm3', 'xinit', 'lightdm', 'sddm', 'kdm', 'lxdm', 'nodm',
    'slim', 'tzdata', 'util-linux'];
  if (c.system.hostname !== null) {
    parts.push('hostname');
  }
  if (c.system.locale !== null) {
    parts.push('locales');
  }
  if (c.system.keyboard.layout !== null) {
    parts.push('keyboard-configuration');
  }
  for (const p of parts) {
    ch.write(`var/lib/live/config/${p}`, '');
  }
  // Stop if live-config renamed an important part: its marker would do
  // nothing, and the stick would get the live user back.
  const scripts = await ch.read('ls /lib/live/config 2>/dev/null || true');
  const known = new Set(scripts.split('\n')
    .map(f => f.replace(/^\d+-/, '')));
  const unknown = ['user-setup', 'hostname', 'tzdata', 'util-linux', 'sudo',
    'gdm3'].filter(p => parts.includes(p) && !known.has(p));
  if (unknown.length > 0) {
    throw new InstallError('live-config no longer has these parts: ' +
      `${unknown.join(', ')}. The installer needs updating for this Debian.`);
  }
}


// ========================================================================= //
//                                 SECURITY                                  //
// ========================================================================= //

/**
 * No automatic login and no password-less sudo, which Debian Live sets
 * up for its throwaway session.
 */
export async function lockDown(ch: Chroot): Promise<void> {
  if (ch.exists('etc/gdm3/daemon.conf')) {
    await ch.sh('sed -i -e "s/^#* *AutomaticLoginEnable *=.*/' +
      'AutomaticLoginEnable=false/" -e "s/^#* *TimedLoginEnable *=.*/' +
      'TimedLoginEnable=false/" /etc/gdm3/daemon.conf');
  }
  await ch.sh('rm -f /etc/sudoers.d/live');
  const nopw = await ch.read('grep -rl NOPASSWD /etc/sudoers ' +
    '/etc/sudoers.d/ || true');
  if (nopw !== '') {
    throw new InstallError(`Password-less sudo is set in: ${nopw}. ` +
      'The installer needs updating for this Debian.');
  }
}


// ========================================================================= //
//                                MAINTENANCE                                //
// ========================================================================= //

/**
 * routine-update, kernel-update and check-boot-image; GPU service.
 */
export async function installTools(ch: Chroot, c: BuildConfig): Promise<void> {
  for (const s of ['routine-update', 'kernel-update', 'check-boot-image']) {
    ch.copy(path.join(ASSETS, 'scripts', s), `usr/local/sbin/${s}`, 0o755);
  }
  if (c.nvidia_off_service) {
    ch.copy(path.join(ASSETS, 'systemd', 'nvidia-off.service'),
      'etc/systemd/system/nvidia-off.service');
    await ch.sh('systemctl enable nvidia-off.service');
  }
}
