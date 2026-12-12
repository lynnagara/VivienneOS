import fs from 'node:fs';
import path from 'node:path';

import { InstallError } from './lib/run.ts';


// ========================================================================= //
//                                 CONTRACT                                  //
// ========================================================================= //

/**
 * manifest.json, written last by a build, so a folder that has one holds
 * a finished build. Paths are relative to the manifest's folder, so the
 * folder can be moved, or packed and unpacked (the tar output is one).
 */
export interface BuildManifest {
  /** This format's version; changes when a field changes meaning. */
  schema: 1;
  name: 'VivienneOS';
  /** The builder's version (Builder/package.json). */
  version: string;
  /** When the build finished, ISO 8601 in UTC. */
  built_at: string;
  debian: {
    /** debian.suite, e.g. "trixie". */
    suite: string;
    /** The Debian Live ISO it was built from (file name). */
    iso: string;
  };
  /** The kernel version in live/vmlinuz, e.g. "6.12.48+deb13-amd64". */
  kernel: string;
  /**
   * SHA-256 of the settings saved in the system, at
   * /etc/vivienneos/build-config.json (no passwords or local paths).
   */
  config_hash: string;
  boot: {
    /**
     * The boot menu, with live_uuid_placeholder where the filesystem
     * UUID of the partition (or ISO) holding live/ goes.
     */
    grub_cfg: string;
    live_uuid_placeholder: string;
  };
  files: {
    vmlinuz: string;
    initrd: string;
    squashfs: string;
    /** The package list, as on Debian's ISO. */
    packages: string;
    /** Debian's signed shim, booted by the firmware (BOOTX64.EFI). */
    shim: string;
    /** Debian's signed GRUB, started by the shim (grubx64.efi). */
    grub: string;
  };
  /**
   * The finished system, unpacked: the stick and image outputs format
   * ext4 with its own tools. Null, or missing on disk, once it's deleted
   * or when the result was moved without it.
   */
  rootfs: string | null;
}

/**
 * A build, ready to be written out. It's all in `dir`; `paths` are the
 * manifest's paths made absolute.
 */
export interface BuildResult {
  dir: string;
  manifest: BuildManifest;
  paths: {
    vmlinuz: string;
    initrd: string;
    squashfs: string;
    packages: string;
    shim: string;
    grub: string;
    grubCfg: string;
    /** Null if the manifest has none, or it isn't on disk any more. */
    rootfs: string | null;
  };
}


// ========================================================================= //
//                                  LAYOUT                                   //
// ========================================================================= //

export const MANIFEST_FILE = 'manifest.json';

/** The build result's folder, in the work folder. */
export const RESULT_DIR = 'build';

/** No boot menu title or option may contain "$", so this can't clash. */
export const LIVE_UUID_PLACEHOLDER = '${LIVE_UUID}';

/** Where each file goes in the result folder. */
export const RESULT_LAYOUT = {
  vmlinuz: 'live/vmlinuz',
  initrd: 'live/initrd.img',
  squashfs: 'live/filesystem.squashfs',
  packages: 'live/filesystem.packages',
  shim: 'EFI/BOOT/BOOTX64.EFI',
  grub: 'EFI/BOOT/grubx64.efi',
  grubCfg: 'grub.cfg',
} as const;

/**
 * Everything a build leaves in the work folder apart from Debian's ISO
 * and SHA256SUMS. The last few are where the single-package installer
 * kept its files, so an older work folder is cleaned up too.
 */
export const BUILD_FILES = ['rootfs', RESULT_DIR, 'iso',
  'filesystem.squashfs', 'filesystem.packages', 'efi', 'mnt', 'grub.cfg',
  'persistence.conf'];


// ========================================================================= //
//                                  READING                                  //
// ========================================================================= //

/**
 * The build result in dir, checked: a manifest this version understands,
 * and every file it lists. Throws InstallError if not.
 */
export function readBuildResult(dir: string): BuildResult {
  const abs = path.resolve(dir);
  const file = path.join(abs, MANIFEST_FILE);
  let m: BuildManifest;
  try {
    m = JSON.parse(fs.readFileSync(file, 'utf8')) as BuildManifest;
  } catch (e) {
    throw new InstallError(`${abs} isn't a finished VivienneOS build: ` +
      `can't read ${MANIFEST_FILE} (${(e as Error).message})`);
  }
  if (m === null || typeof m !== 'object' || m.name !== 'VivienneOS') {
    throw new InstallError(`${file} isn't a VivienneOS build manifest`);
  }
  if (m.schema !== 1) {
    throw new InstallError(`${file} is format ${String(m.schema)}; this ` +
      'version reads format 1. Use the same version to build and write.');
  }
  if (typeof m.files !== 'object' || m.files === null ||
      typeof m.boot !== 'object' || m.boot === null) {
    throw new InstallError(`${file} is incomplete: no files or boot`);
  }
  const at = (p: string) => path.resolve(abs, p);
  const paths = {
    vmlinuz: at(m.files.vmlinuz),
    initrd: at(m.files.initrd),
    squashfs: at(m.files.squashfs),
    packages: at(m.files.packages),
    shim: at(m.files.shim),
    grub: at(m.files.grub),
    grubCfg: at(m.boot.grub_cfg),
    rootfs: m.rootfs === null ? null : at(m.rootfs),
  };
  const missing = Object.entries(paths)
    .filter(([k, p]) => k !== 'rootfs' && p !== null && !isFile(p))
    .map(([, p]) => p);
  if (missing.length > 0) {
    throw new InstallError(`The build in ${abs} is incomplete; missing:\n` +
      missing.map(p => '  - ' + p).join('\n'));
  }
  // The stick and image outputs format ext4 with the system's own tools.
  if (paths.rootfs !== null && !['usr/sbin', 'sbin'].some(d =>
    fs.existsSync(path.join(paths.rootfs!, d, 'mkfs.ext4')))) {
    paths.rootfs = null;
  }
  return { dir: abs, manifest: m, paths };
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}
