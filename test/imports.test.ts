import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';

/**
 * This repository's boundaries. The VivienneOS packages import each other
 * only by name (through package.json "exports"), never by relative path,
 * and only one way: agent -> installer -> builder, agent -> builder.
 */

const ROOT = path.resolve(import.meta.dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'),
  'utf8')) as { name: string, exports: Record<string, string>,
    dependencies?: Record<string, string> };

/** The other VivienneOS packages this one may use. */
const MAY_USE: string[] = ['@vivienneos/builder'];

/**
 * What the installer must never use from the builder: the build itself.
 * It writes a finished build out and never changes the system.
 */
const BUILD_ONLY = ['build', 'checkPc', 'removeBuildFiles',
  'loadBuildConfig', 'validateBuildConfig', 'pickBuildConfig'];

interface Import { file: string, spec: string, names: string[], type: boolean }

/** Every import and re-export in src/ and test/. */
function imports(): Import[] {
  const out: Import[] = [];
  for (const top of ['src', 'test']) {
    for (const e of fs.readdirSync(path.join(ROOT, top),
      { recursive: true })) {
      const file = path.join(ROOT, top, String(e));
      if (!file.endsWith('.ts')) {
        continue;
      }
      const src = fs.readFileSync(file, 'utf8');
      const re = /^(?:import|export)\s+(type\s+)?(?:\{([^}]*)\}|\*[^'"]*|[\w$]+)?\s*(?:from\s+)?['"]([^'"]+)['"]/gm;
      for (const m of src.matchAll(re)) {
        out.push({
          file: path.relative(ROOT, file), spec: m[3]!, type: !!m[1],
          names: (m[2] ?? '').split(',')
            .map(s => s.trim().split(/\s+as\s+/)[0]!).filter(Boolean),
        });
      }
    }
  }
  return out;
}

/** "@vivienneos/builder/system" -> "@vivienneos/builder"; "execa" -> "execa". */
function packageOf(spec: string): string {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
}

describe('package boundaries', () => {
  const all = imports();

  test('found the imports', () => {
    assert.ok(all.length > 20, `only ${all.length}`);
  });

  test('only node:, its declared dependencies and the packages it may use', () => {
    const deps = Object.keys(PKG.dependencies ?? {});
    for (const i of all) {
      if (i.spec.startsWith('node:') || i.spec.startsWith('.')) {
        continue;
      }
      const name = packageOf(i.spec);
      if (name === PKG.name) {
        continue;
      }
      if (name.startsWith('@vivienneos/')) {
        assert.ok(MAY_USE.includes(name),
          `${i.file}: ${PKG.name} must not import ${i.spec}`);
      }
      assert.ok(deps.includes(name),
        `${i.file}: ${name} isn't in package.json "dependencies"`);
    }
  });

  test('relative imports stay inside this repository', () => {
    for (const i of all.filter(i => i.spec.startsWith('.'))) {
      const to = path.resolve(ROOT, path.dirname(i.file), i.spec);
      assert.ok(to.startsWith(ROOT + path.sep),
        `${i.file}: ${i.spec} reaches outside ${PKG.name}`);
    }
  });

  test('the installer never uses the build steps', () => {
    for (const i of all) {
      if (i.spec.startsWith('@vivienneos/builder') && !i.type) {
        const bad = i.names.filter(n => BUILD_ONLY.includes(n));
        assert.deepEqual(bad, [], `${i.file} imports ${bad.join(', ')}`);
      }
    }
  });

  test('every entry point in package.json "exports" exists', () => {
    for (const target of Object.values(PKG.exports)) {
      assert.ok(fs.existsSync(path.join(ROOT, target)), target);
    }
  });
});
