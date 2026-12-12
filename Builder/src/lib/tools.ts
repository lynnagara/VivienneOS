import fs from 'node:fs';


// ========================================================================= //
//                                   TOOLS                                   //
// ========================================================================= //

/**
 * Package names: Debian/Ubuntu, Fedora, Arch, openSUSE.
 */
export interface Pkg { deb: string, fedora: string, arch: string, suse: string }

/**
 * A program this PC needs, and the package that has it.
 */
export interface Tool { name: string, pkg: Pkg }

export const PKG = {
  squashfs: {
    deb: 'squashfs-tools', fedora: 'squashfs-tools', arch: 'squashfs-tools',
    suse: 'squashfs',
  },
  utilLinux: {
    deb: 'util-linux mount', fedora: 'util-linux', arch: 'util-linux',
    suse: 'util-linux',
  },
  dosfs: {
    deb: 'dosfstools', fedora: 'dosfstools', arch: 'dosfstools',
    suse: 'dosfstools',
  },
  gpgv: {
    deb: 'gpgv', fedora: 'gnupg2', arch: 'gnupg', suse: 'gpg2',
  },
  coreutils: {
    deb: 'coreutils', fedora: 'coreutils', arch: 'coreutils',
    suse: 'coreutils',
  },
  tar: {
    deb: 'tar', fedora: 'tar', arch: 'tar', suse: 'tar',
  },
  xorriso: {
    deb: 'xorriso', fedora: 'xorriso', arch: 'libisoburn', suse: 'xorriso',
  },
  mtools: {
    deb: 'mtools', fedora: 'mtools', arch: 'mtools', suse: 'mtools',
  },
} as const satisfies Record<string, Pkg>;

/**
 * What building needs. ext4 is formatted and checked with the new
 * system's own tools (inside the chroot), so the host's e2fsprogs version
 * doesn't matter.
 */
export const BUILD_TOOLS: Tool[] = [
  { name: 'unsquashfs', pkg: PKG.squashfs },
  { name: 'mksquashfs', pkg: PKG.squashfs },
  { name: 'mount', pkg: PKG.utilLinux },
  { name: 'umount', pkg: PKG.utilLinux },
  { name: 'findmnt', pkg: PKG.utilLinux },
  { name: 'chroot', pkg: PKG.coreutils },
  { name: 'sync', pkg: PKG.coreutils },
  { name: 'gpgv', pkg: PKG.gpgv },
];

const PATH_DIRS = ['/usr/local/sbin', '/usr/local/bin', '/usr/sbin',
  '/usr/bin', '/sbin', '/bin'];

/**
 * The full path of a program, also looking in the sbin folders that a
 * normal user's PATH may leave out; or null.
 */
export function findTool(name: string): string | null {
  const dirs = [...(process.env.PATH ?? '').split(':').filter(Boolean),
    ...PATH_DIRS];
  for (const d of dirs) {
    try {
      fs.accessSync(`${d}/${name}`, fs.constants.X_OK);
      return `${d}/${name}`;
    } catch {
      // not here
    }
  }
  return null;
}

export function hasTool(name: string): boolean {
  return findTool(name) !== null;
}

/**
 * The tools that are missing (each name once), and how to install them;
 * null if none is.
 */
export function missingTools(tools: Tool[]): string | null {
  const seen = new Set<string>();
  const missing = tools.filter(t => {
    if (seen.has(t.name)) {
      return false;
    }
    seen.add(t.name);
    return !hasTool(t.name);
  });
  if (missing.length === 0) {
    return null;
  }
  const pkgs = (k: keyof Pkg) =>
    [...new Set(missing.map(t => t.pkg[k]))].join(' ');
  return `Missing tools: ${missing.map(t => t.name).join(', ')}. ` +
    'Install:\n' +
    `      Debian, Ubuntu:  sudo apt install ${pkgs('deb')}\n` +
    `      Fedora:          sudo dnf install ${pkgs('fedora')}\n` +
    `      Arch:            sudo pacman -S ${pkgs('arch')}\n` +
    `      openSUSE:        sudo zypper install ${pkgs('suse')}`;
}
