import type { BuildResult } from '@vivienneos/builder';
import type { Tool } from '@vivienneos/builder/system';

import type { OutputFormat, Partitions } from '../config.ts';


// ========================================================================= //
//                                  TARGETS                                  //
// ========================================================================= //

/**
 * One output format. The installer only ever writes a build out: it
 * never changes what's inside the system.
 */
export interface Target {
  readonly format: OutputFormat;
  /** What it writes to, for messages: a device or a file. */
  readonly label: string;
  /** Needs root to write (erasing a disk, loop devices, mounting). */
  readonly needsRoot: boolean;
  /** The programs write() needs on this PC. */
  readonly tools: readonly Tool[];
  /**
   * Before the build: check the target can be written, and (usb) ask the
   * user to confirm erasing it. Throws InstallError if not.
   */
  validate(): Promise<void>;
  /**
   * Write the build out. Returns what to tell the user once it's ready.
   */
  write(result: BuildResult): Promise<string>;
}

export interface TargetOptions {
  /** usb: the stick to erase. Required; never guessed. */
  device?: string | null;
  /** tar, iso, img, zip: the file to make. Required; never overwritten. */
  path?: string | null;
  /** usb and img: the partitions. */
  partitions?: Partitions;
  /** usb: also accept a disk that isn't USB or SD. */
  allowAnyDisk?: boolean;
  /**
   * The work folder: the target makes (and deletes) its own install/
   * folder in it.
   */
  workdir: string;
  /**
   * usb: paths whose disks must never be erased, besides / and a running
   * live system's medium: the work folder, this program, the ISO ...
   */
  protect?: string[];
}

/**
 * A setting a target can't do without.
 */
export function required<T>(value: T | null | undefined, what: string)
  : T {
  if (value === null || value === undefined) {
    throw new Error(`Missing ${what}`);
  }
  return value;
}
