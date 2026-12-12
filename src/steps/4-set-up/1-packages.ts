import type { Chroot } from '../../lib/chroot.ts';
import type { BuildConfig } from '../../config.ts';
import { info, warn } from '../../lib/run.ts';


// ========================================================================= //
//                                 PACKAGES                                  //
// ========================================================================= //

/**
 * Point apt at Debian's servers instead of the ISO's own package source.
 */
export async function setUpApt(ch: Chroot, c: BuildConfig): Promise<void> {
  const d = c.debian;
  const block = (uri: string, suites: string) => [
    'Types: deb',
    `URIs: ${uri}`,
    `Suites: ${suites}`,
    `Components: ${d.components.join(' ')}`,
    'Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg',
  ].join('\n');
  await ch.sh('rm -f /etc/apt/sources.list /etc/apt/sources.list.d/*');
  ch.write('etc/apt/sources.list.d/debian.sources',
    block(d.mirror, `${d.suite} ${d.suite}-updates`) + '\n\n' +
    block(d.security_mirror, `${d.suite}-security`) + '\n');
  await ch.apt('update');
}

// Fast install: language packs to keep, and packages it leaves out.
const FAST_KEEP_LANGUAGES = ['en-us', 'en-gb'];
const FAST_SKIP = ['flatpak', 'gnome-software-plugin-flatpak'];

// Language pack families: the package name ends in a language code.
const LANGUAGE_PACKS = /^(libreoffice-l10n|libreoffice-help|firefox-esr-l10n)-(.+)$/;

async function installedPackages(ch: Chroot): Promise<Set<string>> {
  return new Set((await ch.read(
    'dpkg-query -W -f \'${Package} ${db:Status-Status}\\n\'')).split('\n')
    .filter(l => l.endsWith(' installed')).map(l => l.split(' ')[0]));
}

/**
 * The packages apt would purge besides `names`, because they depend on them.
 */
async function alsoPurged(ch: Chroot, names: string[]): Promise<string[]> {
  return (await ch.read(`apt-get -s purge ${names.join(' ')}`))
    .split('\n').filter(l => l.startsWith('Purg '))
    .map(l => l.split(' ')[1]).filter(r => !names.includes(r));
}

/**
 * Purge the LibreOffice and Firefox language packs for languages not in
 * FAST_KEEP_LANGUAGES, before the upgrade, so it doesn't fetch and unpack
 * hundreds of MB of updates for them. LibreOffice and Firefox stay: if
 * anything else would go with the packs, keep them all and say so.
 */
async function removeLanguagePacks(ch: Chroot): Promise<void> {
  const packs = [...await installedPackages(ch)].filter(name => {
    const m = LANGUAGE_PACKS.exec(name);
    return m !== null && m[2] !== 'common' &&
      !FAST_KEEP_LANGUAGES.includes(m[2]);
  }).sort();
  if (packs.length === 0) {
    return;
  }
  const extra = (await alsoPurged(ch, packs))
    .filter(r => !LANGUAGE_PACKS.test(r));
  if (extra.length > 0) {
    warn('Keeping all language packs: removing them would also remove ' +
      extra.join(' '));
    return;
  }
  info(`Removing ${packs.length} language packs (keeping ` +
    `${FAST_KEEP_LANGUAGES.join(', ')})`);
  await ch.apt(`purge ${packs.join(' ')}`);
}

export async function installPackages(ch: Chroot, c: BuildConfig)
  : Promise<void> {
  const p = c.packages;
  const install = c.fast_install
    ? p.install.filter(x => !FAST_SKIP.includes(x)) : p.install;
  if (c.fast_install) {
    await removeLanguagePacks(ch);
  }
  if (c.debian.upgrade) {
    info('Installing updates ...');
    await ch.apt('full-upgrade');
  }
  if (install.length > 0) {
    info(`Installing ${install.join(' ')}`);
    await ch.apt(`install ${install.join(' ')}`);
  }
  if (p.no_recommends.length > 0) {
    info(`Installing ${p.no_recommends.join(' ')} (without extras)`);
    await ch.apt(`install --no-install-recommends ${p.no_recommends
      .join(' ')}`);
  }
  // Only remove what's actually there; apt refuses unknown names.
  const installed = await installedPackages(ch);
  const remove = p.remove.filter(r => installed.has(r));
  if (remove.length > 0) {
    // apt also removes whatever depends on these; say so if it would.
    const extra = await alsoPurged(ch, remove);
    if (extra.length > 0) {
      warn(`Removing ${remove.join(' ')} also removes ${extra.join(' ')}, ` +
        'which depend on them');
    }
    info(`Removing ${remove.join(' ')}`);
    await ch.apt(`purge ${remove.join(' ')}`);
  }
  await ch.apt('autoremove --purge');
}
