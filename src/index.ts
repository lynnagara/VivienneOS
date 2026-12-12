/**
 * @vivienneos/installer: takes a finished build (a BuildResult from
 * @vivienneos/builder) and writes it out in one of the output formats.
 * It never changes what's inside the system.
 */
export {
  EXTENSIONS, FORMATS, INSTALLER_DIR, defaultOutputPath, resolveInstallPaths,
  validateInstallSettings,
} from './config.ts';
export type {
  InstallSettings, OutputFormat, OutputSettings, Partitions,
} from './config.ts';
export { createTarget } from './targets/index.ts';
export type { Target, TargetOptions } from './targets/target.ts';
