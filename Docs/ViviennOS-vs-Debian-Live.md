# What's different from Debian Live

VivienneOS is built from the Debian 13 (trixie) Live GNOME ISO. These are the differences with the default settings. [Installer, section 4](Installer.md#4-changing-future-builds) says where to change each one.

## Stick and boot

- **Saving changes:** Debian Live forgets everything at every reboot. VivienneOS saves all changes on the stick.
- **Stick layout:** Debian Live is the ISO written as it is. VivienneOS has three partitions: `VivienneOS` (EFI, 512 MB), `LIVE` (the system, 16 GB) and `persistence` (your changes, the rest of the stick).
- **Firmware:** Debian Live boots on BIOS and UEFI PCs. VivienneOS boots on UEFI only, with Secure Boot on.P
- **Boot menu:** Debian Live has live and installer entries. VivienneOS has:
  - **VivienneOS** (the default): saves changes.
  - **Private session (read-only):** forgets everything at shutdown, keeps off the PC's swap and wipes memory.
  - **Advanced options:**
    - **Run from RAM:** copies the system into memory, and still saves changes.
    - **Private session, run from RAM:** a Private session that runs from memory.
    - **Discrete GPU off:** blocks `nouveau` and powers the NVIDIA card off.
    - **Firmware settings:** restarts into the PC's UEFI settings.
- **Menu text:** VivienneOS runs the boot menu at 1024×768, so it's readable on 4K screens.

## Accounts and security

- **Accounts:** Debian Live has one account, "user". VivienneOS has two: `user` without `sudo` for everyday use, and `admin` with `sudo`. When `user` needs admin rights, GNOME asks for admin's password.
- **Passwords:** Debian Live's password is `live`. VivienneOS's is `vivi` for both accounts.
- **Login:** Debian Live logs in by itself. VivienneOS always asks for a password.
- **sudo:** Debian Live's `sudo` needs no password. VivienneOS's always asks.
- **Disk installer:** Debian Live includes Calamares, which installs Debian to a disk and can erase it. VivienneOS removes it.
- **Firewall:** Debian Live has none turned on. VivienneOS turns on ufw: it blocks incoming connections, except mDNS, so printers and casting devices are still found.

## Updates

- **Packages:** Debian Live's packages are as old as the ISO. VivienneOS installs every update while it's built, and gets packages from Debian's servers, with `contrib` and `non-free` added.
- **Automatic updates:** VivienneOS removes `unattended-upgrades` and turns off GNOME Software's automatic updates. You update with `sudo routine-update` (Flatpak apps included), which checks the boot image afterwards.
- **Kernel:** VivienneOS holds the kernel, so updates never replace it. `sudo kernel-update` moves to a new kernel when you choose.
- **Boot image backup:** VivienneOS keeps a backup boot image on the stick, and `sudo check-boot-image` checks the current one.

## System

- **Computer name:** Debian Live's is `debian`. VivienneOS's is `vivienne`.
- **Time:** Debian Live uses UTC. VivienneOS uses America/Los_Angeles, sets the hardware clock to local time (for dual booting with Windows) and turns on network time sync.
- **Build record:** VivienneOS keeps the settings it was built with (without passwords) in `/etc/vivienneos/build-config.json`.

## Desktop and apps

- **Terminal:** Debian Live has GNOME Terminal. VivienneOS replaces it with Ptyxis, shown as "Terminal" with the classic terminal icon, opened with Ctrl+Alt+T, with a "Vivienne" profile (Campbell colours, dark style).
- **Extensions:** VivienneOS adds desktop icons (Desktop Icons NG), an Applications menu at the top left, and the Extensions app.
- **Added apps:** Secrets (password manager), GNOME Tweaks, and Flatpak with Flathub in GNOME Software.
- **Flathub apps:** VivienneOS comes with VLC, Quadrapassel, Sudoku, Chess and Mines.
- **Files:** VivienneOS adds "Open in Terminal" and "New Empty File" to the right-click menu.
- **Keyboard layouts:** VivienneOS has English (US) first, then Japanese (Anthy).
- **Pinned apps:** Firefox, Files, Text Editor, Terminal, VLC, Secrets and Software.
- **Guides:** each VivienneOS account has a `Docs` folder with the update guide, linked on the desktop as "Docs (Please read)".
- **Pasting in the terminal:** in VivienneOS, a multi-line paste starts on its own line instead of after the prompt.

## Look

- **Wallpaper:** VivienneOS has the Vivi wallpaper on the desktop and lock screen.
- **Login screen:** Debian Live shows the Debian logo. VivienneOS shows the VivienneOS wordmark.
- **Account pictures:** Debian Live uses the Debian logo. VivienneOS gives `user` a blue Vivi and `admin` a red Vivi with a bow. New accounts show their initials.
- **Accent colour:** Debian Live's is blue. VivienneOS's is teal.
- **Window buttons:** Debian Live has only close. VivienneOS adds minimise and maximise.
