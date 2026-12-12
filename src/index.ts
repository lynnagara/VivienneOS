/**
 * @vivienneos/agent: the VivienneOS command. Reads vivienneos.json (and
 * the user's changes), checks the PC, builds with @vivienneos/builder and
 * writes the result out with @vivienneos/installer. The command itself
 * is src/cli.ts; this is what tests and other programs can use.
 */
export { UsageError, parseOptions } from './options.ts';
export type { AgentOptions, Mode } from './options.ts';
export {
  AGENT_DIR, DEFAULTS_FILE, PROGRAM_DIRS, checkOutputPlace, loadSettings,
  printableDefaults,
} from './settings.ts';
export type { Settings } from './settings.ts';
