import fs from 'node:fs';
import path from 'node:path';

import {
  ConfigError, Validator, absAgainst, isObj, mergeSettings,
  readSettingsFile, unreadable,
} from './settings.ts';
import type { Obj } from './settings.ts';


// ========================================================================= //
//                                   TYPES                                   //
// ========================================================================= //

export type Persistence = 'read-write' | 'read-only';

export interface Account {
  name: string;
  full_name: string;
  password?: string;
  password_hash?: string;
  sudo: boolean;
  picture: string | null;
  force_password_change: boolean;
}

export interface BootEntry {
  id: string;
  title: string;
  persistence: Persistence;
  toram?: boolean;
  options?: string[];
  advanced?: boolean;
}

export interface FirewallRule {
  proto: 'tcp' | 'udp' | 'any';
  to: string;
  port: number;
  comment?: string;
}

/**
 * The settings the builder uses: everything about what goes inside the
 * system, nothing about where it ends up.
 */
export interface BuildConfig {
  debian: {
    iso_folder: string;
    iso_name: string;
    mirror: string;
    security_mirror: string;
    suite: string;
    components: string[];
    upgrade: boolean;
  };
  system: {
    hostname: string | null;
    timezone: string;
    hardware_clock: 'local' | 'utc';
    locale: string | null;
    keyboard: { layout: string | null, variant: string | null };
  };
  packages: { install: string[], no_recommends: string[], remove: string[] };
  flatpak: {
    remotes: { name: string, url: string }[];
    apps: string[];
  };
  accounts: Account[];
  boot_menu: {
    timeout: number;
    default: string;
    gfxmode: string[];
    common_options: string[];
    private_options: string[];
    entries: BootEntry[];
    firmware_settings: boolean;
  };
  nvidia_off_service: boolean;
  fast_install: boolean;
  firewall: {
    enabled: boolean;
    incoming: 'allow' | 'deny' | 'reject';
    outgoing: 'allow' | 'deny' | 'reject';
    allow_in: FirewallRule[];
  };
  desktop: {
    dconf_defaults: string[];
    wallpaper: string | null;
    login_logo: string | null;
    terminal: 'ptyxis' | null;
    files_addon: boolean;
  };
  overlay_dir: string | null;
  post_install_script: string | null;
}

/**
 * The top-level settings that belong to the builder, in no particular
 * order (the settings file decides the order).
 */
export const BUILD_SECTIONS = [
  'debian', 'system', 'packages', 'flatpak', 'accounts', 'boot_menu',
  'nvidia_off_service', 'firewall', 'desktop', 'fast_install',
  'overlay_dir', 'post_install_script',
] as const satisfies readonly (keyof BuildConfig)[];


// ========================================================================= //
//                                 CONSTANTS                                 //
// ========================================================================= //

export const BUILDER_DIR = path.resolve(import.meta.dirname, '..');
export const ASSETS_DIR = path.join(BUILDER_DIR, 'assets');

// Options the installer sets itself on every boot menu entry.
const RESERVED_OPTIONS = new RegExp('^(boot|components|persistence|' +
  'persistence-read-only|toram|live-media-path)(=|$)');

const RESERVED_NAMES = new Set([
  'root', 'daemon', 'bin', 'sys', 'sync', 'games', 'man', 'lp', 'mail',
  'news', 'uucp', 'proxy', 'www-data', 'backup', 'list', 'irc', 'nobody',
  'systemd-network', 'systemd-timesync', 'messagebus', 'avahi', 'polkitd',
  'sudo', 'live', 'gdm',
]);

const ACCOUNT_KEYS = [
  'name', 'full_name', 'password', 'password_hash', 'sudo', 'picture',
  'force_password_change',
];
const ENTRY_KEYS = [
  'id', 'title', 'persistence', 'toram', 'options', 'advanced',
];
const RULE_KEYS = ['proto', 'to', 'port', 'comment'];
const REMOTE_KEYS = ['name', 'url'];

const MAX_PICTURE_BYTES = 1024 * 1024;


// ========================================================================= //
//                                  LOADING                                  //
// ========================================================================= //

/**
 * The builder's sections of checked settings, in the settings' own order.
 * The objects are shared, not copied.
 */
export function pickBuildConfig(settings: Obj): BuildConfig {
  const keys: readonly string[] = BUILD_SECTIONS;
  return Object.fromEntries(Object.entries(settings)
    .filter(([k]) => keys.includes(k))) as unknown as BuildConfig;
}

/**
 * For the builder's own command line: read whole settings files (the
 * first one complete, such as the agent's vivienneos.json; each later one
 * merged over it), check the build sections and return them. Sections
 * that belong to other packages are left alone. Throws ConfigError.
 */
export function loadBuildConfig(files: string[]): BuildConfig {
  const errs: string[] = [];
  const [first, ...rest] = files;
  if (first === undefined) {
    throw new ConfigError(['give at least one settings file']);
  }
  const merged = readSettingsFile(first, errs, [resolveBuildPaths]);
  for (const f of rest) {
    mergeSettings(merged, readSettingsFile(f, errs, [resolveBuildPaths]), '',
      errs);
  }
  if (!unreadable(errs)) {
    validateBuildConfig(merged, errs);
  }
  if (errs.length > 0) {
    throw new ConfigError(errs);
  }
  return pickBuildConfig(merged);
}

/**
 * Make the build's path settings absolute, relative to their file.
 */
export function resolveBuildPaths(data: Obj, dir: string): void {
  const abs = absAgainst(dir);
  const desktop = data.desktop;
  if (isObj(desktop)) {
    if (Array.isArray(desktop.dconf_defaults)) {
      desktop.dconf_defaults = desktop.dconf_defaults.map(abs);
    }
    for (const k of ['wallpaper', 'login_logo']) {
      if (k in desktop) {
        desktop[k] = abs(desktop[k]);
      }
    }
  }
  for (const k of ['overlay_dir', 'post_install_script']) {
    if (k in data) {
      data[k] = abs(data[k]);
    }
  }
  if (Array.isArray(data.accounts)) {
    for (const a of data.accounts) {
      if (isObj(a) && 'picture' in a) {
        a.picture = abs(a.picture);
      }
    }
  }
}


// ========================================================================= //
//                                VALIDATION                                 //
// ========================================================================= //

/**
 * Check the build sections of merged settings, filling in the defaults
 * that may be left out (an account's sudo, an entry's options ...).
 * Problems go to errs.
 */
export function validateBuildConfig(c: Obj, errs: string[]): void {
  const v = new Validator(errs);

  // ** debian ** //
  const d = v.obj(c, 'debian');
  v.url(d, 'debian.iso_folder', 'https:');
  v.str(d, 'debian.iso_name', /^[\w.-]*\*[\w.-]*\.iso$/,
    'a file name with one * for the version, ending in .iso');
  v.url(d, 'debian.mirror');
  v.url(d, 'debian.security_mirror');
  v.str(d, 'debian.suite', /^[a-z]+$/, 'a Debian release name');
  v.list(d, 'debian.components', /^[a-z-]+$/, 'component names');
  v.bool(d, 'debian.upgrade');

  // ** system ** //
  const s = v.obj(c, 'system');
  v.str(s, 'system.hostname', /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/,
    'lowercase letters, digits and -', true);
  v.str(s, 'system.timezone', /^[A-Za-z0-9_+-]+(\/[A-Za-z0-9_+-]+)*$/,
    'a time zone name such as America/Los_Angeles');
  v.oneOf(s, 'system.hardware_clock', ['local', 'utc']);
  v.str(s, 'system.locale', /^[a-z]{2,3}_[A-Z]{2}\.UTF-8$/,
    'a locale such as en_US.UTF-8', true);
  const kb = v.obj(s, 'system.keyboard');
  v.str(kb, 'system.keyboard.layout', /^[a-z0-9_,-]+$/, 'e.g. "us" or "us,de"',
    true);
  v.str(kb, 'system.keyboard.variant', /^[a-z0-9_,-]*$/,
    'e.g. "nodeadkeys"', true);

  // ** packages ** //
  const p = v.obj(c, 'packages');
  const pkg = /^[a-z0-9][a-z0-9+.-]+$/;
  const install = v.list(p, 'packages.install', pkg, 'Debian package names');
  install.push(...v.list(p, 'packages.no_recommends', pkg,
    'Debian package names'));
  const remove = v.list(p, 'packages.remove', pkg, 'Debian package names');
  for (const name of install.filter(x => remove.includes(x))) {
    errs.push(`packages: "${name}" is in both install and remove`);
  }

  // ** flatpak ** //
  const f = v.obj(c, 'flatpak');
  const remotes = v.items(f, 'flatpak.remotes', REMOTE_KEYS);
  remotes.forEach((r, i) => {
    v.str(r, `flatpak.remotes[${i}].name`, /^[a-z0-9-]+$/, 'e.g. "flathub"');
    v.url(r, `flatpak.remotes[${i}].url`, 'https:');
  });
  v.list(f, 'flatpak.apps', /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){2,}$/,
    'app IDs such as org.videolan.VLC');
  if (remotes.length === 0 && Array.isArray(f.apps) && f.apps.length > 0) {
    errs.push('flatpak.apps: needs at least one entry in flatpak.remotes');
  }

  // ** accounts ** //
  validateAccounts(c, v, errs);

  // ** boot menu ** //
  validateBootMenu(c, v, errs);
  v.bool(c, 'nvidia_off_service');
  v.bool(c, 'fast_install');

  // ** firewall ** //
  const fw = v.obj(c, 'firewall');
  v.bool(fw, 'firewall.enabled');
  v.oneOf(fw, 'firewall.incoming', ['allow', 'deny', 'reject']);
  v.oneOf(fw, 'firewall.outgoing', ['allow', 'deny', 'reject']);
  v.items(fw, 'firewall.allow_in', RULE_KEYS).forEach((r, i) => {
    const at = `firewall.allow_in[${i}]`;
    v.oneOf(r, at + '.proto', ['tcp', 'udp', 'any']);
    v.str(r, at + '.to', /^(any|[0-9a-fA-F.:/]+)$/, 'an IP address or "any"');
    v.int(r, at + '.port', 1, 65535);
    if ('comment' in r) {
      v.str(r, at + '.comment', /^[^'"\\\n]*$/, 'text without quotes');
    }
  });

  // ** desktop ** //
  const dt = v.obj(c, 'desktop');
  for (const [i, file] of v.list(dt, 'desktop.dconf_defaults', /^\//,
    'file paths').entries()) {
    v.file(file, `desktop.dconf_defaults[${i}]`);
  }
  for (const k of ['wallpaper', 'login_logo']) {
    if (dt[k] !== null) {
      const file = v.str(dt, 'desktop.' + k, /\.png$/i, 'a .png file', true);
      if (file) {
        v.file(file, 'desktop.' + k);
      }
    }
  }
  v.oneOf(dt, 'desktop.terminal', ['ptyxis', null]);
  v.bool(dt, 'desktop.files_addon');
  if (dt.files_addon === true && dt.terminal !== 'ptyxis') {
    errs.push('desktop.files_addon: opens Ptyxis, so it needs ' +
      'desktop.terminal "ptyxis"');
  }

  // ** your own files and script ** //
  if (c.overlay_dir !== null) {
    const dir = v.str(c, 'overlay_dir', /^\//, 'a folder', true);
    if (dir && !(fs.existsSync(dir) && fs.statSync(dir).isDirectory())) {
      errs.push(`overlay_dir: folder not found: ${dir}`);
    }
  }
  if (c.post_install_script !== null) {
    const f = v.str(c, 'post_install_script', /^\//, 'a file', true);
    if (f) {
      v.file(f, 'post_install_script');
    }
  }
}

function validateAccounts(c: Obj, v: Validator, errs: string[]): void {
  const accounts = v.items(c, 'accounts', ACCOUNT_KEYS);
  if (accounts.length === 0) {
    errs.push('accounts: list at least one account');
    return;
  }
  const seen = new Set<string>();
  accounts.forEach((a, i) => {
    const at = `accounts[${i}]`;
    const name = v.str(a, at + '.name', /^[a-z_][a-z0-9_-]{0,31}$/,
      'lowercase letters, digits, - and _ (up to 32)');
    if (name) {
      if (RESERVED_NAMES.has(name)) {
        errs.push(`${at}.name: "${name}" is a system name`);
      }
      if (seen.has(name)) {
        errs.push(`${at}.name: "${name}" is listed twice`);
      }
      seen.add(name);
    }
    if (!('full_name' in a)) {
      a.full_name = name ?? '';
    }
    v.str(a, at + '.full_name', /^[^:,=\n]*$/, 'text without : , or =');
    const hasPw = 'password' in a, hasHash = 'password_hash' in a;
    if (hasPw === hasHash) {
      errs.push(`${at}: give either password or password_hash`);
    } else if (hasPw) {
      v.str(a, at + '.password', /^[^\n:]+$/, 'not empty, no : ');
    } else {
      v.str(a, at + '.password_hash', /^\$(y|gy|6|5)\$[^:\n]+$/,
        'a hash from "openssl passwd -6" or "mkpasswd"');
    }
    a.sudo ??= false;
    a.force_password_change ??= false;
    a.picture ??= null;
    v.bool(a, at + '.sudo');
    v.bool(a, at + '.force_password_change');
    if (a.picture !== null) {
      const pic = v.str(a, at + '.picture', /\.png$/i, 'a .png file');
      if (pic && v.file(pic, at + '.picture') &&
          fs.statSync(pic).size >= MAX_PICTURE_BYTES) {
        errs.push(`${at}.picture: must be under 1 MB, or GNOME refuses it`);
      }
    }
  });
  if (!accounts.some(a => a.sudo === true)) {
    errs.push('accounts: at least one account needs "sudo": true');
  }
}

function validateBootMenu(c: Obj, v: Validator, errs: string[]): void {
  const b = v.obj(c, 'boot_menu');
  const opt = /^[^\s"'\\$;{}]+$/;
  const optWhat = 'boot options without spaces, quotes, \\, $, ; or braces';
  v.int(b, 'boot_menu.timeout', 0, 300);
  v.list(b, 'boot_menu.gfxmode', /^(\d+x\d+(x\d+)?|auto)$/,
    'sizes such as "1024x768", or "auto"');
  for (const k of ['common_options', 'private_options']) {
    for (const o of v.list(b, 'boot_menu.' + k, opt, optWhat)) {
      if (RESERVED_OPTIONS.test(o)) {
        errs.push(`boot_menu.${k}: "${o}" is set by the installer`);
      }
    }
  }
  v.bool(b, 'boot_menu.firmware_settings');

  const entries = v.items(b, 'boot_menu.entries', ENTRY_KEYS);
  const ids = new Set<string>();
  entries.forEach((e, i) => {
    const at = `boot_menu.entries[${i}]`;
    const id = v.str(e, at + '.id', /^[a-z0-9-]+$/,
      'lowercase letters, digits and -');
    if (id) {
      if (ids.has(id)) {
        errs.push(`${at}.id: "${id}" is used twice`);
      }
      ids.add(id);
    }
    v.str(e, at + '.title', /^[^"\\$\n]+$/, 'text without ", \\ or $');
    v.oneOf(e, at + '.persistence', ['read-write', 'read-only']);
    e.toram ??= false;
    e.advanced ??= false;
    e.options ??= [];
    v.bool(e, at + '.toram');
    v.bool(e, at + '.advanced');
    for (const o of v.list(e, at + '.options', opt, optWhat)) {
      if (RESERVED_OPTIONS.test(o)) {
        errs.push(`${at}.options: "${o}" is set by the installer`);
      }
    }
  });
  if (entries.length === 0) {
    errs.push('boot_menu.entries: list at least one entry');
  } else if (!entries.some(e => e.persistence === 'read-write' && !e.toram)) {
    errs.push('boot_menu.entries: needs one "read-write" entry without ' +
      '"toram", where routine-update and kernel-update can run');
  }
  const def = v.str(b, 'boot_menu.default', /./, 'an entry id');
  if (def && !ids.has(def)) {
    errs.push(`boot_menu.default: no entry has the id "${def}"`);
  }
}
