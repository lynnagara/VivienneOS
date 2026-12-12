import fs from 'node:fs';
import path from 'node:path';

import type { Chroot } from '../../lib/chroot.ts';
import { ASSETS_DIR } from '../../config.ts';
import type { BuildConfig } from '../../config.ts';
import { info, shq } from '../../lib/run.ts';


// ========================================================================= //
//                                  GROUPS                                   //
// ========================================================================= //

// live-config's own list, used if the system doesn't say otherwise.
const FALLBACK_GROUPS = 'audio cdrom dip floppy video plugdev netdev ' +
  'powerdev scanner bluetooth debian-tor';

/**
 * The groups Debian Live gives its own "user" (sound, video, network...).
 */
async function liveUserGroups(ch: Chroot): Promise<string[]> {
  const out = await ch.read('cat /etc/live/config.conf ' +
    '/etc/live/config.conf.d/*.conf 2>/dev/null || true');
  let groups = FALLBACK_GROUPS;
  for (const line of out.split('\n')) {
    const m = /^\s*(?:export\s+)?LIVE_USER_DEFAULT_GROUPS=["']?([^"']*)/
      .exec(line);
    if (m) {
      groups = m[1]!;
    }
  }
  const existing = new Set(ch.readFile('etc/group').split('\n')
    .map(l => l.split(':')[0]));
  return groups.split(/[\s,]+/)
    .filter(g => g !== '' && g !== 'sudo' && existing.has(g));
}


// ========================================================================= //
//                                 ACCOUNTS                                  //
// ========================================================================= //

/**
 * Create each account with Debian Live's usual groups (plus sudo if
 * asked), its password, its picture and ~/Docs.
 */
export async function createAccounts(ch: Chroot, c: BuildConfig): Promise<void> {
  const groups = await liveUserGroups(ch);
  // desktop-base puts the Debian logo in /etc/skel as ~/.face, so every
  // new account (here or in Settings > Users) would show it as its
  // picture. Without it GNOME shows the person's initials. .face is a
  // conffile, so dpkg leaves it deleted on upgrades (an upgrade may bring
  // back the .face.icon link, which then points at nothing: harmless).
  info('Removing the Debian logo as default account picture');
  await ch.sh('rm -f /etc/skel/.face /etc/skel/.face.icon');
  await addBashrcExtra(ch, 'etc/skel/.bashrc');
  await addBashrcExtra(ch, 'root/.bashrc');
  for (const a of c.accounts) {
    const g = [...groups, ...(a.sudo ? ['sudo'] : [])].join(',');
    info(`Account ${a.name} (${a.sudo ? 'sudo' : 'no sudo'})`);
    await ch.sh(`useradd --create-home --shell /bin/bash ` +
      `--comment ${shq(a.full_name)} --groups ${g} ${a.name}`);
    if (a.password_hash !== undefined) {
      await ch.sh(`printf '%s\\n' ${shq(a.name + ':' + a.password_hash)} ` +
        '| chpasswd -e');
    } else {
      await ch.sh(`printf '%s\\n' ${shq(a.name + ':' + a.password!)} ` +
        '| chpasswd');
    }

    // ** Picture ** //
    // In GNOME's own folder, so any account can pick it again later.
    if (a.picture !== null) {
      const face = '/usr/share/pixmaps/faces/vivienneos-' +
        path.basename(a.picture);
      ch.copy(a.picture, face.slice(1));
      ch.write(`var/lib/AccountsService/users/${a.name}`,
        `[User]\nIcon=${face}\nSystemAccount=false\n`, 0o600);
    }

    await addDocs(ch, a.name);
  }
  const mustChange = c.accounts.filter(a => a.force_password_change)
    .map(a => a.name);
  if (mustChange.length > 0) {
    await forcePasswordChange(ch, mustChange);
  }
}


// ========================================================================= //
//                                  BASHRC                                   //
// ========================================================================= //

const BASHRC_EXTRA = path.join(ASSETS_DIR, 'bash',
  'bashrc-extra');

/**
 * Add assets/bash/bashrc-extra to the end of a .bashrc: /etc/skel's, so
 * every new account (here or in Settings > Users) gets it in ~/.bashrc,
 * and root's, for `sudo -i` and root shells. It makes a multi-line paste
 * start on its own line instead of after the prompt.
 * Skipped if it's already there, so a second run doesn't add it twice.
 */
async function addBashrcExtra(ch: Chroot, bashrcPath: string)
  : Promise<void> {
  const extra = fs.readFileSync(BASHRC_EXTRA, 'utf8');
  const bashrc = ch.exists(bashrcPath) ? ch.readFile(bashrcPath) : '';
  if (bashrc.includes(extra)) {
    return;
  }
  info(`Adding the multi-line paste fix to /${bashrcPath}`);
  const sep = bashrc === '' ? '' : bashrc.replace(/\n*$/, '\n\n');
  ch.write(bashrcPath, sep + extra);
}


// ========================================================================= //
//                                   DOCS                                    //
// ========================================================================= //

const DOCS = path.join(ASSETS_DIR, 'docs');
const DESKTOP_LINK = 'Docs (Please read)';

/**
 * ~/Docs with the guides in assets/docs/, and a link to it on the
 * desktop, which the desktop icons extension shows as a folder. The link
 * is relative, so it still works if the home folder moves. GNOME keeps an
 * existing ~/Desktop as the desktop folder at the first login.
 */
async function addDocs(ch: Chroot, name: string): Promise<void> {
  const home = `/home/${name}`;
  for (const f of fs.readdirSync(DOCS)) {
    ch.copy(path.join(DOCS, f), `${home.slice(1)}/Docs/${f}`);
  }
  await ch.sh(`mkdir -p ${home}/Desktop && ` +
    `ln -sfn ../Docs ${shq(`${home}/Desktop/${DESKTOP_LINK}`)} && ` +
    `chown -R ${name}: ${home}/Docs ${home}/Desktop`);
}


// ========================================================================= //
//                           FIRST PASSWORD CHANGE                           //
// ========================================================================= //

const LIST = 'var/lib/vivienneos/force-password-change';
const UNIT = 'vivienneos-first-password.service';

/**
 * Make these accounts pick a new password once, at their first login in a
 * saved mode. A one-shot service marks them before the login screen
 * starts, then deletes its list, so the mark is saved with the rest of
 * the changes. It doesn't run in Private sessions (nothing is saved, so
 * it would nag every time) or once the list is gone.
 */
async function forcePasswordChange(ch: Chroot, names: string[])
  : Promise<void> {
  ch.write(LIST, names.join('\n') + '\n', 0o600);
  ch.write(`etc/systemd/system/${UNIT}`, `[Unit]
Description=VivienneOS: ask for a new password at the first saved login
ConditionPathExists=/${LIST}
ConditionKernelCommandLine=!persistence-read-only
ConditionKernelCommandLine=persistence
Before=display-manager.service systemd-user-sessions.service

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'xargs -r -n1 chage -d 0 < /${LIST} && rm -f /${LIST}'

[Install]
WantedBy=multi-user.target
`);
  await ch.sh(`systemctl enable ${UNIT}`);
}
