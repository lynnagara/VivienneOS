import path from 'node:path';

import { GiB, MiB, Validator, absAgainst, isObj } from '@vivienneos/builder';
import type { Obj } from '@vivienneos/builder';


/** This package's folder (the Installer repository). */
export const INSTALLER_DIR = path.resolve(import.meta.dirname, '..');


// ========================================================================= //
//                                   TYPES                                   //
// ========================================================================= //

/**
 * Where the finished system goes. tar, the default, is the whole system
 * in one uncompressed archive (the system image is compressed already).
 */
export const FORMATS = ['tar', 'iso', 'usb', 'img', 'zip'] as const;
export type OutputFormat = typeof FORMATS[number];

/**
 * The stick's (and image's) partitions: EFI, LIVE (the system) and
 * persistence (your changes).
 */
export interface Partitions {
  efi_size: string;
  live_size: string;
  /** null: the rest of the stick. */
  persistence_size: string | null;
  /** img only: the image file's size. */
  image_size: string;
}

export interface OutputSettings {
  format: OutputFormat;
  /** The file to make (tar, iso, img, zip); null: vivienneos.<format>. */
  path: string | null;
  /** The stick to erase (usb only). Never guessed. */
  device: string | null;
}

/**
 * The settings the installer uses.
 */
export interface InstallSettings {
  partitions: Partitions;
  output: OutputSettings;
}

/** A file name extension for each format that makes a file. */
export const EXTENSIONS: Record<OutputFormat, string | null> = {
  tar: '.tar', iso: '.iso', usb: null, img: '.img', zip: '.zip',
};

/**
 * The file to make when output.path is null: vivienneos.<format> in dir
 * (the current folder). Null for usb.
 */
export function defaultOutputPath(format: OutputFormat, dir: string)
  : string | null {
  const ext = EXTENSIONS[format];
  return ext === null ? null : path.resolve(dir, 'vivienneos' + ext);
}


// ========================================================================= //
//                                VALIDATION                                 //
// ========================================================================= //

/**
 * Make output.path absolute, relative to the settings file it's in.
 */
export function resolveInstallPaths(data: Obj, dir: string): void {
  const out = data.output;
  if (isObj(out) && 'path' in out) {
    out.path = absAgainst(dir)(out.path);
  }
}

/**
 * Check the installer's sections of merged settings: partitions and
 * output. Problems go to errs.
 */
export function validateInstallSettings(c: Obj, errs: string[]): void {
  const v = new Validator(errs);
  validatePartitions(c, v, errs);

  const o = v.obj(c, 'output');
  v.oneOf(o, 'output.format', FORMATS);
  v.str(o, 'output.path', /^\/./, 'a file path', true);
  const device = v.str(o, 'output.device', /^\/dev\/\S+$/,
    'a whole disk such as /dev/sdb', true);
  if (o.format === 'usb' && device === null && o.device === null) {
    errs.push('output.device: format "usb" needs the stick to erase, ' +
      'e.g. --device /dev/sdb. It is never guessed.');
  }
}

function validatePartitions(c: Obj, v: Validator, errs: string[]): void {
  const p = v.obj(c, 'partitions');
  const efi = v.size(p, 'partitions.efi_size', 256 * MiB);
  const live = v.size(p, 'partitions.live_size', 8 * GiB);
  const image = v.size(p, 'partitions.image_size', 16 * GiB);
  const persist = p.persistence_size === null ? 1 * GiB
    : v.size(p, 'partitions.persistence_size', 1 * GiB);
  if (efi && live && image && persist &&
      efi + live + persist + 2 * MiB > image) {
    errs.push('partitions.image_size: too small for the EFI, LIVE and ' +
      'persistence partitions (persistence needs at least 1G)');
  }
}
