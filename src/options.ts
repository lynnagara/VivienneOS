import path from 'node:path';
import { parseArgs } from 'node:util';

import { FORMATS } from '@vivienneos/installer';
import type { OutputFormat } from '@vivienneos/installer';


// ========================================================================= //
//                                  PARSING                                  //
// ========================================================================= //

export type Mode = 'help' | 'print-config' | 'check-config' | 'build';

export interface AgentOptions {
  mode: Mode;
  /** The user's settings file, if any. */
  config?: string;
  iso?: string;
  /** Absolute. */
  workdir: string;
  fast: boolean;
  allowAnyDisk: boolean;
  /**
   * What the command line sets in the settings' output section; paths
   * absolute.
   */
  output: { format?: OutputFormat, path?: string, device?: string };
}

/**
 * A mistake on the command line: shown with the usage.
 */
export class UsageError extends Error {}

/**
 * The command line, checked. Relative paths are made absolute against
 * cwd. Throws UsageError.
 */
export function parseOptions(argv: string[], cwd = process.cwd())
  : AgentOptions {
  let args;
  try {
    args = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'config': { type: 'string' },
        'format': { type: 'string' },
        'output': { type: 'string' },
        'device': { type: 'string' },
        'image': { type: 'string' },
        'iso': { type: 'string' },
        'workdir': { type: 'string', default: 'work' },
        'allow-any-disk': { type: 'boolean', default: false },
        'fast': { type: 'boolean', default: false },
        'print-config': { type: 'boolean', default: false },
        'check-config': { type: 'boolean', default: false },
        'help': { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  const { values: v, positionals } = args;
  const abs = (p: string | undefined) =>
    (p === undefined ? undefined : path.resolve(cwd, p));

  const mode: Mode = v.help ? 'help' : v['print-config'] ? 'print-config'
    : v['check-config'] ? 'check-config' : 'build';

  // ** Output ** //
  if (v.format !== undefined &&
      !(FORMATS as readonly string[]).includes(v.format)) {
    throw new UsageError(`--format: one of ${FORMATS.join(', ')}, not ` +
      `"${v.format}"`);
  }
  let format = v.format as OutputFormat | undefined;
  let output = v.output;
  let device = v.device;
  if (positionals.length > 1) {
    throw new UsageError(`One device at most, not ${positionals.join(' ')}`);
  }
  if (positionals[0] !== undefined) {
    if (device !== undefined) {
      throw new UsageError('Give the device once: --device /dev/sdX');
    }
    device = positionals[0];
  }
  if (v.image !== undefined) {
    if ((format !== undefined && format !== 'img') || output !== undefined) {
      throw new UsageError('--image FILE is short for --format img ' +
        '--output FILE: give one or the other');
    }
    format = 'img';
    output = v.image;
  }
  if (device !== undefined) {
    format ??= 'usb';
    if (format !== 'usb') {
      throw new UsageError(`A device (${device}) is only for --format usb`);
    }
  }
  if (output !== undefined && format === 'usb') {
    throw new UsageError('--output is for tar, iso, img and zip; usb ' +
      'writes to --device');
  }

  return {
    mode,
    config: abs(v.config),
    iso: abs(v.iso),
    workdir: abs(v.workdir)!,
    fast: v.fast,
    allowAnyDisk: v['allow-any-disk'],
    output: {
      ...(format !== undefined ? { format } : {}),
      ...(output !== undefined ? { path: abs(output)! } : {}),
      ...(device !== undefined ? { device } : {}),
    },
  };
}
