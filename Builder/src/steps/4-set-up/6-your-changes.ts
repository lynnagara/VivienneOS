import fs from 'node:fs';

import type { Chroot } from '../../lib/chroot.ts';
import type { BuildConfig } from '../../config.ts';
import { mount } from '../../lib/chroot.ts';
import { InstallError, info } from '../../lib/run.ts';


// ========================================================================= //
//                             YOUR OWN CHANGES                              //
// ========================================================================= //

/**
 * Runs after everything else is set up, before the kernel checks and
 * cleanup. The overlay folder is copied over the system's /, then the
 * script runs as root inside the system, with internet and fresh package
 * lists, as if you'd typed it on the stick.
 */
export async function applyCustom(ch: Chroot, c: BuildConfig): Promise<void> {
  if (c.overlay_dir !== null) {
    info(`Copying ${c.overlay_dir} over the system (files become ` +
      'root-owned)');
    // Copied inside the new system, where its symlinks (/etc/localtime,
    // enabled services ...) point at its own files, not this PC's.
    const inside = 'tmp/vivienneos-overlay';
    const unmountOverlay = await mount(['--bind', '-o', 'ro',
      c.overlay_dir], ch.path(inside));
    try {
      await ch.sh(`cp -rT --no-preserve=ownership /${inside} /`);
    } finally {
      await unmountOverlay();
      fs.rmdirSync(ch.path(inside));
    }
  }

  if (c.post_install_script !== null) {
    info(`Running ${c.post_install_script} inside the system`);
    ch.copy(c.post_install_script, 'tmp/vivienneos-post-install', 0o755);
    const shebang = fs.readFileSync(c.post_install_script, 'utf8')
      .startsWith('#!');
    try {
      await ch.sh(shebang ? '/tmp/vivienneos-post-install'
        : 'bash /tmp/vivienneos-post-install');
    } catch {
      throw new InstallError('Your post_install_script failed (see its ' +
        'output above). Nothing was written to the stick yet.');
    } finally {
      fs.rmSync(ch.path('tmp/vivienneos-post-install'), { force: true });
    }
  }
}
