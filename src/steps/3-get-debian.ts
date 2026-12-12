import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebStream } from 'node:stream/web';

import { ASSETS_DIR } from '../config.ts';
import type { BuildConfig } from '../config.ts';
import { mount, removeTree, unmountLeftovers } from '../lib/chroot.ts';
import { InstallError, info, read, run } from '../lib/run.ts';


// ========================================================================= //
//                                  STEP 3                                   //
// ========================================================================= //

/**
 * Debian's own system, unpacked into workdir/rootfs: from a verified ISO,
 * the one already in workdir, a fresh download, or the one given with
 * --iso. Returns the ISO used and the rootfs folder.
 */
export async function getDebian(c: BuildConfig, workdir: string,
  iso?: string): Promise<{ iso: string, rootfs: string }> {
  const file = await getIso(c, workdir, iso);
  return { iso: file, rootfs: await unpackSystem(file, workdir) };
}


// ========================================================================= //
//                                 CHECKSUMS                                 //
// ========================================================================= //

/**
 * Debian's CD signing key (DF9B 9C49 EAA9 2984 3258 9D76 DA87 E80D 6294 BE9B,
 * "Debian CD signing key <debian-cd@lists.debian.org>", listed on
 * https://www.debian.org/CD/verify), which signs SHA256SUMS for releases.
 */
const DEBIAN_CD_KEY = path.join(ASSETS_DIR, 'keys', 'debian-cd.gpg');

async function fetchBytes(url: string): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch (e) {
    throw new InstallError(`Can't reach ${url} (${(e as Error).message}). ` +
      'Check the internet connection.');
  }
  if (!res.ok) {
    throw new InstallError(`${url}: ${res.status} ${res.statusText}. ` +
      'Check debian.iso_folder in the settings, or try again later.');
  }
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Debian's SHA256SUMS: file name → hash, once SHA256SUMS.sign shows that
 * Debian's CD signing key signed it. The checked copy is kept in workdir.
 */
async function fetchSums(folder: string, workdir: string)
  : Promise<Map<string, string>> {
  if (!fs.existsSync(DEBIAN_CD_KEY)) {
    throw new InstallError(`Debian's CD signing key is missing ` +
      `(${DEBIAN_CD_KEY}), so the ISO can't be checked.`);
  }
  const url = new URL('SHA256SUMS', folder).href;
  const [text, sig] = await Promise.all([fetchBytes(url),
    fetchBytes(url + '.sign')]);
  fs.mkdirSync(workdir, { recursive: true });
  const sumsFile = path.join(workdir, 'SHA256SUMS');
  const sigFile = sumsFile + '.sign';
  fs.writeFileSync(sumsFile, text);
  fs.writeFileSync(sigFile, sig);
  try {
    await read('gpgv', ['--keyring', DEBIAN_CD_KEY, '--', sigFile,
      sumsFile]);
  } catch (e) {
    const err = e as { stderr?: unknown, message: string };
    throw new InstallError(`${url} isn't signed by Debian's CD signing ` +
      `key, so it can't be trusted:\n${String(err.stderr ?? err.message)
        .trim()}`);
  }
  info('SHA256SUMS signature OK (Debian CD signing key)');

  const sums = new Map<string, string>();
  for (const line of text.toString('utf8').split('\n')) {
    const m = /^([0-9a-f]{64})\s+\*?(\S+)$/.exec(line.trim());
    if (m) {
      sums.set(m[2]!, m[1]!);
    }
  }
  return sums;
}

async function hashFile(file: string): Promise<string> {
  const h = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), h);
  return h.digest('hex');
}

function patternToRegExp(pattern: string): RegExp {
  const esc = pattern.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g,
    '\\$&'));
  return new RegExp('^' + esc.join('(.+)') + '$');
}

/** "13.10.0" > "13.9.1", compared number by number. */
function newer(a: string, b: string): number {
  const pa = a.split(/\D+/).map(Number), pb = b.split(/\D+/).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) {
      return d;
    }
  }
  return 0;
}

/**
 * Debian's major version for each release name. The build points apt at
 * debian.suite, so the ISO must be that release: current-live moves on to
 * the next one when it comes out.
 */
const DEBIAN_MAJOR: Record<string, number> = {
  bookworm: 12, trixie: 13, forky: 14, duke: 15,
};

/** 13 for "debian-live-13.2.0-amd64-gnome.iso"; null if there's none. */
function isoMajor(name: string): number | null {
  const m = /-(\d+)\.\d+(?:\.\d+)*-/.exec(name);
  return m ? Number(m[1]) : null;
}

function wantMajor(c: BuildConfig): number {
  const major = DEBIAN_MAJOR[c.debian.suite];
  if (major === undefined) {
    throw new InstallError(`debian.suite is "${c.debian.suite}", which ` +
      `this installer doesn't know. Known: ` +
      Object.keys(DEBIAN_MAJOR).join(', ') + '.');
  }
  return major;
}


// ========================================================================= //
//                              GETTING THE ISO                              //
// ========================================================================= //

/**
 * The verified Debian Live GNOME ISO: the user's file (--iso) or a fresh
 * download into workdir. Either way its SHA-256 must match Debian's list.
 */
async function getIso(c: BuildConfig, workdir: string, given?: string)
  : Promise<string> {
  const major = wantMajor(c);
  const sums = await fetchSums(c.debian.iso_folder, workdir);

  if (given !== undefined) {
    info(`Checking ${given} against Debian's SHA256SUMS ...`);
    const hash = await hashFile(given);
    // A renamed copy is fine as long as its hash is in the list.
    const known = sums.get(path.basename(given));
    const listed = known === hash ? path.basename(given) : !known
      ? [...sums].find(([, h]) => h === hash)?.[0] : undefined;
    if (listed !== undefined) {
      info('ISO checksum OK');
      const v = isoMajor(listed);
      if (v !== major) {
        throw new InstallError(`${given} is ${listed}, Debian ` +
          `${v ?? '(unknown version)'}, but debian.suite is ` +
          `${c.debian.suite} (Debian ${major}).`);
      }
      return path.resolve(given);
    }
    throw new InstallError(`${given} doesn't match Debian's current ` +
      `SHA256SUMS (${c.debian.iso_folder}). It may be damaged or an older ` +
      `release. Leave out --iso to download the current one.`);
  }

  const re = patternToRegExp(c.debian.iso_name);
  const matches = [...sums.keys()].map(n => [n, re.exec(n)?.[1]] as const)
    .filter((m): m is readonly [string, string] => m[1] !== undefined)
    .sort((a, b) => newer(b[1], a[1]));
  if (matches.length === 0) {
    throw new InstallError(`No ISO named ${c.debian.iso_name} in ` +
      `${c.debian.iso_folder}`);
  }
  const right = matches.filter(([n]) => isoMajor(n) === major);
  if (right.length === 0) {
    throw new InstallError(`${c.debian.iso_folder} only has ` +
      matches.map(([n]) => n).join(', ') + `, not Debian ${major} ` +
      `(debian.suite ${c.debian.suite}). Point debian.iso_folder at a ` +
      `Debian ${major} release, for example under ` +
      'https://cdimage.debian.org/cdimage/archive/.');
  }
  const name = right[0]![0];
  const want = sums.get(name)!;
  const file = path.join(workdir, name);

  if (fs.existsSync(file)) {
    info(`Checking the ${name} already in ${workdir} ...`);
    if (await hashFile(file) === want) {
      info('ISO checksum OK');
      return file;
    }
    fs.rmSync(file);
  }
  await download(new URL(name, c.debian.iso_folder).href, file, want);
  return file;
}

/**
 * Download to FILE.part, resuming a partial download if the server allows,
 * and rename it to FILE once its SHA-256 matches.
 */
async function download(url: string, file: string, want: string)
  : Promise<void> {
  const part = file + '.part';
  const have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  const res = await fetch(url, have > 0
    ? { headers: { Range: `bytes=${have}-` } } : {});
  // 416: nothing after `have`, so an earlier run got all of it but
  // stopped before checking it.
  if (res.status === 416 && have > 0) {
    await res.body?.cancel();
    await checkDownload(part, file, want);
    return;
  }
  if (!res.ok || !res.body) {
    throw new InstallError(`${url}: ${res.status} ${res.statusText}`);
  }
  const resumed = res.status === 206;
  const start = resumed ? have : 0;
  const total = start + Number(res.headers.get('content-length') ?? 0);
  info(`Downloading ${url}` + (resumed
    ? ` (resuming at ${mb(start)})` : ''));

  let done = start, last = 0;
  const body = Readable.fromWeb(res.body as WebStream<Uint8Array>);
  body.on('data', (chunk: Buffer) => {
    done += chunk.length;
    if (Date.now() - last > 5000) {
      last = Date.now();
      info(`${mb(done)} of ${total ? mb(total) : '?'}`);
    }
  });
  try {
    await pipeline(body, fs.createWriteStream(part,
      { flags: resumed ? 'a' : 'w' }));
  } catch (e) {
    throw new InstallError(`Download stopped at ${mb(done)} ` +
      `(${(e as Error).message}). Run the installer again to resume.`);
  }

  await checkDownload(part, file, want);
}

/**
 * Rename FILE.part to FILE if its SHA-256 matches; delete it if not.
 */
async function checkDownload(part: string, file: string, want: string)
  : Promise<void> {
  info('Checking the download ...');
  if (await hashFile(part) !== want) {
    fs.rmSync(part);
    throw new InstallError(`The downloaded ISO doesn't match Debian's ` +
      `SHA256SUMS, so it was deleted. Run the installer again.`);
  }
  fs.renameSync(part, file);
  info('ISO checksum OK');
}

function mb(bytes: number): string {
  return `${Math.round(bytes / 1e6)} MB`;
}


// ========================================================================= //
//                                 UNPACKING                                 //
// ========================================================================= //

/**
 * Unpack the ISO's system image into workdir/rootfs, replacing any
 * earlier attempt.
 */
async function unpackSystem(iso: string, workdir: string)
  : Promise<string> {
  const rootfs = path.join(workdir, 'rootfs');
  const isoDir = path.join(workdir, 'iso');
  // A run that was stopped hard can leave the ISO, or the chroot's /proc,
  // /sys and /dev, mounted here. Unmount them first: deleting the earlier
  // build is refused while anything is mounted inside it.
  await unmountLeftovers(isoDir);
  await unmountLeftovers(rootfs);
  if (fs.existsSync(rootfs)) {
    info('Removing the earlier build ...');
  }
  await removeTree(rootfs);
  const unmountIso = await mount(['-o', 'loop,ro', iso], isoDir);
  try {
    const squash = path.join(isoDir, 'live', 'filesystem.squashfs');
    if (!fs.existsSync(squash)) {
      throw new InstallError(`${iso} has no live/filesystem.squashfs: ` +
        'not a Debian Live ISO?');
    }
    info('Unpacking the system image (a few minutes) ...');
    await run('unsquashfs', ['-d', rootfs, squash]);
  } finally {
    await unmountIso();
  }
  return rootfs;
}
