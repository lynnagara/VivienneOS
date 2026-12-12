import { execa } from 'execa';
import type { Options } from 'execa';


// ========================================================================= //
//                                  OUTPUT                                   //
// ========================================================================= //

export function step(n: number, total: number, text: string): void {
  console.log(`\n[${n}/${total}] ${text}`);
}

export function info(text: string): void {
  console.log(`      ${text}`);
}

export function warn(text: string): void {
  console.log(`  !   ${text}`);
}

/**
 * An error whose message is meant for the user as it is.
 */
export class InstallError extends Error {}


// ========================================================================= //
//                                 COMMANDS                                  //
// ========================================================================= //

/**
 * Quote a value for sh: 'it'\''s'.
 */
export function shq(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * Run a command; its output goes to the terminal. Throws if it fails.
 */
export async function run(file: string, args: string[], opts: Options = {})
  : Promise<void> {
  await execa(file, args, { stdio: 'inherit', ...opts });
}

/**
 * Run a command and return its standard output, trimmed.
 */
export async function read(file: string, args: string[], opts: Options = {})
  : Promise<string> {
  const r = await execa(file, args, { stdin: 'ignore', ...opts });
  return String(r.stdout).trim();
}

/**
 * Like read, but returns null instead of throwing when it fails.
 */
export async function tryRead(file: string, args: string[])
  : Promise<string | null> {
  try {
    return await read(file, args);
  } catch {
    return null;
  }
}


// ========================================================================= //
//                                  CLEANUP                                  //
// ========================================================================= //

type Undo = { what: string, fn: () => Promise<void> };
const undos: Undo[] = [];

/**
 * Remember how to undo something (unmount, detach a loop device ...).
 * Returns a function that undoes it now and forgets it.
 */
export function onCleanup(what: string, fn: () => Promise<void>)
  : () => Promise<void> {
  const u: Undo = { what, fn };
  undos.push(u);
  return async () => {
    const i = undos.lastIndexOf(u);
    if (i >= 0) {
      undos.splice(i, 1);
      await u.fn();
    }
  };
}

/**
 * Undo everything still recorded, newest first. Never throws.
 */
export function cleanupAll(): Promise<void> {
  // One run, shared: a Ctrl+C during cleanup waits for the same run
  // instead of starting a second one.
  cleaning ??= (async () => {
    while (undos.length > 0) {
      const u = undos.pop()!;
      try {
        await u.fn();
      } catch (e) {
        warn(`Couldn't ${u.what}: ${(e as Error).message}`);
      }
    }
  })().finally(() => {
    cleaning = null;
  });
  return cleaning;
}

let cleaning: Promise<void> | null = null;
let interruptedAt: number | null = null;

// The usual shell exit codes: 128 + the signal's number.
const SIGNAL_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 } as const;

/**
 * On Ctrl+C or kill, clean up before exiting. A second Ctrl+C stops at
 * once, leaving whatever is still mounted. Signals in the first two
 * seconds don't count as that second one: one Ctrl+C can arrive twice,
 * through sudo and through a program (like apt) that has the terminal.
 */
export function cleanupOnSignals(): void {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(sig, () => {
      if (interruptedAt !== null && Date.now() - interruptedAt < 2000) {
        return;
      }
      if (interruptedAt !== null) {
        console.log('\nStopped without finishing the clean-up. Run ' +
          '"findmnt" to see what is still mounted.');
        process.exit(SIGNAL_CODES[sig]);
      }
      interruptedAt = Date.now();
      console.log(`\nStopped (${sig}). Cleaning up ... (Ctrl+C again to ` +
        'stop at once)');
      void cleanupAll().finally(() => process.exit(SIGNAL_CODES[sig]));
    });
  }
}
