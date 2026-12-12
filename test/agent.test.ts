import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import { ConfigError } from '@vivienneos/builder';
import {
  AGENT_DIR, DEFAULTS_FILE, PROGRAM_DIRS, UsageError, checkOutputPlace,
  loadSettings, parseOptions, printableDefaults,
} from '@vivienneos/agent';

const CLI = path.join(AGENT_DIR, 'src', 'cli.ts');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vivienneos-agent-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));


// ========================================================================= //
//                               COMMAND LINE                                //
// ========================================================================= //

describe('parseOptions', () => {
  const p = (...argv: string[]) => parseOptions(argv, '/here');

  test('defaults: build, nothing set on the output', () => {
    assert.deepEqual(p(), {
      mode: 'build', config: undefined, iso: undefined,
      workdir: '/here/work', fast: false, allowAnyDisk: false, output: {},
    });
  });

  test('modes', () => {
    assert.equal(p('-h').mode, 'help');
    assert.equal(p('--print-config').mode, 'print-config');
    assert.equal(p('--check-config').mode, 'check-config');
  });

  test('paths are made absolute against the current folder', () => {
    const o = p('--config', 'my.json', '--iso', 'd.iso', '--workdir', 'w',
      '--format', 'iso', '--output', 'out/v.iso');
    assert.equal(o.config, '/here/my.json');
    assert.equal(o.iso, '/here/d.iso');
    assert.equal(o.workdir, '/here/w');
    assert.deepEqual(o.output, { format: 'iso', path: '/here/out/v.iso' });
  });

  test('a device means usb; old-style positional device too', () => {
    assert.deepEqual(p('--device', '/dev/sdb').output,
      { format: 'usb', device: '/dev/sdb' });
    assert.deepEqual(p('/dev/sdb').output,
      { format: 'usb', device: '/dev/sdb' });
    assert.deepEqual(p('--format', 'usb', '--device', '/dev/sdb').output,
      { format: 'usb', device: '/dev/sdb' });
  });

  test('old --image FILE is --format img --output FILE', () => {
    assert.deepEqual(p('--image', 'v.img').output,
      { format: 'img', path: '/here/v.img' });
  });

  test('mistakes', () => {
    for (const argv of [
      ['--format', 'rar'],
      ['--format', 'tar', '--device', '/dev/sdb'],
      ['--format', 'usb', '--output', 'x'],
      ['/dev/sdb', '--output', 'x'],
      ['/dev/sdb', '--device', '/dev/sdc'],
      ['/dev/sdb', '/dev/sdc'],
      ['--image', 'a.img', '--format', 'iso'],
      ['--image', 'a.img', '--output', 'b.img'],
      ['--nope'],
    ]) {
      assert.throws(() => p(...argv), UsageError, argv.join(' '));
    }
  });
});


// ========================================================================= //
//                                 SETTINGS                                  //
// ========================================================================= //

describe('the disks a stick may never be', () => {
  test('every package of this program, in its real folder', () => {
    const names = PROGRAM_DIRS.map(d => {
      assert.equal(fs.realpathSync(d), d, `${d} is a link`);
      return (JSON.parse(fs.readFileSync(path.join(d, 'package.json'),
        'utf8')) as { name: string }).name;
    });
    assert.deepEqual(names.sort(), ['@vivienneos/agent',
      '@vivienneos/builder', '@vivienneos/installer']);
  });
});

describe('loadSettings', () => {
  const none = { config: undefined, fast: false, output: {} };

  test('defaults: tar to ./vivienneos.tar; partitions kept', () => {
    const s = loadSettings(none, '/here');
    assert.deepEqual(s.install.output,
      { format: 'tar', path: '/here/vivienneos.tar', device: null });
    assert.equal(s.install.partitions.live_size, '16G');
    assert.ok(!('output' in s.build) && !('partitions' in s.build));
  });

  test('a user file changes the output; its path is relative to it', () => {
    const dir = path.join(tmp, 'cfg');
    fs.mkdirSync(dir);
    const file = path.join(dir, 'my.json');
    fs.writeFileSync(file, JSON.stringify({ _c: 'comment',
      output: { format: 'zip', path: 'out/v.zip' } }));
    const s = loadSettings({ ...none, config: file }, '/here');
    assert.deepEqual(s.install.output,
      { format: 'zip', path: path.join(dir, 'out/v.zip'), device: null });
  });

  test('the command line wins over the file', () => {
    const s = loadSettings({ ...none,
      output: { format: 'usb', device: '/dev/sdb' } }, '/here');
    assert.deepEqual(s.install.output,
      { format: 'usb', path: null, device: '/dev/sdb' });
  });

  test('usb without a device, and unknown settings: all listed', () => {
    const file = path.join(tmp, 'bad.json');
    fs.writeFileSync(file, JSON.stringify({ output: { fromat: 'iso' },
      system: { hostname: 'NO' } }));
    assert.throws(() => loadSettings({ config: file, fast: false,
      output: { format: 'usb' } }, '/here'), (e: unknown) => {
      assert.ok(e instanceof ConfigError);
      const all = e.problems.join('\n');
      assert.match(all, /output\.fromat: unknown setting/);
      assert.match(all, /system\.hostname:/);
      assert.match(all, /output\.device: format "usb" needs the stick/);
      return true;
    });
  });

  test('the output may not go inside the build\'s own folders', () => {
    assert.throws(() => checkOutputPlace('/w/build/v.tar', '/w'),
      /inside \/w\/build/);
    assert.throws(() => checkOutputPlace('/w/rootfs', '/w'), /inside/);
    checkOutputPlace('/w/vivienneos.tar', '/w');
    checkOutputPlace('/w/builder.tar', '/w');
    checkOutputPlace(null, '/w');
  });

  test('--fast turns on fast_install', () => {
    assert.equal(loadSettings({ ...none, fast: true }).build.fast_install,
      true);
  });
});


// ========================================================================= //
//                              THE COMMAND                                  //
// ========================================================================= //

describe('cli.ts without root', () => {
  const run = (...args: string[]) => spawnSync(process.execPath,
    [CLI, ...args], { encoding: 'utf8', cwd: tmp });

  test('--help lists the formats', () => {
    const r = run('--help');
    assert.equal(r.status, 0);
    for (const f of ['tar', 'iso', 'usb', 'img', 'zip']) {
      assert.match(r.stdout, new RegExp(`^  ${f} `, 'm'));
    }
  });

  test('--print-config prints the defaults, with the output section', () => {
    const r = run('--print-config');
    assert.equal(r.status, 0);
    const d = JSON.parse(r.stdout) as { output: unknown };
    assert.deepEqual(d.output, { format: 'tar', path: null, device: null });
  });

  test('--print-config > my.json, then --config my.json: same settings', () => {
    // From a folder that has nothing to do with the defaults' own.
    const printed = run('--print-config');
    assert.equal(printed.status, 0);
    const file = path.join(tmp, 'printed.json');
    fs.writeFileSync(file, printed.stdout);
    const r = run('--config', file, '--check-config');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, run('--check-config').stdout);
    const none = { config: undefined, fast: false, output: {} };
    assert.deepEqual(loadSettings({ ...none, config: file }, tmp),
      loadSettings(none, tmp));
  });

  test('printed from the defaults\' own folder, it is the file as is', () => {
    assert.equal(printableDefaults(path.dirname(DEFAULTS_FILE)),
      fs.readFileSync(DEFAULTS_FILE, 'utf8'));
    // Elsewhere only the paths change: same keys, comments and layout.
    const lines = (t: string) => t.split('\n');
    const a = lines(fs.readFileSync(DEFAULTS_FILE, 'utf8'));
    const b = lines(printableDefaults(tmp));
    assert.equal(a.length, b.length);
    const changed = a.filter((l, i) => l !== b[i]);
    assert.ok(changed.length > 0);
    assert.ok(changed.every(l => l.includes('assets/')), changed.join('\n'));
  });

  test('--check-config prints the summary and the boot menu', () => {
    const r = run('--check-config', '--format', 'iso');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^Settings OK\./);
    assert.match(r.stdout, new RegExp(`^Output +iso: ${tmp}/vivienneos\\.iso$`,
      'm'));
    assert.match(r.stdout, /search --no-floppy --fs-uuid --set=root <LIVE-UUID>/);
  });

  test('partitions are shown only for usb and img', () => {
    assert.doesNotMatch(run('--check-config').stdout, /^Partitions/m);
    const img = run('--check-config', '--format', 'img').stdout;
    assert.match(img, /^Partitions +EFI 512M, LIVE 16G, persistence rest of the stick, image 28G$/m);
    const usb = run('--check-config', '--device', '/dev/sdz').stdout;
    assert.match(usb, /^Output +usb: erase and write \/dev\/sdz/m);
    assert.match(usb, /^Partitions +EFI 512M, LIVE 16G, persistence rest of the stick$/m);
  });

  test('bad options exit 2, bad settings exit 1', () => {
    assert.equal(run('--format', 'rar').status, 2);
    assert.equal(run('--check-config', '--format', 'usb').status, 1);
  });
});
