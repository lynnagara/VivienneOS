import path from 'node:path';
import { parseArgs } from 'node:util';

import { build } from './build.ts';
import { loadBuildConfig } from './config.ts';
import type { BuildConfig } from './config.ts';
import { renderGrubCfg } from './lib/grub-menu.ts';
import {
  InstallError, cleanupAll, cleanupOnSignals, info, step,
} from './lib/run.ts';
import { ConfigError } from './settings.ts';
import { checkPc } from './steps/1-check-pc.ts';


// ========================================================================= //
//                                   USAGE                                   //
// ========================================================================= //

const USAGE = `VivienneOS builder: builds the system, and leaves it in WORKDIR/build
(described by manifest.json) for the installer to write out. Most people
want the agent instead: Agent/src/cli.ts.

From the folder that holds Agent, Builder and Installer:

Build:         sudo "$(command -v node)" Builder/src/cli.ts \\
                 --config Agent/vivienneos.json [--config my.json]
Check:         node Builder/src/cli.ts --config ... --check-config

Options:
  --config FILE     settings; the first file complete (such as
                    Agent/vivienneos.json), later ones merged over
                    it. Only the build's sections are used.
  --iso FILE        use a Debian Live GNOME ISO you already have
  --workdir DIR     where to build (needs about 25 GB; default ./work)
  --fast            fast install: skip Flatpak and its apps, and remove
                    LibreOffice and Firefox languages other than English
  --check-config    check the settings, print the boot menu and stop
  -h, --help        show this help
`;


// ========================================================================= //
//                                   MAIN                                    //
// ========================================================================= //

async function main(): Promise<number> {
  let opt;
  try {
    opt = parseArgs({
      options: {
        'config': { type: 'string', multiple: true, default: [] },
        'iso': { type: 'string' },
        'workdir': { type: 'string', default: 'work' },
        'fast': { type: 'boolean', default: false },
        'check-config': { type: 'boolean', default: false },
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
  if (opt.config.length === 0) {
    console.error(`Give the settings with --config.\n\n${USAGE}`);
    return 2;
  }

  let config: BuildConfig;
  try {
    config = loadBuildConfig(opt.config);
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      return 1;
    }
    throw e;
  }
  if (opt.fast) {
    config.fast_install = true;
  }
  if (opt['check-config']) {
    console.log('Build settings OK.\n\nBoot menu (grub.cfg):\n');
    process.stdout.write(renderGrubCfg(config, '<LIVE-UUID>'));
    return 0;
  }

  const workdir = path.resolve(opt.workdir);
  cleanupOnSignals();
  try {
    const started = Date.now();
    step(1, 4, 'Checking this PC');
    await checkPc({ workdir, rerun: 'sudo "$(command -v node)" ' +
      'Builder/src/cli.ts ...' });
    const result = await build(config, { workdir, iso: opt.iso,
      steps: { first: 2, total: 4 } });
    const min = Math.round((Date.now() - started) / 60000);
    console.log(`\nDone in ${min} minutes.`);
    info(`The build is in ${result.dir} (see manifest.json). Write it ` +
      'out with Installer/src/cli.ts.');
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

process.exitCode = await main();
