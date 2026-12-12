import fs from 'node:fs';
import path from 'node:path';

import {
  BUILD_FILES, LIVE_UUID_PLACEHOLDER, MANIFEST_FILE, RESULT_DIR,
  RESULT_LAYOUT, readBuildResult,
} from './build-result.ts';
import type { BuildManifest, BuildResult } from './build-result.ts';
import { BUILDER_DIR } from './config.ts';
import type { BuildConfig } from './config.ts';
import { removeTree } from './lib/chroot.ts';
import { renderGrubCfg } from './lib/grub-menu.ts';
import { step } from './lib/run.ts';
import { getDebian } from './steps/3-get-debian.ts';
import { setUpVivienneOS } from './steps/4-set-up.ts';
import { compressSystem } from './steps/5-compress.ts';


// ========================================================================= //
//                                   BUILD                                   //
// ========================================================================= //

export interface BuildOptions {
  /**
   * The build folder (about 25 GB): Debian's ISO is kept here between
   * builds, and the result is made in its build/ folder.
   */
  workdir: string;
  /** A Debian Live GNOME ISO to use instead of the one in workdir. */
  iso?: string;
  /**
   * Settings from outside the build to note in the system's
   * /etc/vivienneos/build-config.json, after the build's own.
   */
  record?: Record<string, unknown>;
  /** How the progress lines count: [first/total] for the first step. */
  steps?: { first: number, total: number };
}

/**
 * Build VivienneOS from Debian Live GNOME: get and check the ISO, unpack
 * it, set everything up in a chroot and compress the result. Needs root.
 * Returns the build result: workdir/build, described by its manifest.json.
 */
export async function build(c: BuildConfig, o: BuildOptions)
  : Promise<BuildResult> {
  const workdir = path.resolve(o.workdir);
  const out = path.join(workdir, RESULT_DIR);
  const { first, total } = o.steps ?? { first: 1, total: 3 };

  step(first, total, 'Getting Debian 13 Live GNOME');
  await removeStale(workdir);
  const { iso, rootfs } = await getDebian(c, workdir, o.iso);

  step(first + 1, total, 'Setting up VivienneOS in the system image');
  const { kernel, configHash } = await setUpVivienneOS(c, rootfs, out,
    o.record ?? {});

  step(first + 2, total, 'Compressing the new system image');
  await compressSystem(rootfs, path.join(out, RESULT_LAYOUT.squashfs));

  // The boot menu, waiting for the UUID of wherever live/ ends up.
  fs.writeFileSync(path.join(out, RESULT_LAYOUT.grubCfg),
    renderGrubCfg(c, LIVE_UUID_PLACEHOLDER));
  const manifest: BuildManifest = {
    schema: 1,
    name: 'VivienneOS',
    version: builderVersion(),
    built_at: new Date().toISOString(),
    debian: { suite: c.debian.suite, iso: path.basename(iso) },
    kernel,
    config_hash: configHash,
    boot: {
      grub_cfg: RESULT_LAYOUT.grubCfg,
      live_uuid_placeholder: LIVE_UUID_PLACEHOLDER,
    },
    files: {
      vmlinuz: RESULT_LAYOUT.vmlinuz,
      initrd: RESULT_LAYOUT.initrd,
      squashfs: RESULT_LAYOUT.squashfs,
      packages: RESULT_LAYOUT.packages,
      shim: RESULT_LAYOUT.shim,
      grub: RESULT_LAYOUT.grub,
    },
    rootfs: path.relative(out, rootfs),
  };
  // Written last: a manifest means a finished build.
  fs.writeFileSync(path.join(out, MANIFEST_FILE),
    JSON.stringify(manifest, null, 2) + '\n');
  return readBuildResult(out);
}

/**
 * After the build has been written out: everything in the build folder
 * except Debian's ISO, which is kept so the next build doesn't download
 * it again.
 */
export async function removeBuildFiles(workdir: string): Promise<void> {
  for (const f of BUILD_FILES) {
    await removeTree(path.join(workdir, f));
  }
}

/**
 * An earlier result, and files from before the split into packages: gone
 * before a new build starts, so the space check holds and no old manifest
 * can describe new files. The rootfs is replaced in step 3.
 */
async function removeStale(workdir: string): Promise<void> {
  for (const f of BUILD_FILES.filter(f => !['rootfs', 'iso'].includes(f))) {
    await removeTree(path.join(workdir, f));
  }
}

function builderVersion(): string {
  const pkg = JSON.parse(fs.readFileSync(path.join(BUILDER_DIR,
    'package.json'), 'utf8')) as { version: string };
  return pkg.version;
}
