import fs from 'node:fs';
import path from 'node:path';

import {
  InstallError, info, onCleanup, read, run, tryRead, warn,
} from './run.ts';


// ========================================================================= //
//                                 MOUNTING                                  //
// ========================================================================= //

/**
 * Mount something and remember to unmount it. Returns the undo.
 */
export async function mount(args: string[], target: string, lazy = true)
  : Promise<() => Promise<void>> {
  fs.mkdirSync(target, { recursive: true });
  await run('mount', [...args, target]);
  return onCleanup(`unmount ${target}`, () => unmount(target, lazy));
}

/**
 * Unmount. Something that has just finished (udev probing a new
 * partition, a command in the chroot) can hold a mount for a moment, so
 * it retries quietly for a few seconds. Then, if `lazy`, it detaches it
 * lazily (gone from the folder now, freed once nothing uses it); if not,
 * it stops with an error. The stick's own filesystems are never detached
 * lazily: they must be fully closed before they're checked or erased.
 */
export async function unmount(target: string, lazy = true): Promise<void> {
  for (let i = 0; i < 5; i++) {
    if (await tryRead('umount', [target]) !== null) {
      return;
    }
    await run('sync', []);
    await new Promise(r => setTimeout(r, 1000));
  }
  if (!lazy) {
    throw new InstallError(`Couldn't unmount ${target}: something is ` +
      'using it. Close any Files or terminal windows open there and run ' +
      'the installer again.');
  }
  await run('umount', ['--lazy', target]);
}

/**
 * Everything mounted at or under this folder. Uses the folder's real path
 * (/home may be a symlink) and findmnt's JSON, which keeps spaces and
 * other characters exact. Fails, rather than answering "nothing", if it
 * can't tell.
 */
export async function mountedUnder(dir: string): Promise<string[]> {
  const abs = fs.existsSync(dir) ? fs.realpathSync(dir) : path.resolve(dir);
  const out = await read('findmnt', ['--json', '--list', '-o', 'TARGET']);
  const targets = (JSON.parse(out) as { filesystems: { target: string }[] })
    .filesystems.map(f => f.target);
  return targets.filter(t => t === abs || t.startsWith(abs + '/'));
}

/**
 * Delete a folder (or file) from the build folder. Refuses if anything is
 * still mounted inside it, and never crosses into another filesystem, so
 * a leftover bind mount of /dev can't take this PC's files with it.
 */
export async function removeTree(p: string): Promise<void> {
  if (!fs.existsSync(p) && !isLink(p)) {
    return;
  }
  const left = await mountedUnder(p);
  if (left.length > 0) {
    throw new InstallError(`Still mounted from an earlier run: ` +
      `${left.join(', ')}. Unmount them with\n  ${unmountCommand(left)}\n` +
      'and start again.');
  }
  await run('rm', ['-rf', '--one-file-system', '--', p]);
}

/**
 * Unmount whatever an earlier, killed run left mounted in one of the
 * build folder's own folders (the ISO, or the chroot's /proc, /sys and
 * /dev), newest first, so the folder can be reused or deleted.
 */
export async function unmountLeftovers(dir: string): Promise<void> {
  const left = await mountedUnder(dir);
  if (left.length === 0) {
    return;
  }
  info(`Unmounting what an earlier run left in ${dir} ...`);
  for (const m of left.reverse()) {
    await unmount(m);
  }
}

/**
 * One command that unmounts all of these: `umount -R` on each that isn't
 * inside another one.
 */
export function unmountCommand(mounts: string[]): string {
  const top = [...new Set(mounts)].filter(m =>
    !mounts.some(o => o !== m && m.startsWith(o + '/')));
  return `sudo umount -R ${top.map(m => JSON.stringify(m)).join(' ')}`;
}

/**
 * Enter the chroot, run fn, and always leave. If fn failed, a problem
 * while leaving is only shown as a warning, so the real error is the one
 * reported.
 */
export async function inChroot<T>(ch: Chroot, full: boolean,
  fn: () => Promise<T>): Promise<T> {
  await ch.enter(full);
  let failed = false;
  try {
    return await fn();
  } catch (e) {
    failed = true;
    throw e;
  } finally {
    try {
      await ch.leave();
    } catch (e) {
      if (!failed) {
        throw e;
      }
      warn(`While cleaning up: ${(e as Error).message}`);
    }
  }
}


// ========================================================================= //
//                                  CHROOT                                   //
// ========================================================================= //

const ENV = [
  'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
  'HOME=/root',
  'LC_ALL=C.UTF-8',
  'LANG=C.UTF-8',
  'DEBIAN_FRONTEND=noninteractive',
  'TERM=dumb',
];

/**
 * A Debian system unpacked in a folder, ready to run commands in.
 * `full` also prepares it for apt: network, no services starting, and the
 * /.live-build marker so live-tools never copies a boot image onto a
 * running live stick.
 */
export class Chroot {
  readonly root: string;
  private undos: (() => Promise<void>)[] = [];
  /** Entered with `full`: commands use the host's DNS settings. */
  private network = false;
  private resolvBackup: string | null = null;

  constructor(root: string) {
    this.root = root;
  }

  path(p: string): string {
    return path.join(this.root, p);
  }

  async enter(full: boolean): Promise<void> {
    const r = (p: string) => this.path(p);
    this.undos.push(await mount(['-t', 'proc', 'proc'], r('proc')));
    this.undos.push(await mount(['-t', 'sysfs', 'sysfs'], r('sys')));
    this.undos.push(await mount(['--bind', '/dev'], r('dev')));
    // Private, so the mounts below don't also appear on the host's /dev.
    await run('mount', ['--make-private', r('dev')]);
    this.undos.push(await mount(['--bind', '/dev/pts'], r('dev/pts')));
    if (fs.existsSync('/dev/shm')) {
      this.undos.push(await mount(['-t', 'tmpfs', 'shm'], r('dev/shm')));
    }
    this.undos.push(await mount(['-t', 'tmpfs', 'tmpfs'], r('run')));
    if (!full) {
      return;
    }
    // Network: the host's resolv.conf, kept current (useHostDns) and
    // replaced by the system's own when leaving.
    const resolv = r('etc/resolv.conf');
    if (fs.existsSync(resolv) || isLink(resolv)) {
      this.resolvBackup = resolv + '.vivienneos';
      fs.renameSync(resolv, this.resolvBackup);
    }
    this.network = true;
    this.useHostDns();
    // No services start while packages install.
    fs.writeFileSync(r('usr/sbin/policy-rc.d'), '#!/bin/sh\nexit 101\n',
      { mode: 0o755 });
    fs.writeFileSync(r('.live-build'), '');
  }

  async leave(): Promise<void> {
    for (const f of ['usr/sbin/policy-rc.d', '.live-build']) {
      fs.rmSync(this.path(f), { force: true });
    }
    // The host's copy never stays in the system, even if it had none.
    if (this.network) {
      const resolv = this.path('etc/resolv.conf');
      fs.rmSync(resolv, { force: true });
      if (this.resolvBackup !== null) {
        fs.renameSync(this.resolvBackup, resolv);
        this.resolvBackup = null;
      }
      this.network = false;
    }
    while (this.undos.length > 0) {
      await this.undos.pop()!();
    }
    const left = await mountedUnder(this.root);
    if (left.length > 0) {
      throw new InstallError(`Still mounted: ${left.join(', ')}. ` +
        `Unmount them with\n  ${unmountCommand(left)}\nand run the ` +
        'installer again.');
    }
  }

  /**
   * Copy the host's current DNS settings in. Done before every command,
   * not only when entering: during a long build a VPN connecting, or a
   * new network, rewrites the host's /etc/resolv.conf, and a stale copy
   * then stops every download. Whatever is there is replaced, never
   * followed: a package may have made it a symlink.
   */
  useHostDns(hostFile = '/etc/resolv.conf'): void {
    const resolv = this.path('etc/resolv.conf');
    fs.rmSync(resolv, { force: true });
    fs.copyFileSync(hostFile, resolv);
  }

  /**
   * Run a shell command inside, output to the terminal.
   */
  async sh(script: string): Promise<void> {
    if (this.network) {
      this.useHostDns();
    }
    await run('chroot', [this.root, 'env', '-i', ...ENV, 'sh', '-ec',
      script]);
  }

  /**
   * Run a shell command inside and return its output.
   */
  async read(script: string): Promise<string> {
    if (this.network) {
      this.useHostDns();
    }
    return read('chroot', [this.root, 'env', '-i', ...ENV, 'sh', '-ec',
      script]);
  }

  /**
   * apt-get with answers that keep existing config files.
   */
  async apt(args: string): Promise<void> {
    await this.sh('apt-get -y -o Dpkg::Options::=--force-confdef ' +
      `-o Dpkg::Options::=--force-confold ${args}`);
  }

  /**
   * Write a file inside (creating folders), root-owned.
   */
  write(p: string, content: string | Buffer, mode = 0o644): void {
    const f = this.path(p);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.rmSync(f, { force: true });
    fs.writeFileSync(f, content, { mode });
    fs.chmodSync(f, mode);
    fs.chownSync(f, 0, 0);
  }

  /**
   * Copy a host file inside, root-owned.
   */
  copy(from: string, p: string, mode = 0o644): void {
    this.write(p, fs.readFileSync(from), mode);
  }

  exists(p: string): boolean {
    return fs.existsSync(this.path(p));
  }

  readFile(p: string): string {
    return fs.readFileSync(this.path(p), 'utf8');
  }
}

function isLink(p: string): boolean {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}
