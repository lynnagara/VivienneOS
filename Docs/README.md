# VivienneOS

## Contents

- [Statement of Purpose](#statement-of-purpose)
- [Installer](Installer.md)
- [VivienneOS vs Debian-Live](ViviennOS-vs-Debian-Live.md)
- [Troubleshooting](troubleshooting/)
  - [Fingerprint Reader](troubleshooting/fingerprint-reader-fix/readme.md)

## Statement of Purpose

### Why VivienneOS

I love the stability and snappiness of Debian Live, but plain Debian Live is a throwaway demo session. VivienneOS turns the same stick into a personal computer you can carry, update safely, and use as your daily.

- **It keeps your stuff.** Files, settings and apps survive a reboot. A Private session mode forgets anything new at shutdown.
- **It's safe to own.** You get separate user and admin accounts with passwords. The disk-erasing installer is removed, and a firewall is on by default.
- **Updates can't brick it.** The kernel is held, the boot image is checked after every update, and a backup boot image is kept.
- **It boots well on real PCs.** Secure Boot works, the menu is readable on 4K screens, and there's an option to turn off the discrete GPU on laptops.
- **It's friendlier.** The desktop feels closer to Windows, with Flathub apps preinstalled, Ptyxis as the terminal, and the Vivi branding.

The full list of changes is in [What's different from Debian Live](ViviennOS-vs-Debian-Live.md).

### Why is VivienneOS using debian-live?

#### Live with persistence has a few real advantages:

- The system can't break. The base OS sits in a read-only image, so a bad update or a yanked stick (like yours) can only damage your saved changes, never the OS itself. 
- Easy reset. Wipe the persistence partition and you're back to a clean system, with no reinstall. 
- Boots on almost any PC. It's built to detect hardware at every boot. A normal install is set up for the machine it was installed on and can get confused on others. 
- Less wear on the stick. The compressed image is mostly read, and reads are cheap for flash.

#### A standard install to the stick wins on:

- Updates. apt upgrades work normally. With persistence, upgrades pile up in the overlay. That wastes space, and kernel updates don't really take effect until you rebuild the stick.
- Speed and space. There's no overlay layer, and you aren't limited by the size of the persistence partition.
Full disk encryption is simple to set up.

#### Conclusion

For a daily driver that you mostly use on one or two machines, a standard install is usually the better choice. Live with persistence makes more sense if you value being able to reset it and boot it anywhere, and you're happy to rebuild it now and then, which VivienneOS's installer makes easy.
