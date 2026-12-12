# Keeping VivienneOS up to date

VivienneOS doesn't update itself. You update it by running one of two
commands in a terminal (press **Ctrl+Alt+T** to open one):

| Command | What it's for | How often |
|---|---|---|
| `sudo routine-update` | Updates apps and the system, and checks the stick still boots | Regularly, about once a week |
| `sudo kernel-update` | Moves the stick to a newer Linux kernel | Only when `routine-update` tells you a newer kernel is waiting |

Both commands need `sudo`, so run them from the **admin** account. The
**user** account isn't allowed to use `sudo`: log out and log in as admin
to update.

## Before you start

- **Boot the main "VivienneOS" entry** in the boot menu. Both commands
  refuse to run in the Private session or the "Run from RAM" entries,
  because anything they changed there would be lost at the next reboot.
- **Plug in the charger** if you're on a laptop. The PC is kept awake while
  an update runs, but a flat battery would still stop it.
- **Don't unplug the stick or switch off the PC** until the command says
  it's finished.

## routine-update: your regular update

Run it about once a week:

```
sudo routine-update
```

It asks for the admin password, then:

1. Removes any old kernel left behind by a previous `kernel-update`.
2. Downloads and installs updates for Debian's packages.
3. Removes packages nothing needs any more, and cleans the download cache.
4. Updates your Flatpak apps (such as VLC) and removes unused Flatpak parts.
5. Checks the stick's boot image, the file the stick needs to start up. If
   the check fails, it puts back the spare copy it keeps
   (`initrd.img.good`) and tells you.
6. Tells you if a newer kernel is waiting, and whether you need to reboot.

It never installs a new kernel by itself. The kernel is the part that's
most likely to stop a stick from booting, so that's kept as a separate,
deliberate step.

### What the messages mean

| Message | What to do |
|---|---|
| ✅ Update finished. Safe to reboot. | Nothing. You're up to date |
| 🔁 A reboot is needed / reboot when convenient | Restart the PC when it suits you |
| ℹ️ A newer kernel is waiting | Read **kernel-update** below. There's no rush |
| ❌ Private session / Running from RAM / Saved storage isn't in use | Restart, pick the main "VivienneOS" entry, and run it again |
| ❌ The new boot image failed its checks, so the backup was restored | It's safe to reboot, but get it looked at before the next update |
| ❌ … DON'T REBOOT | Leave the PC on and get help first. Restarting now could leave the stick unable to start |
| ❌ routine-update stopped unexpectedly | Something failed part way, for example the internet connection dropped. Run `sudo check-boot-image` (below) before rebooting, then run `sudo routine-update` again |

## kernel-update: moving to a new kernel

Only run this when `routine-update` has told you **a newer kernel is
waiting**. Newer kernels bring fixes and support for newer hardware, but
they're the update most likely to cause trouble, so do it when you have
some time.

1. **Make a full backup of the stick first.** If the new kernel doesn't
   work on your PC, restoring this backup is the way back. The stick can't
   back itself up while it's running, so use another computer: plug the
   stick in there and, in the Disks app, pick the stick, then ⋮ >
   **Create Disk Image…**. (Restoring is ⋮ > **Restore Disk Image…**.)
   The image is as big as the stick, and it holds your personal files, so
   keep it somewhere private.
2. Boot the stick into the main "VivienneOS" entry, log in as admin, and
   run `sudo routine-update` first if you haven't today.
3. Run:

   ```
   sudo kernel-update
   ```

   It asks you to type `YES` to confirm you have a fresh backup. It then
   installs the newest kernel, checks its boot image, puts it on the stick,
   and makes a new spare copy of the boot image. If anything fails along
   the way, it puts the old kernel back and tells you.
4. When it finishes, follow the steps it prints:
   1. Reboot into the main "VivienneOS" entry. Check that Wi-Fi, sound and
      the screen work. (In a terminal, `uname -r` shows the new kernel's
      version.)
   2. Reboot into the "Private session" entry and check it starts.
   3. Back in the main entry, run `sudo routine-update`. It removes the old
      kernel.

If the new kernel doesn't work, restore the backup you made in step 1.

## check-boot-image: a quick safety check

```
sudo check-boot-image
```

This only checks the stick's boot image, and changes nothing. You don't
need it normally, because `routine-update` does the same check. Run it
before rebooting if an update was interrupted, or if a message tells you
to. If it says **DON'T REBOOT**, it prints the command that puts back the
spare copy of the boot image.

## Things to avoid

- Don't install updates with GNOME Software or with `apt` directly. Use
  `routine-update`, which checks the boot image afterwards.
- Don't run `sudo apt-mark unhold` on the kernel packages. The kernel is
  held on purpose, so that only `kernel-update` changes it.
- Updates made in the Private session or the "Run from RAM" entries are
  lost when you reboot.
