import path from 'node:path';

import type { BuildResult } from '@vivienneos/builder';
import {
  InstallError, PKG, info, missingTools, run,
} from '@vivienneos/builder/system';
import type { Tool } from '@vivienneos/builder/system';

import { checkOutputFile, makeViaPart } from '../lib/files.ts';
import { required } from './target.ts';
import type { Target, TargetOptions } from './target.ts';


// ========================================================================= //
//                                    TAR                                    //
// ========================================================================= //

/**
 * The default: the whole system in one uncompressed tar file, inside a
 * vivienneos/ folder: manifest.json, grub.cfg, live/ and EFI/. It's a
 * complete build result, so it can be unpacked and written out later.
 * No compression: the system image (live/filesystem.squashfs, nearly all
 * of it) is compressed already.
 */
export class TarTarget implements Target {
  readonly format = 'tar';
  readonly needsRoot = false;
  readonly tools: readonly Tool[] = [{ name: 'tar', pkg: PKG.tar }];
  readonly label: string;
  private readonly file: string;

  constructor(o: TargetOptions) {
    this.file = path.resolve(required(o.path, 'the tar file to make'));
    this.label = this.file;
  }

  async validate(): Promise<void> {
    const missing = missingTools([...this.tools]);
    if (missing !== null) {
      throw new InstallError(missing);
    }
    checkOutputFile(this.file);
  }

  async write(result: BuildResult): Promise<string> {
    info(`Packing the system into ${this.file} ...`);
    await makeViaPart(this.file, part => run('tar', [
      '--create', '--file', part, '--directory', result.dir,
      // ./x becomes vivienneos/x
      '--transform', 's,^\\.,vivienneos,',
      '--sort=name', '--owner=0', '--group=0', '--numeric-owner',
      '.',
    ]));
    return `${this.file} is ready: the whole system, in a vivienneos/ ` +
      'folder (manifest.json describes it).';
  }
}
