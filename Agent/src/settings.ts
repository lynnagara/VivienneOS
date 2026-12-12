import fs from 'node:fs';
import path from 'node:path';

import {
  BUILDER_DIR, BUILD_FILES, ConfigError, isObj, mergeSettings,
  pickBuildConfig, readSettingsFile, resolveBuildPaths, unreadable,
  validateBuildConfig,
} from '@vivienneos/builder';
import type { BuildConfig, Obj } from '@vivienneos/builder';
import { InstallError } from '@vivienneos/builder/system';
import {
  INSTALLER_DIR, defaultOutputPath, resolveInstallPaths,
  validateInstallSettings,
} from '@vivienneos/installer';
import type { InstallSettings } from '@vivienneos/installer';

import type { AgentOptions } from './options.ts';


// ========================================================================= //
//                                 CONSTANTS                                 //
// ========================================================================= //

export const AGENT_DIR = path.resolve(import.meta.dirname, '..');
/** The default settings, which a user's file changes. */
export const DEFAULTS_FILE = path.join(AGENT_DIR, 'vivienneos.json');
/**
 * This program's three packages, each wherever it's checked out (a
 * package linked from node_modules is its real folder): a disk holding
 * any of them is never erased.
 */
export const PROGRAM_DIRS = [AGENT_DIR, BUILDER_DIR, INSTALLER_DIR];

/** Each package makes its own path settings absolute. */
const RESOLVERS = [resolveBuildPaths, resolveInstallPaths];


// ========================================================================= //
//                                  LOADING                                  //
// ========================================================================= //

/**
 * The whole settings file, checked, split into what each package gets.
 */
export interface Settings {
  /** For the builder. */
  build: BuildConfig;
  /** For the installer; output.path is set (absolute) unless usb. */
  install: InstallSettings;
}

/**
 * Read the defaults, then merge the user's file over them: objects merge,
 * lists replace, "_" keys are comments, paths are relative to their file.
 * Then the command line's output and --fast, then every check. Throws
 * ConfigError with every problem found, so the user can fix them all at
 * once.
 */
export function loadSettings(o: Pick<AgentOptions, 'config' | 'fast' |
  'output'>, cwd = process.cwd(), defaultsFile = DEFAULTS_FILE): Settings {
  const errs: string[] = [];
  const merged = readSettingsFile(defaultsFile, errs, RESOLVERS);
  if (o.config !== undefined) {
    mergeSettings(merged, readSettingsFile(o.config, errs, RESOLVERS), '',
      errs);
  }
  // Unreadable files leave nothing useful to check. Unknown keys don't
  // stop the checks, so every problem is listed in one go.
  if (!unreadable(errs)) {
    if (isObj(merged.output)) {
      Object.assign(merged.output, o.output);
    }
    if (o.fast) {
      merged.fast_install = true;
    }
    validateBuildConfig(merged, errs);
    validateInstallSettings(merged, errs);
  }
  if (errs.length > 0) {
    throw new ConfigError(errs);
  }
  const install = {
    partitions: merged.partitions,
    output: merged.output,
  } as InstallSettings;
  install.output.path ??= defaultOutputPath(install.output.format, cwd);
  if (install.output.format === 'usb') {
    install.output.path = null;
  } else {
    install.output.device = null;
  }
  return { build: pickBuildConfig(merged as Obj), install };
}

/**
 * The default settings as --print-config shows them: the file's own text,
 * with each relative path rewritten to be right from `cwd`. Saved in that
 * folder (--print-config > my.json) and given back with --config, they
 * mean the same files. As written in the defaults file, the paths are
 * relative to Agent/, so a copy anywhere else would point at
 * pictures and settings that aren't there.
 */
export function printableDefaults(cwd = process.cwd(),
  defaultsFile = DEFAULTS_FILE): string {
  const text = fs.readFileSync(defaultsFile, 'utf8');
  // The path settings are what the resolvers change: compare the file as
  // written with a resolved copy.
  const written = JSON.parse(text) as unknown;
  const resolved = structuredClone(written) as Obj;
  for (const resolve of RESOLVERS) {
    resolve(resolved, path.dirname(path.resolve(defaultsFile)));
  }
  const moves = new Map<string, string>();
  const walk = (w: unknown, r: unknown): void => {
    if (typeof w === 'string' && typeof r === 'string') {
      if (w !== r && !path.isAbsolute(w)) {
        moves.set(w, path.relative(cwd, r));
      }
    } else if (Array.isArray(w) && Array.isArray(r)) {
      w.forEach((v, i) => walk(v, r[i]));
    } else if (isObj(w) && isObj(r)) {
      for (const k of Object.keys(w)) {
        walk(w[k], r[k]);
      }
    }
  };
  walk(written, resolved);
  // Replace whole JSON strings only, so the comments and layout stay.
  let out = text;
  for (const [from, to] of moves) {
    out = out.replaceAll(JSON.stringify(from), JSON.stringify(to));
  }
  return out;
}

/**
 * The build's own folders in workdir are replaced by the next build, and
 * deleted after this one: no place for the output file.
 */
export function checkOutputPlace(file: string | null, workdir: string)
  : void {
  for (const f of BUILD_FILES.map(f => path.join(workdir, f))) {
    if (file !== null && (file === f || file.startsWith(f + path.sep))) {
      throw new InstallError(`${file} is inside ${f}, which the build ` +
        'replaces and then deletes. Pick another place for it.');
    }
  }
}
