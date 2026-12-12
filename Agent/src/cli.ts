import {
  ConfigError, build, checkPc, removeBuildFiles, renderGrubCfg,
} from '@vivienneos/builder';
import {
  InstallError, cleanupAll, cleanupOnSignals, info, step,
} from '@vivienneos/builder/system';
import { FORMATS, createTarget } from '@vivienneos/installer';

import { UsageError, parseOptions } from './options.ts';
import type { AgentOptions } from './options.ts';
import {
  PROGRAM_DIRS, checkOutputPlace, loadSettings, printableDefaults,
} from './settings.ts';
import type { Settings } from './settings.ts';


// ========================================================================= //
//                                   USAGE                                   //
// ========================================================================= //

const USAGE = `VivienneOS installer: builds the system and writes it out

From the folder that holds Agent, Builder and Installer:

Build vivienneos.tar:  sudo "$(command -v node)" Agent/src/cli.ts
Write a stick:         sudo "$(command -v node)" Agent/src/cli.ts \\
                         --format usb --device /dev/sdX
Start a config file:   node Agent/src/cli.ts --print-config > my.json
Check a config file:   node Agent/src/cli.ts --config my.json --check-config

Output formats (--format, or "output" in the settings):
  tar   the whole system in one uncompressed .tar file (the default)
  iso   a bootable ISO file (UEFI)
  usb   erase a USB stick or SD card and write the system to it
  img   a disk image file, laid out like a stick
  zip   the whole system as a zipped folder

Options:
  --config FILE       settings to change from vivienneos.json
  --format FORMAT     ${FORMATS.join(', ')} (default: the settings' output.format)
  --output FILE       the file to make, for tar, iso, img and zip
                      (default ./vivienneos.<format>)
  --device DEV        the stick to erase, for usb; it is never guessed
  --iso FILE          use a Debian Live GNOME ISO you already have
  --workdir DIR       where to build (needs about 25 GB; default ./work)
  --allow-any-disk    allow a target disk that isn't USB or SD
  --fast              fast install: skip Flatpak and its apps, and remove
                      LibreOffice and Firefox languages other than English
  --print-config      print the default settings and stop
  --check-config      check the settings, print the boot menu and stop
  -h, --help          show this help

Still accepted from earlier versions: a device on its own (/dev/sdX) means
--format usb --device /dev/sdX, and --image FILE means --format img
--output FILE.
`;


// ========================================================================= //
//                                   MAIN                                    //
// ========================================================================= //

async function main(): Promise<number> {
  let opt: AgentOptions;
  try {
    opt = parseOptions(process.argv.slice(2));
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`${e.message}\n\n${USAGE}`);
      return 2;
    }
    throw e;
  }

  if (opt.mode === 'help') {
    process.stdout.write(USAGE);
    return 0;
  }
  if (opt.mode === 'print-config') {
    process.stdout.write(printableDefaults());
    return 0;
  }

  let settings: Settings;
  try {
    settings = loadSettings(opt);
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      return 1;
    }
    throw e;
  }

  if (opt.mode === 'check-config') {
    printSummary(settings);
    return 0;
  }

  // ** Building ** //
  cleanupOnSignals();
  try {
    await run(settings, opt);
    return 0;
  } catch (e) {
    // Expected problems read as plain messages; anything else also says
    // it's unexpected, still without a stack trace.
    const msg = e instanceof Error ? e.message : String(e);
    console.error(e instanceof InstallError ? `\n${msg}`
      : `\nUnexpected error: ${msg}`);
    return 1;
  } finally {
    await cleanupAll();
  }
}


// ========================================================================= //
//                                   BUILD                                   //
// ========================================================================= //

/**
 * The six steps, in order: this PC, the target (a stick is confirmed
 * before the long build), the builder's three, then writing it out.
 */
async function run(s: Settings, o: AgentOptions): Promise<void> {
  const started = Date.now();
  const n = 6;
  const { output, partitions } = s.install;
  checkOutputPlace(output.path, o.workdir);
  const target = createTarget(output.format, {
    device: output.device,
    path: output.path,
    partitions,
    allowAnyDisk: o.allowAnyDisk,
    workdir: o.workdir,
    protect: [o.workdir, ...PROGRAM_DIRS, ...(o.iso ? [o.iso] : [])],
  });

  step(1, n, 'Checking this PC');
  await checkPc({ workdir: o.workdir, tools: [...target.tools],
    rerun: 'sudo "$(command -v node)" Agent/src/cli.ts ...' });

  step(2, n, `Checking ${target.label}`);
  await target.validate();

  // Steps 3 to 5. The partitions go in the system's record of its
  // settings, as they always have.
  const result = await build(s.build, { workdir: o.workdir, iso: o.iso,
    record: { partitions }, steps: { first: 3, total: n } });

  step(6, n, `Writing ${target.label}`);
  const ready = await target.write(result);
  await removeBuildFiles(o.workdir);

  const min = Math.round((Date.now() - started) / 60000);
  console.log(`\nDone in ${min} minutes.`);
  info(ready);
  info(`${o.workdir} now only holds Debian's ISO. Keep it to skip the ` +
    'download next time, or delete it.');
}

// ========================================================================= //
//                                  SUMMARY                                  //
// ========================================================================= //

function printSummary(s: Settings): void {
  const c = s.build;
  const { output: o, partitions: p } = s.install;
  const line = (k: string, v: string) => console.log(`${k.padEnd(14)} ${v}`);
  console.log('Settings OK.\n');
  line('Computer name', c.system.hostname ?? '(Debian\'s default)');
  line('Time zone', `${c.system.timezone}, hardware clock ` +
    c.system.hardware_clock);
  for (const a of c.accounts) {
    const extra = [a.sudo ? 'sudo' : 'no sudo',
      a.password_hash ? 'password hash' : 'password set',
      ...(a.force_password_change ? ['new password at first login'] : [])];
    line(`Account`, `${a.name} ("${a.full_name}"): ${extra.join(', ')}`);
  }
  line('Packages', `+${c.packages.install.length} ` +
    `-${c.packages.remove.length}`);
  if (c.fast_install) {
    line('Fast install', 'on: no Flatpak, only English language packs');
  }
  line('Flatpak apps', c.fast_install ? 'skipped (fast install)'
    : c.flatpak.apps.join(', ') || 'none');
  line('Firewall', c.firewall.enabled
    ? `${c.firewall.incoming} in, ${c.firewall.outgoing} out, ` +
      `${c.firewall.allow_in.length} rule(s)` : 'off');
  if (c.overlay_dir !== null) {
    line('Overlay', c.overlay_dir);
  }
  if (c.post_install_script !== null) {
    line('Your script', c.post_install_script);
  }
  line('Output', o.format === 'usb'
    ? `usb: erase and write ${o.device} (checked and confirmed first)`
    : `${o.format}: ${o.path}`);
  // Partitions only matter for a stick or an image.
  if (o.format === 'usb' || o.format === 'img') {
    line('Partitions', `EFI ${p.efi_size}, LIVE ` +
      `${p.live_size}, persistence ` +
      `${p.persistence_size ?? 'rest of the stick'}` +
      (o.format === 'img' ? `, image ${p.image_size}` : ''));
  }
  console.log('\nBoot menu (grub.cfg):\n');
  process.stdout.write(renderGrubCfg(c, '<LIVE-UUID>'));
}

process.exitCode = await main();
