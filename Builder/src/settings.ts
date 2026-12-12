import fs from 'node:fs';
import path from 'node:path';


// ========================================================================= //
//                                   TYPES                                   //
// ========================================================================= //

/**
 * A settings object as read from JSON, before it's checked.
 */
export type Obj = Record<string, unknown>;

/**
 * Makes the path settings it knows about absolute, relative to dir (the
 * folder of the file they came from). One per package that owns paths.
 */
export type PathResolver = (data: Obj, dir: string) => void;


// ========================================================================= //
//                                  LOADING                                  //
// ========================================================================= //

/**
 * Problems in the settings, all of them, so the user can fix them at once.
 */
export class ConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super('Problems in the settings:\n' + problems.map(p => '  - ' + p)
      .join('\n'));
    this.problems = problems;
  }
}

/**
 * Read one settings file: JSON, "_..." comment keys removed, and its paths
 * made absolute relative to the file. Problems go to errs; an unreadable
 * file gives {}.
 */
export function readSettingsFile(file: string, errs: string[],
  resolvers: PathResolver[]): Obj {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    errs.push(`${file}: can't read it (${(e as Error).message})`);
    return {};
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    errs.push(`${file}: not valid JSON (${(e as Error).message})`);
    return {};
  }
  if (!isObj(data)) {
    errs.push(`${file}: must be a JSON object ({ ... })`);
    return {};
  }
  stripComments(data);
  const dir = path.dirname(path.resolve(file));
  for (const resolve of resolvers) {
    resolve(data, dir);
  }
  return data;
}

/**
 * True if a file couldn't be read at all: then there's nothing useful
 * left to check. Unknown keys don't count, so every problem is listed in
 * one go.
 */
export function unreadable(errs: string[]): boolean {
  return errs.some(e => /: (can't read|not valid JSON|must be)/.test(e));
}

/**
 * Remove "_..." keys everywhere.
 */
export function stripComments(v: unknown): void {
  if (Array.isArray(v)) {
    v.forEach(stripComments);
  } else if (isObj(v)) {
    for (const k of Object.keys(v)) {
      if (k.startsWith('_')) {
        delete v[k];
      } else {
        stripComments(v[k]);
      }
    }
  }
}

/**
 * Objects merge key by key; lists and plain values replace. A key that
 * isn't in base is reported as unknown.
 */
export function mergeSettings(base: Obj, over: Obj, at: string,
  errs: string[]): void {
  for (const [k, v] of Object.entries(over)) {
    const key = at + k;
    if (!(k in base)) {
      errs.push(`${key}: unknown setting`);
    } else if (isObj(base[k]) && isObj(v)) {
      mergeSettings(base[k], v, key + '.', errs);
    } else {
      base[k] = v;
    }
  }
}

/**
 * A function that makes a path absolute against dir, leaving anything
 * that isn't a string (null) as it is.
 */
export function absAgainst(dir: string): (p: unknown) => unknown {
  return p => (typeof p === 'string' ? path.resolve(dir, p) : p);
}


// ========================================================================= //
//                                 VALIDATOR                                 //
// ========================================================================= //

export const MiB = 1024 * 1024;
export const GiB = 1024 * MiB;

/**
 * "512M" or "16G" in bytes, or null.
 */
export function parseSize(s: string): number | null {
  const m = /^(\d+)([MG])$/.exec(s);
  return m ? Number(m[1]) * (m[2] === 'G' ? GiB : MiB) : null;
}

/**
 * Small checks that record a readable message and carry on, so every
 * problem is reported in one go. Each returns the value if it's valid.
 */
export class Validator {
  private readonly errs: string[];

  constructor(errs: string[]) {
    this.errs = errs;
  }

  private bad(at: string, what: string, got: unknown): void {
    this.errs.push(`${at}: should be ${what}, not ${JSON.stringify(got)}`);
  }

  private last(at: string): string {
    return at.slice(at.lastIndexOf('.') + 1);
  }

  obj(o: Obj, at: string): Obj {
    const val = o[this.last(at)];
    if (isObj(val)) {
      return val;
    }
    this.bad(at, 'an object { ... }', val);
    return {};
  }

  str(o: Obj, at: string, re: RegExp, what: string, nullable = false)
    : string | null {
    const val = o[this.last(at)];
    if (val === null && nullable) {
      return null;
    }
    if (typeof val === 'string' && re.test(val)) {
      return val;
    }
    this.bad(at, what + (nullable ? ' (or null)' : ''), val);
    return null;
  }

  bool(o: Obj, at: string): boolean | null {
    const val = o[this.last(at)];
    if (typeof val === 'boolean') {
      return val;
    }
    this.bad(at, 'true or false', val);
    return null;
  }

  int(o: Obj, at: string, min: number, max: number): number | null {
    const val = o[this.last(at)];
    if (Number.isInteger(val) && (val as number) >= min &&
        (val as number) <= max) {
      return val as number;
    }
    this.bad(at, `a whole number from ${min} to ${max}`, val);
    return null;
  }

  oneOf(o: Obj, at: string, allowed: readonly (string | null)[]): void {
    const val = o[this.last(at)];
    if (!allowed.includes(val as string | null)) {
      this.bad(at, 'one of ' + allowed.map(a => JSON.stringify(a))
        .join(', '), val);
    }
  }

  url(o: Obj, at: string, protocol?: string): void {
    const val = o[this.last(at)];
    let ok = false;
    try {
      const u = new URL(val as string);
      ok = protocol ? u.protocol === protocol
        : ['http:', 'https:'].includes(u.protocol);
    } catch {
      ok = false;
    }
    if (!ok) {
      this.bad(at, `a${protocol === 'https:' ? 'n https' : ''} web address`,
        val);
    }
  }

  list(o: Obj, at: string, re: RegExp, what: string): string[] {
    const val = o[this.last(at)];
    if (!Array.isArray(val)) {
      this.bad(at, `a list of ${what}`, val);
      return [];
    }
    const good: string[] = [];
    val.forEach((x, i) => {
      if (typeof x === 'string' && re.test(x)) {
        good.push(x);
      } else {
        this.bad(`${at}[${i}]`, what.replace(/s$/, ''), x);
      }
    });
    return good;
  }

  /**
   * A list of objects that may only use the given keys.
   */
  items(o: Obj, at: string, keys: string[]): Obj[] {
    const val = o[this.last(at)];
    if (!Array.isArray(val)) {
      this.bad(at, 'a list [ ... ]', val);
      return [];
    }
    const good: Obj[] = [];
    val.forEach((x, i) => {
      if (!isObj(x)) {
        this.bad(`${at}[${i}]`, 'an object { ... }', x);
        return;
      }
      for (const k of Object.keys(x).filter(k => !keys.includes(k))) {
        this.errs.push(`${at}[${i}].${k}: unknown setting`);
      }
      good.push(x);
    });
    return good;
  }

  size(o: Obj, at: string, min: number): number | null {
    const val = o[this.last(at)];
    const n = typeof val === 'string' ? parseSize(val) : null;
    if (n === null) {
      this.bad(at, 'a size such as "512M" or "16G"', val);
      return null;
    }
    if (n < min) {
      this.errs.push(`${at}: at least ${min / MiB >= 1024 ? min / GiB + 'G'
        : min / MiB + 'M'}`);
      return null;
    }
    return n;
  }

  file(file: string, at: string): boolean {
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      return true;
    }
    this.errs.push(`${at}: file not found: ${file}`);
    return false;
  }
}

export function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
