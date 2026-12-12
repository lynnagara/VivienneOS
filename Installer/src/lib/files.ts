import fs from 'node:fs';
import path from 'node:path';

import type { BuildResult } from '@vivienneos/builder';
import {
  InstallError, onCleanup, removeTree,
} from '@vivienneos/builder/system';


// ========================================================================= //
//                                 BOOT MENU                                 //
// ========================================================================= //

/**
 * The build's boot menu, with the filesystem UUID of wherever live/ ends
 * up: the stick's LIVE partition, or the ISO.
 */
export function grubCfgFor(result: BuildResult, uuid: string): string {
  return fs.readFileSync(result.paths.grubCfg, 'utf8')
    .replaceAll(result.manifest.boot.live_uuid_placeholder, uuid);
}


// ========================================================================= //
//                               OUTPUT FILES                                //
// ========================================================================= //

/**
 * Before the build: the output file doesn't exist yet (nothing is ever
 * overwritten), and its folder does and can be written to.
 */
export function checkOutputFile(file: string): void {
  if (exists(file)) {
    throw new InstallError(`${file} already exists. Delete it or pick ` +
      'another name.');
  }
  const dir = path.dirname(file);
  let isDir = false;
  try {
    isDir = fs.statSync(dir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) {
    throw new InstallError(`${dir} isn't a folder, so ${file} can't be ` +
      'made there.');
  }
  try {
    fs.accessSync(dir, fs.constants.W_OK);
  } catch {
    throw new InstallError(`Can't write to ${dir}, for ${file}.`);
  }
}

/**
 * Make `file` as `file.part`, and give it its name only once `make` has
 * finished, so a half-written file never has the real name. The part
 * file is deleted if `make` fails or the run is stopped. Never replaces
 * a file that appeared meanwhile.
 */
export async function makeViaPart(file: string,
  make: (part: string) => Promise<void>): Promise<void> {
  const part = file + '.part';
  fs.rmSync(part, { force: true });
  let done = false;
  const forget = onCleanup(`delete ${part}`, async () => {
    if (!done) {
      fs.rmSync(part, { force: true });
    }
  });
  try {
    await make(part);
    try {
      // A hard link fails if the name is taken: no overwriting.
      fs.linkSync(part, file);
    } catch (e) {
      throw new InstallError(`Couldn't name the finished file ${file} ` +
        `(${(e as Error).message}).`);
    }
    done = true;
    fs.rmSync(part, { force: true });
  } finally {
    await forget();
  }
}

/**
 * A new, empty folder of the installer's own in the work folder, for
 * mount points and small files.
 */
export async function freshScratch(workdir: string): Promise<string> {
  const dir = path.join(workdir, 'install');
  await removeTree(dir);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function exists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}
