import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import {
  LIVE_UUID_PLACEHOLDER, MANIFEST_FILE, readBuildResult,
} from '@vivienneos/builder';
import type { BuildManifest, BuildResult, Obj } from '@vivienneos/builder';
import { InstallError, findTool } from '@vivienneos/builder/system';
import {
  FORMATS, createTarget, defaultOutputPath, validateInstallSettings,
} from '@vivienneos/installer';
import type { Partitions } from '@vivienneos/installer';

import { grubCfgFor, makeViaPart } from '../src/lib/files.ts';
import { writeZip } from '../src/lib/zip.ts';
import { graftEscape, isoDate } from '../src/targets/iso.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vivienneos-installer-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const PARTITIONS: Partitions = {
  efi_size: '512M', live_size: '16G', persistence_size: null,
  image_size: '28G',
};

/**
 * A small, fake build result: the real layout and manifest, with tiny
 * files (and a 1 MB "system image" of random bytes).
 */
function fakeBuild(name: string): BuildResult {
  const dir = path.join(tmp, name, 'build');
  const files: BuildManifest['files'] = {
    vmlinuz: 'live/vmlinuz', initrd: 'live/initrd.img',
    squashfs: 'live/filesystem.squashfs',
    packages: 'live/filesystem.packages', shim: 'EFI/BOOT/BOOTX64.EFI',
    grub: 'EFI/BOOT/grubx64.efi',
  };
  for (const f of Object.values(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), f.endsWith('squashfs')
      ? Buffer.from(Array.from({ length: 1 << 20 }, (_, i) => (i * 7) & 255))
      : `fake ${f}\n`);
  }
  fs.writeFileSync(path.join(dir, 'grub.cfg'),
    `search --no-floppy --fs-uuid --set=root ${LIVE_UUID_PLACEHOLDER}\n`);
  const m: BuildManifest = {
    schema: 1, name: 'VivienneOS', version: '1.0.0',
    built_at: '2026-01-01T00:00:00.000Z',
    debian: { suite: 'trixie', iso: 'debian-live-13.2.0-amd64-gnome.iso' },
    kernel: '6.12.0-amd64', config_hash: 'abc',
    boot: { grub_cfg: 'grub.cfg', live_uuid_placeholder: LIVE_UUID_PLACEHOLDER },
    files, rootfs: '../rootfs',
  };
  fs.writeFileSync(path.join(dir, MANIFEST_FILE), JSON.stringify(m));
  return readBuildResult(dir);
}

/** Every file under dir, relative, with its content. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of fs.readdirSync(dir, { recursive: true })) {
    const p = path.join(dir, String(e));
    if (fs.statSync(p).isFile()) {
      out[String(e)] = fs.readFileSync(p).toString('base64');
    }
  }
  return out;
}

async function rejects(p: Promise<unknown>, re: RegExp): Promise<void> {
  await assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof InstallError, `not an InstallError: ${String(e)}`);
    assert.match(e.message, re);
    return true;
  });
}


// ========================================================================= //
//                                 SETTINGS                                  //
// ========================================================================= //

describe('install settings', () => {
  const check = (output: Obj, partitions: Obj = { ...PARTITIONS }) => {
    const errs: string[] = [];
    validateInstallSettings({ partitions, output }, errs);
    return errs;
  };

  test('every format is known, tar first', () => {
    assert.deepEqual([...FORMATS], ['tar', 'iso', 'usb', 'img', 'zip']);
    assert.deepEqual(check({ format: 'tar', path: null, device: null }), []);
  });

  test('bad format, relative path, non-/dev device', () => {
    const errs = check({ format: 'rar', path: 'x.tar', device: 'sdb' });
    assert.equal(errs.length, 3);
    assert.match(errs[0]!, /^output\.format:/);
    assert.match(errs[1]!, /^output\.path:/);
    assert.match(errs[2]!, /^output\.device:/);
  });

  test('usb needs a device: never guessed', () => {
    assert.match(check({ format: 'usb', path: null, device: null })[0]!,
      /needs the stick to erase.*never guessed/);
    assert.deepEqual(check({ format: 'usb', path: null,
      device: '/dev/disk/by-id/usb-x' }), []);
  });

  test('partitions that do not fit the image', () => {
    assert.match(check({ format: 'img', path: null, device: null },
      { ...PARTITIONS, image_size: '16G' })[0]!, /too small/);
  });

  test('default output paths', () => {
    assert.equal(defaultOutputPath('tar', '/x'), '/x/vivienneos.tar');
    assert.equal(defaultOutputPath('zip', '/x'), '/x/vivienneos.zip');
    assert.equal(defaultOutputPath('usb', '/x'), null);
  });
});


// ========================================================================= //
//                                    TAR                                    //
// ========================================================================= //

describe('tar target', () => {
  test('packs the whole build into vivienneos/, uncompressed', async () => {
    const result = fakeBuild('tar');
    const file = path.join(tmp, 'tar', 'out.tar');
    const t = createTarget('tar', { path: file, workdir: tmp });
    assert.equal(t.needsRoot, false);
    await t.validate();
    assert.match(await t.write(result), /is ready/);

    const list = execFileSync('tar', ['-tf', file], { encoding: 'utf8' })
      .trim().split('\n');
    assert.ok(list.every(n => n.startsWith('vivienneos')), list.join(' '));
    assert.ok(list.includes('vivienneos/manifest.json'));
    assert.ok(list.includes('vivienneos/live/filesystem.squashfs'));
    // ustar magic at 257: a plain tar, not gzip or another compression.
    assert.equal(fs.readFileSync(file).subarray(257, 262).toString(),
      'ustar');
    assert.ok(!fs.existsSync(file + '.part'));

    const out = path.join(tmp, 'tar', 'x');
    fs.mkdirSync(out);
    execFileSync('tar', ['-xf', file, '-C', out]);
    assert.deepEqual(tree(path.join(out, 'vivienneos')), tree(result.dir));
    // The unpacked folder is itself a build result.
    assert.equal(readBuildResult(path.join(out, 'vivienneos')).manifest
      .kernel, '6.12.0-amd64');
  });

  test('never overwrites, and needs an existing folder', async () => {
    const existing = path.join(tmp, 'exists.tar');
    fs.writeFileSync(existing, 'mine');
    await rejects(createTarget('tar', { path: existing, workdir: tmp })
      .validate(), /already exists/);
    await rejects(createTarget('tar', { path: path.join(tmp, 'no', 'x.tar'),
      workdir: tmp }).validate(), /isn't a folder/);
    assert.equal(fs.readFileSync(existing, 'utf8'), 'mine');
  });
});


// ========================================================================= //
//                                    ZIP                                    //
// ========================================================================= //

const UNZIP = findTool('unzip');

describe('zip target', () => {
  test('zips the build into vivienneos/, stored', async () => {
    const result = fakeBuild('zip');
    const file = path.join(tmp, 'zip', 'out.zip');
    const t = createTarget('zip', { path: file, workdir: tmp });
    await t.validate();
    await t.write(result);
    assert.equal(fs.readFileSync(file).readUInt32LE(0), 0x04034b50);
    if (UNZIP) {
      const r = spawnSync(UNZIP, ['-tq', file], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const out = path.join(tmp, 'zip', 'x');
      execFileSync(UNZIP, ['-q', file, '-d', out]);
      assert.deepEqual(tree(path.join(out, 'vivienneos')), tree(result.dir));
    }
  });

  test('ZIP64 records read back too', { skip: !UNZIP && 'no unzip' },
    async () => {
      const result = fakeBuild('zip64');
      const file = path.join(tmp, 'zip64', 'out.zip');
      await writeZip(file, result.dir, 'vivienneos', { forceZip64: true });
      const r = spawnSync(UNZIP!, ['-tq', file], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const out = path.join(tmp, 'zip64', 'x');
      execFileSync(UNZIP!, ['-q', file, '-d', out]);
      assert.deepEqual(tree(path.join(out, 'vivienneos')), tree(result.dir));
    });
});


// ========================================================================= //
//                              ISO, USB, IMG                                //
// ========================================================================= //

describe('iso target', () => {
  test('validate: an existing file, or missing tools', async () => {
    const existing = path.join(tmp, 'exists.iso');
    fs.writeFileSync(existing, '');
    const t = createTarget('iso', { path: existing, workdir: tmp });
    const toolsMissing = t.tools.some(x => findTool(x.name) === null);
    await rejects(t.validate(), toolsMissing ? /Missing tools/
      : /already exists/);
    if (!toolsMissing) {
      await createTarget('iso', { path: path.join(tmp, 'new.iso'),
        workdir: tmp }).validate();
    }
  });

  test('the volume date is GRUB\'s UUID for the ISO', () => {
    const d = isoDate(new Date(Date.UTC(2026, 11, 1, 9, 5, 7)));
    assert.deepEqual(d, { digits: '2026120109050700',
      uuid: '2026-12-01-09-05-07-00' });
  });

  test('graft points escape = and \\', () => {
    assert.equal(graftEscape('/a=b\\c'), '/a\\=b\\\\c');
  });
});

describe('usb target', () => {
  test('needs a device, never guesses one', async () => {
    for (const device of [undefined, null, '']) {
      await rejects(createTarget('usb', { device, partitions: PARTITIONS,
        workdir: tmp }).validate(), /never guessed/);
    }
  });

  test('refuses what is not a disk', async () => {
    const t = createTarget('usb', { device: path.join(tmp, 'no-such-dev'),
      partitions: PARTITIONS, workdir: tmp });
    if (t.tools.some(x => findTool(x.name) === null)) {
      await rejects(t.validate(), /Missing tools/);
      return;
    }
    await rejects(t.validate(), /no such device/);
    const file = path.join(tmp, 'a-file');
    fs.writeFileSync(file, '');
    await rejects(createTarget('usb', { device: file,
      partitions: PARTITIONS, workdir: tmp }).validate(),
    /isn't a disk device/);
  });

  test('write() refuses without a confirmed stick', async () => {
    const t = createTarget('usb', { device: '/dev/sdz',
      partitions: PARTITIONS, workdir: tmp });
    assert.equal(t.needsRoot, true);
    await rejects(t.write(fakeBuild('usb')), /never checked and confirmed/);
  });
});

describe('img target', () => {
  test('validate: never overwrites, folder must exist', async () => {
    const t = (file: string) => createTarget('img', { path: file,
      partitions: PARTITIONS, workdir: tmp });
    if (t('x').tools.some(x => findTool(x.name) === null)) {
      await rejects(t(path.join(tmp, 'n.img')).validate(), /Missing tools/);
      return;
    }
    const existing = path.join(tmp, 'exists.img');
    fs.writeFileSync(existing, '');
    await rejects(t(existing).validate(), /already exists/);
    await rejects(t(path.join(tmp, 'no', 'x.img')).validate(),
      /isn't a folder/);
    await t(path.join(tmp, 'new.img')).validate();
  });
});


// ========================================================================= //
//                                  HELPERS                                  //
// ========================================================================= //

describe('helpers', () => {
  test('grub.cfg gets the UUID where the placeholder was', () => {
    const r = fakeBuild('grub');
    assert.equal(grubCfgFor(r, 'ABCD'),
      'search --no-floppy --fs-uuid --set=root ABCD\n');
  });

  test('makeViaPart: the real name only when finished', async () => {
    const file = path.join(tmp, 'part-test');
    await assert.rejects(makeViaPart(file, async part => {
      fs.writeFileSync(part, 'half');
      throw new Error('stopped');
    }), /stopped/);
    assert.ok(!fs.existsSync(file) && !fs.existsSync(file + '.part'));
    await makeViaPart(file, async part => fs.writeFileSync(part, 'done'));
    assert.equal(fs.readFileSync(file, 'utf8'), 'done');
    // Appeared meanwhile: kept, never replaced.
    await rejects(makeViaPart(file, async part =>
      fs.writeFileSync(part, 'new')), /Couldn't name/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'done');
  });
});
