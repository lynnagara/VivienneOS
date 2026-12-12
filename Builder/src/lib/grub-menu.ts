import type { BootEntry, BuildConfig } from '../config.ts';


// ========================================================================= //
//                                 BOOT MENU                                 //
// ========================================================================= //

/**
 * The stick's grub.cfg. liveUuid is the LIVE partition's
 * filesystem UUID, where GRUB finds the kernel and the system image.
 */
export function renderGrubCfg(c: BuildConfig, liveUuid: string): string {
  const b = c.boot_menu;
  const top = b.entries.filter(e => !e.advanced);
  const advanced = b.entries.filter(e => e.advanced);
  const hasSubmenu = advanced.length > 0 || b.firmware_settings;
  const out: string[] = [
    `set timeout=${b.timeout}`,
    `set default=${defaultIndex(c)}`,
    '',
    'insmod part_gpt',
    'insmod ext2',
    `search --no-floppy --fs-uuid --set=root ${liveUuid}`,
    '',
    '# Bigger menu text: a lower resolution (Secure Boot blocks custom ' +
      'fonts).',
    'insmod all_video',
    'insmod gfxterm',
    `set gfxmode=${b.gfxmode.join(',')}`,
    'terminal_output gfxterm',
    '',
  ];
  for (const e of top) {
    out.push(...menuEntry(c, e, ''), '');
  }
  if (hasSubmenu) {
    out.push('submenu "Advanced options" {');
    for (const e of advanced) {
      out.push(...menuEntry(c, e, '    '));
    }
    if (b.firmware_settings) {
      out.push('    menuentry "Firmware settings" {', '        fwsetup',
        '    }');
    }
    out.push('}');
  }
  return out.join('\n') + '\n';
}

/**
 * The kernel options for one entry, in the tested order.
 */
export function kernelOptions(c: BuildConfig, e: BootEntry): string[] {
  const ro = e.persistence === 'read-only';
  return [
    'boot=live', 'components', 'persistence',
    ...(ro ? ['persistence-read-only'] : []),
    ...(e.toram ? ['toram=filesystem.squashfs'] : []),
    ...(ro ? c.boot_menu.private_options : []),
    ...(e.options ?? []),
    ...c.boot_menu.common_options,
  ];
}

function menuEntry(c: BuildConfig, e: BootEntry, indent: string): string[] {
  return [
    `${indent}menuentry "${e.title}" {`,
    `${indent}    linux  /live/vmlinuz ${kernelOptions(c, e).join(' ')}`,
    `${indent}    initrd /live/initrd.img`,
    `${indent}}`,
  ];
}

/**
 * GRUB's default: "2", or "3>1" for the second entry of the submenu.
 */
function defaultIndex(c: BuildConfig): string {
  const b = c.boot_menu;
  const top = b.entries.filter(e => !e.advanced);
  const advanced = b.entries.filter(e => e.advanced);
  const t = top.findIndex(e => e.id === b.default);
  if (t >= 0) {
    return String(t);
  }
  return `"${top.length}>${advanced.findIndex(e => e.id === b.default)}"`;
}
