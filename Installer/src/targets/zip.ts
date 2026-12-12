import path from 'node:path';

import type { BuildResult } from '@vivienneos/builder';
import { info } from '@vivienneos/builder/system';
import type { Tool } from '@vivienneos/builder/system';

import { checkOutputFile, makeViaPart } from '../lib/files.ts';
import { writeZip } from '../lib/zip.ts';
import { required } from './target.ts';
import type { Target, TargetOptions } from './target.ts';


// ========================================================================= //
//                                    ZIP                                    //
// ========================================================================= //

/**
 * The same vivienneos/ folder as the tar, as a zip file. Stored, not
 * compressed, for the same reason. Written by the installer itself.
 */
export class ZipTarget implements Target {
  readonly format = 'zip';
  readonly needsRoot = false;
  readonly tools: readonly Tool[] = [];
  readonly label: string;
  private readonly file: string;

  constructor(o: TargetOptions) {
    this.file = path.resolve(required(o.path, 'the zip file to make'));
    this.label = this.file;
  }

  async validate(): Promise<void> {
    checkOutputFile(this.file);
  }

  async write(result: BuildResult): Promise<string> {
    info(`Zipping the system into ${this.file} ...`);
    await makeViaPart(this.file, part =>
      writeZip(part, result.dir, 'vivienneos'));
    return `${this.file} is ready: the whole system, in a vivienneos/ ` +
      'folder (manifest.json describes it).';
  }
}
