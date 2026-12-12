/**
 * @vivienneos/builder: makes the modified OS, and nothing about where it
 * ends up. build() returns a BuildResult; the installer writes it out.
 */

// ** Building ** //
export { build, removeBuildFiles } from './build.ts';
export type { BuildOptions } from './build.ts';
export { WORKDIR_NEEDS, checkPc } from './steps/1-check-pc.ts';
export type { CheckPcOptions } from './steps/1-check-pc.ts';

// ** The build result: the contract with the installer ** //
export {
  BUILD_FILES, LIVE_UUID_PLACEHOLDER, MANIFEST_FILE, RESULT_DIR,
  readBuildResult,
} from './build-result.ts';
export type { BuildManifest, BuildResult } from './build-result.ts';

// ** Settings: the build's sections ** //
export {
  ASSETS_DIR, BUILDER_DIR, BUILD_SECTIONS, loadBuildConfig, pickBuildConfig,
  resolveBuildPaths, validateBuildConfig,
} from './config.ts';
export type {
  Account, BootEntry, BuildConfig, FirewallRule, Persistence,
} from './config.ts';
export { kernelOptions, renderGrubCfg } from './lib/grub-menu.ts';

// ** Settings files in general: reading, merging, checking ** //
export {
  ConfigError, GiB, MiB, Validator, absAgainst, isObj, mergeSettings,
  parseSize, readSettingsFile, stripComments, unreadable,
} from './settings.ts';
export type { Obj, PathResolver } from './settings.ts';
