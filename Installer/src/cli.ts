import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  BUILDER_DIR, ConfigError, mergeSettings, readBuildResult, readSettingsFile,
  unreadable,
} from '@vivienneos/builder';
import type { BuildResult } from '@vivienneos/builder';
import {
  InstallError, cleanupAll, cleanupOnSignals, info, step,
} from '@vivienneos/builder/system';

import {
  FORMATS, INSTALLER_DIR, defaultOutputPath, resolveInstallPaths,
  validateInstallSettings,
} from './config.ts';
import type { OutputFormat, Partitions } from './config.ts';
import { createTarget } from './targets/index.ts';


// ========================================================================= //
//                                   USAGE                                   //
// ========================================================================= //

const USAGE = `VivienneOS installer: writes a finished build (a folder with
manifest.json, made by the builder) out as a file or to a stick. Most
people want the agent instead: Agent/src/cli.ts.

From the folder that holds Agent, Builder and Installer:

A tar file:   node Installer/src/cli.ts --build work/build
An ISO file:  node Installer/src/cli.ts --build work/build \\
                --format iso --output vivienneos.iso
A stick:      sudo "$(command -v node)" Installer/src/cli.ts \\
                --build work/build --format usb --device /dev/sdX \\
                --config Agent/vivienneos.json

Options:
  --build DIR        the build: the folder with manifest.json
                     (default ./work/build)
  --format FORMAT    ${FORMATS.join(', ')} (default tar)
  --output FILE      the file to make, for tar, iso, img and zip
                     (default ./vivienneos.<format>)
  --device DEV       the stick or SD card to erase, for usb
  --config FILE      settings with the partition sizes, for usb and img;
                     later files are merged over earlier ones
  --workdir DIR      for temporary files (default: the build's parent)
  --allow-any-disk   allow a target disk that isn't USB or SD
  -h, --help         show this help
`;


// ========================================================================= //
//                                   MAIN                                    //
// ========================================================================= //

async function main(): Promise<number> {
  let opt;
  try {
    opt = parseArgs({
      options: {
        'build': { type: 'string', default: 'work/build' },
        'format': { type: 'string', default: 'tar' },
        'output': { type: 'string' },
        'device': { type: 'string' },
        'config': { type: 'string', multiple: true, default: [] },
        'workdir': { type: 'string' },
        'allow-any-disk': { type: 'boolean', default: false },
        'help': { type: 'boolean', short: 'h', default: false },
      },
    }).values;
  } catch (e) {
    console.error(`${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (opt.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  const format = opt.format as OutputFormat;
  if (!FORMATS.includes(format)) {
    console.error(`--format: one of ${FORMATS.join(', ')}\n\n${USAGE}`);
    return 2;
  }
  const disk = format === 'usb';
  if (disk ? opt.output !== undefined : opt.device !== undefined) {
    console.error(`${disk ? '--output' : '--device'} doesn't go with ` +
      `--format ${format}.\n\n${USAGE}`);
    return 2;
  }

  // ** Settings: only the partition sizes come from a file ** //
  let partitions: Partitions | undefined;
  if (format === 'usb' || format === 'img') {
    try {
      partitions = loadPartitions(opt.config);
    } catch (e) {
      if (e instanceof ConfigError) {
        console.error(e.message);
        return 1;
      }
      throw e;
    }
  }

  const buildDir = path.resolve(opt.build);
  const workdir = path.resolve(opt.workdir ?? path.dirname(buildDir));
  const target = createTarget(format, {
    device: opt.device ?? null,
    path: disk ? null : path.resolve(opt.output ??
      defaultOutputPath(format, process.cwd())!),
    partitions,
    allowAnyDisk: opt['allow-any-disk'],
    workdir,
    // Never the disk holding this program (both packages it runs from).
    protect: [buildDir, workdir, INSTALLER_DIR, BUILDER_DIR],
  });
  if (target.needsRoot && process.getuid?.() !== 0) {
    console.error(`--format ${format} needs root: sudo "$(command -v ` +
      'node)" Installer/src/cli.ts ...');
    return 1;
  }

  cleanupOnSignals();
  try {
    const result: BuildResult = readBuildResult(buildDir);
    step(1, 2, `Checking ${target.label}`);
    await target.validate();
    step(2, 2, `Writing ${target.label}`);
    const ready = await target.write(result);
    console.log('\nDone.');
    info(ready);
    return 0;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(e instanceof InstallError ? `\n${msg}`
      : `\nUnexpected error: ${msg}`);
    return 1;
  } finally {
    await cleanupAll();
  }
}

/**
 * The partitions section of the settings files, merged in order and
 * checked. Other sections are left alone.
 */
function loadPartitions(files: string[]): Partitions {
  const [first, ...rest] = files;
  if (first === undefined) {
    throw new ConfigError(['usb and img need the partition sizes: give ' +
      'the settings with --config (e.g. Agent/vivienneos.json)']);
  }
  const errs: string[] = [];
  const merged = readSettingsFile(first, errs, [resolveInstallPaths]);
  for (const f of rest) {
    mergeSettings(merged, readSettingsFile(f, errs, [resolveInstallPaths]),
      '', errs);
  }
  if (!unreadable(errs)) {
    // The output comes from the command line, not the files.
    merged.output = { format: 'tar', path: null, device: null };
    validateInstallSettings(merged, errs);
  }
  if (errs.length > 0) {
    throw new ConfigError(errs);
  }
  return merged.partitions as Partitions;
}

process.exitCode = await main();
