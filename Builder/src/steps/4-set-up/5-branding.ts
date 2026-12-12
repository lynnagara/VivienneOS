import path from 'node:path';

import type { Chroot } from '../../lib/chroot.ts';
import { ASSETS_DIR as ASSETS } from '../../config.ts';
import type { BuildConfig } from '../../config.ts';
import { info, InstallError } from '../../lib/run.ts';

const WALLPAPER = '/usr/share/backgrounds/vivienneos/vivienneos.png';
const BACKGROUND_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE wallpapers SYSTEM "gnome-wp-list.dtd">
<wallpapers>
  <wallpaper deleted="false">
    <name>VivienneOS</name>
    <filename>${WALLPAPER}</filename>
    <filename-dark>${WALLPAPER}</filename-dark>
    <options>zoom</options>
    <shade_type>solid</shade_type>
    <pcolor>#304051</pcolor>
    <scolor>#304051</scolor>
  </wallpaper>
</wallpapers>
`;


// ========================================================================= //
//                                 BRANDING                                  //
// ========================================================================= //

/**
 * The dconf files (wallpaper, accent colour, Ptyxis profile ...) are
 * installed with the other defaults; this puts the files they point to
 * in place.
 */
export async function applyBranding(ch: Chroot, c: BuildConfig): Promise<void> {
  const d = c.desktop;

  if (d.wallpaper !== null) {
    ch.copy(d.wallpaper, 'usr/share/backgrounds/vivienneos/vivienneos.png');
    // Lists it in Settings > Appearance > Background, so it can be picked
    // again after choosing another one.
    ch.write('usr/share/gnome-background-properties/vivienneos.xml',
      BACKGROUND_XML);
  }

  // ** Login screen logo ** //
  if (d.login_logo !== null) {
    ch.copy(d.login_logo, 'usr/share/pixmaps/vivienneos-logo.png');
    ch.copy(path.join(ASSETS, 'dconf', '99-vivienneos-settings'),
      'usr/share/gdm/dconf/99-vivienneos-settings');
    if (ch.exists('usr/share/gdm/generate-config')) {
      await ch.sh('/usr/share/gdm/generate-config');
    }
  }

  // ** Terminal ** //
  if (d.terminal === 'ptyxis') {
    if (!ch.exists('usr/share/applications/org.gnome.Ptyxis.desktop')) {
      throw new InstallError('desktop.terminal is "ptyxis", but Ptyxis ' +
        'isn\'t installed: add ptyxis to packages.install');
    }
    for (const f of ['xdg-terminals.list', 'gnome-xdg-terminals.list']) {
      ch.write(`etc/xdg/${f}`, 'org.gnome.Ptyxis.desktop\n');
    }
    await ch.sh('update-alternatives --set x-terminal-emulator ' +
      '/usr/bin/ptyxis');
    await showAsTerminal(ch);
  }

  // ** Files right-click menu ** //
  if (d.files_addon) {
    const status = await ch.read('dpkg-query -W -f \'${db:Status-Status}\' ' +
      'python3-nautilus 2>/dev/null || true');
    if (status !== 'installed') {
      throw new InstallError('desktop.files_addon needs python3-nautilus ' +
        'in packages.install');
    }
    ch.copy(path.join(ASSETS, 'nautilus', 'vivienneos-open-in-ptyxis.py'),
      'usr/share/nautilus-python/extensions/vivienneos-open-in-ptyxis.py');
  }
}

/**
 * Ptyxis shows in the dock and app grid as "Terminal", with the classic
 * terminal icon. The launcher keeps its desktop ID (org.gnome.Ptyxis), so
 * the pinned apps, Ctrl+Alt+T and the default-terminal lists still match.
 * Ptyxis's own About window is left alone.
 */
async function showAsTerminal(ch: Chroot): Promise<void> {
  info('Getting the terminal icon ...');
  // From Debian's gnome-terminal package, which isn't installed: only its
  // icons and copyright file are kept, under a VivienneOS name.
  await ch.sh(`
    rm -rf /tmp/term && mkdir -p /tmp/term/x && cd /tmp/term
    apt-get download gnome-terminal gnome-terminal-data
    for f in *.deb; do dpkg-deb -x "$f" x; done
    get() {   # get NAME DEST [optional]
      f=$(find x -name "$1" | head -1)
      if [ -z "$f" ]; then
        [ -n "$3" ] && return 0
        echo "$1 not found in gnome-terminal"; exit 1
      fi
      mkdir -p "$(dirname "$2")" && cp "$f" "$2" && chmod 644 "$2"
    }
    icons=/usr/share/icons/hicolor
    get org.gnome.Terminal.svg $icons/scalable/apps/vivienneos-terminal.svg
    get org.gnome.Terminal-symbolic.svg \\
      $icons/symbolic/apps/vivienneos-terminal-symbolic.svg optional
    get copyright /usr/share/doc/vivienneos-terminal-icon/copyright
    cd / && rm -rf /tmp/term
    if command -v gtk-update-icon-cache >/dev/null; then
      gtk-update-icon-cache -q -f $icons
    fi
  `);
  ch.copy(path.join(ASSETS, 'terminal', 'vivienneos-terminal-launcher'),
    'usr/local/sbin/vivienneos-terminal-launcher', 0o755);
  ch.copy(path.join(ASSETS, 'terminal', '99vivienneos-terminal'),
    'etc/apt/apt.conf.d/99vivienneos-terminal');
  await ch.sh('/usr/local/sbin/vivienneos-terminal-launcher');
  if (!ch.exists('usr/local/share/applications/org.gnome.Ptyxis.desktop')) {
    throw new InstallError('Couldn\'t make the "Terminal" launcher');
  }
}
