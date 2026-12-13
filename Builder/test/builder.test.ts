import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import {
  ConfigError, LIVE_UUID_PLACEHOLDER, MANIFEST_FILE, loadBuildConfig,
  mergeSettings, parseSize, readBuildResult, readSettingsFile,
  renderGrubCfg, resolveBuildPaths, validateBuildConfig,
} from '@vivienneos/builder';
import type { BuildManifest, Obj } from '@vivienneos/builder';
import { Chroot, InstallError } from '@vivienneos/builder/system';

// A complete settings file: a copy of the Agent's shipped defaults (the
// Agent's own tests check those), with paths into this package.
const DEFAULTS = path.join(import.meta.dirname, 'fixtures', 'settings.json');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vivienneos-builder-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function writeJson(name: string, data: unknown): string {
  const f = path.join(tmp, name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(data));
  return f;
}


// ========================================================================= //
//                              SETTINGS FILES                               //
// ========================================================================= //

describe('settings files', () => {
  test('objects merge, lists replace, _ keys are comments', () => {
    const errs: string[] = [];
    const base = readSettingsFile(writeJson('base.json', {
      _about: 'x', a: { b: 1, c: [1, 2], _note: 'y' }, d: 'keep',
    }), errs, []);
    const over = readSettingsFile(writeJson('over.json', {
      a: { c: [3], _x: 1 }, _y: 2,
    }), errs, []);
    mergeSettings(base, over, '', errs);
    assert.deepEqual(errs, []);
    assert.deepEqual(base, { a: { b: 1, c: [3] }, d: 'keep' });
  });

  test('unknown keys are reported with their full name', () => {
    const errs: string[] = [];
    mergeSettings({ a: { b: 1 } }, { a: { z: 1 }, q: 2 }, '', errs);
    assert.deepEqual(errs, ['a.z: unknown setting', 'q: unknown setting']);
  });

  test('unreadable and non-object files are reported', () => {
    const errs: string[] = [];
    readSettingsFile(path.join(tmp, 'missing.json'), errs, []);
    fs.writeFileSync(path.join(tmp, 'bad.json'), '{ nope');
    readSettingsFile(path.join(tmp, 'bad.json'), errs, []);
    readSettingsFile(writeJson('list.json', [1]), errs, []);
    assert.match(errs[0]!, /can't read it/);
    assert.match(errs[1]!, /not valid JSON/);
    assert.match(errs[2]!, /must be a JSON object/);
  });

  test('build paths are relative to their own file', () => {
    const data: Obj = {
      overlay_dir: 'overlay', post_install_script: null,
      desktop: { dconf_defaults: ['a/b'], wallpaper: 'w.png' },
      accounts: [{ picture: 'p.png' }],
    };
    resolveBuildPaths(data, '/x/y');
    assert.deepEqual(data, {
      overlay_dir: '/x/y/overlay', post_install_script: null,
      desktop: { dconf_defaults: ['/x/y/a/b'], wallpaper: '/x/y/w.png' },
      accounts: [{ picture: '/x/y/p.png' }],
    });
  });

  test('sizes', () => {
    assert.equal(parseSize('512M'), 512 * 1024 * 1024);
    assert.equal(parseSize('2G'), 2 * 1024 ** 3);
    assert.equal(parseSize('2T'), null);
  });
});


// ========================================================================= //
//                              BUILD SETTINGS                               //
// ========================================================================= //

describe('build settings', () => {
  test('a complete settings file is valid', () => {
    const errs: string[] = [];
    const c = readSettingsFile(DEFAULTS, errs, [resolveBuildPaths]);
    validateBuildConfig(c, errs);
    assert.deepEqual(errs, []);
  });

  test('loadBuildConfig keeps only the build sections, in file order', () => {
    const c = loadBuildConfig([DEFAULTS]);
    assert.deepEqual(Object.keys(c), ['debian', 'system', 'packages',
      'flatpak', 'accounts', 'boot_menu', 'nvidia_off_service', 'firewall',
      'desktop', 'fast_install', 'overlay_dir', 'post_install_script']);
  });

  test('later files merge over the first; problems are all listed', () => {
    const user = writeJson('user.json', {
      system: { hostname: 'Bad Name' }, boot_menu: { timeout: 999 },
    });
    assert.throws(() => loadBuildConfig([DEFAULTS, user]), (e: unknown) => {
      assert.ok(e instanceof ConfigError);
      assert.equal(e.problems.length, 2);
      assert.match(e.problems[0]!, /^system\.hostname:/);
      assert.match(e.problems[1]!, /^boot_menu\.timeout:/);
      return true;
    });
  });

  test('a boot menu title cannot hold the UUID placeholder', () => {
    const user = writeJson('title.json', { boot_menu: { entries: [
      { id: 'a', title: `x ${LIVE_UUID_PLACEHOLDER}`,
        persistence: 'read-write' },
    ], default: 'a' } });
    assert.throws(() => loadBuildConfig([DEFAULTS, user]),
      /boot_menu\.entries\[0\]\.title/);
  });

  test('the grub.cfg template, filled in, is the old rendering', () => {
    const c = loadBuildConfig([DEFAULTS]);
    const uuid = '0a1b2c3d-1111-4222-8333-444455556666';
    assert.equal(renderGrubCfg(c, LIVE_UUID_PLACEHOLDER)
      .replaceAll(LIVE_UUID_PLACEHOLDER, uuid), renderGrubCfg(c, uuid));
    assert.equal(renderGrubCfg(c, LIVE_UUID_PLACEHOLDER)
      .split(LIVE_UUID_PLACEHOLDER).length, 2);
  });
});


// ========================================================================= //
//                               BUILD RESULT                                //
// ========================================================================= //

describe('readBuildResult', () => {
  const manifest = (dir: string, over: Partial<BuildManifest> = {}) => {
    const files = {
      vmlinuz: 'live/vmlinuz', initrd: 'live/initrd.img',
      squashfs: 'live/filesystem.squashfs',
      packages: 'live/filesystem.packages', shim: 'EFI/BOOT/BOOTX64.EFI',
      grub: 'EFI/BOOT/grubx64.efi',
    };
    for (const f of [...Object.values(files), 'grub.cfg']) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), f);
    }
    const m: BuildManifest = {
      schema: 1, name: 'VivienneOS', version: '1.0.0',
      built_at: '2026-01-01T00:00:00.000Z',
      debian: { suite: 'trixie', iso: 'debian-live-13.2.0-amd64-gnome.iso' },
      kernel: '6.12.0-amd64', config_hash: 'abc',
      boot: { grub_cfg: 'grub.cfg',
        live_uuid_placeholder: LIVE_UUID_PLACEHOLDER },
      files, rootfs: '../rootfs', ...over,
    };
    fs.writeFileSync(path.join(dir, MANIFEST_FILE), JSON.stringify(m));
  };

  test('paths are made absolute; a missing rootfs becomes null', () => {
    const dir = path.join(tmp, 'r1', 'build');
    manifest(dir);
    const r = readBuildResult(dir);
    assert.equal(r.dir, dir);
    assert.equal(r.paths.squashfs, path.join(dir,
      'live/filesystem.squashfs'));
    assert.equal(r.paths.rootfs, null);
  });

  test('a rootfs with mkfs.ext4 is kept', () => {
    const dir = path.join(tmp, 'r2', 'build');
    manifest(dir);
    const mkfs = path.join(tmp, 'r2', 'rootfs', 'usr', 'sbin', 'mkfs.ext4');
    fs.mkdirSync(path.dirname(mkfs), { recursive: true });
    fs.writeFileSync(mkfs, '');
    assert.equal(readBuildResult(dir).paths.rootfs,
      path.join(tmp, 'r2', 'rootfs'));
  });

  test('no manifest, another schema, or missing files: InstallError', () => {
    assert.throws(() => readBuildResult(path.join(tmp, 'nothing')),
      (e: unknown) => e instanceof InstallError &&
        /isn't a finished VivienneOS build/.test(e.message));
    const dir = path.join(tmp, 'r3');
    manifest(dir, { schema: 2 as 1 });
    assert.throws(() => readBuildResult(dir), /format 2/);
    manifest(dir);
    fs.rmSync(path.join(dir, 'live', 'vmlinuz'));
    assert.throws(() => readBuildResult(dir), /incomplete.*\n.*vmlinuz/);
  });
});


// ========================================================================= //
//                                  CHROOT                                   //
// ========================================================================= //

describe('chroot DNS', () => {
  test('the host\'s current resolv.conf is copied in, never through a link',
    () => {
      const root = path.join(tmp, 'chroot');
      const resolv = path.join(root, 'etc', 'resolv.conf');
      const host = path.join(tmp, 'host-resolv.conf');
      const outside = path.join(tmp, 'outside.conf');
      fs.mkdirSync(path.dirname(resolv), { recursive: true });
      // A package made it a symlink: writing through it would change a
      // file outside the system.
      fs.writeFileSync(outside, 'nameserver 127.0.0.53\n');
      fs.symlinkSync(outside, resolv);
      const ch = new Chroot(root);

      fs.writeFileSync(host, 'nameserver 192.0.2.1\n');
      ch.useHostDns(host);
      assert.ok(!fs.lstatSync(resolv).isSymbolicLink());
      assert.equal(fs.readFileSync(resolv, 'utf8'), 'nameserver 192.0.2.1\n');
      assert.equal(fs.readFileSync(outside, 'utf8'),
        'nameserver 127.0.0.53\n');

      // A VPN connects during the build: the next command uses its DNS.
      fs.writeFileSync(host, 'nameserver 198.51.100.1\n');
      ch.useHostDns(host);
      assert.equal(fs.readFileSync(resolv, 'utf8'),
        'nameserver 198.51.100.1\n');
    });
});
