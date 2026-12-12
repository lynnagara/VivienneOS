import fs from 'node:fs';
import path from 'node:path';

import { BUILD_FILES } from '../build-result.ts';
import { GiB } from '../settings.ts';
import { InstallError, tryRead } from '../lib/run.ts';
import { BUILD_TOOLS, missingTools } from '../lib/tools.ts';
import type { Tool } from '../lib/tools.ts';


// ========================================================================= //
//                                  CHECKS                                   //
// ========================================================================= //

export const WORKDIR_NEEDS = 25 * GiB;

export interface CheckPcOptions {
  /** The build folder: it needs WORKDIR_NEEDS free. */
  workdir: string;
  /** Tools needed besides the build's own, e.g. the output format's. */
  tools?: Tool[];
  /** The command to run instead, as root, for the message. */
  rerun: string;
}

/**
 * Everything about the host that could stop the build, checked before
 * any slow work. Nothing is ever installed on the host.
 */
export async function checkPc(o: CheckPcOptions): Promise<void> {
  const { workdir } = o;
  const problems: string[] = [];

  if (process.getuid?.() !== 0) {
    problems.push(`Run it as root: ${o.rerun}`);
  }
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    problems.push(`Needs a 64-bit x86 (amd64) Linux PC; this is ` +
      `${process.platform} on ${process.arch}. The new system's programs ` +
      `run during the build, and they're amd64 programs.`);
  }

  const missing = missingTools([...BUILD_TOOLS, ...(o.tools ?? [])]);
  if (missing !== null) {
    problems.push(missing);
  }

  if (await inContainer()) {
    problems.push('This looks like a container. The installer needs the ' +
      'USB disk and loop devices; see "Containers" in the README.');
  }

  fs.mkdirSync(workdir, { recursive: true });
  const st = fs.statfsSync(workdir);
  const free = st.bavail * st.bsize;
  const held = await spaceHeld(workdir);
  if (free + held < WORKDIR_NEEDS) {
    problems.push(`${workdir} has ${(free / GiB).toFixed(1)} GB free` +
      (held > 0 ? ` (plus ${(held / GiB).toFixed(1)} GB from an earlier ` +
        'run)' : '') + `; the build needs about ${WORKDIR_NEEDS / GiB} ` +
      'GB. Use --workdir on a disk with more room.');
  }

  if (problems.length > 0) {
    throw new InstallError('Can\'t build on this PC yet:\n' +
      problems.map(p => '  - ' + p).join('\n'));
  }
}

/**
 * Space in the build folder that counts towards the build's needs: the
 * ISO (and a part-downloaded one), which the build would download anyway,
 * and an earlier run's files, which it deletes before making new ones.
 */
async function spaceHeld(workdir: string): Promise<number> {
  const names = fs.readdirSync(workdir).filter(n =>
    /\.iso(\.part)?$/.test(n) || BUILD_FILES.includes(n));
  if (names.length === 0) {
    return 0;
  }
  // -x: only this disk, so anything mounted inside isn't counted.
  const out = await tryRead('du', ['-sxbc', '--',
    ...names.map(n => path.join(workdir, n))]);
  const total = /^(\d+)\s+total$/m.exec(out ?? '');
  return total ? Number(total[1]) : 0;
}

/**
 * True in a container (Docker, Podman, LXC ...) without loop devices.
 * A rootful --privileged container works, so that one isn't refused.
 */
async function inContainer(): Promise<boolean> {
  const virt = await tryRead('systemd-detect-virt', ['--container']);
  const container = (virt !== null && virt !== 'none') ||
    fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv');
  return container && !fs.existsSync('/dev/loop-control');
}
