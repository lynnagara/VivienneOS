# VivienneOS

Builds **VivienneOS**, a customised Debian Live GNOME system, and writes it
out as a tar file, an ISO, a zip, a disk image or a USB stick. The user
guide is in [Docs](Docs/Installer.md).

This repository holds the four VivienneOS repositories as git submodules:

| Folder | Repository | Job |
|---|---|---|
| [`Agent/`](Agent) | `VivienneOS/Agent` | The command you run: reads the settings, checks the PC, confirms the target, then runs builder → installer. Owns `vivienneos.json`, `install.sh` and `examples/`. |
| [`Builder/`](Builder) | `VivienneOS/Builder` | Makes the modified OS, and nothing about where it ends up. Owns the build steps, the build sections of the settings, and `assets/`. |
| [`Installer/`](Installer) | `VivienneOS/Installer` | Writes a finished build out in one output format, and never changes what's inside the OS. Owns the output formats, the stick logic, and the `partitions` and `output` settings. |
| [`Docs/`](Docs) | `VivienneOS/Docs` | The user documentation. |

## Quick start

On a 64-bit x86 Linux PC with Node.js 24 or newer, about 25 GB free, and
sudo:

```bash
curl -fsSL https://raw.githubusercontent.com/VivienneOS/Agent/main/install.sh | bash
```

That builds `vivienneos.tar` in the current folder. To write a USB stick
instead (it shows the stick's size, model and serial, and asks you to type
its name before erasing anything):

```bash
curl -fsSL https://raw.githubusercontent.com/VivienneOS/Agent/main/install.sh | bash -s -- --format usb --device /dev/sdX
```

Everything after `--` is passed to the agent (see [Options](#options)).
The script downloads the Agent, Builder and Installer repositories over
HTTPS, side by side, into a hidden temporary folder, installs their
dependencies (`npm ci`), runs the agent (through sudo when it builds;
`--check-config`, `--print-config` and `--help` need no root), and deletes
the folder afterwards, also after a failure or Ctrl+C. Your answers are
read from the terminal even though the script arrives through a pipe. The
build folder is `./work`: keep it to skip downloading Debian's ISO next
time.

The old address,
`https://raw.githubusercontent.com/VivienneOS/Installer/main/install.sh`,
still works: `Installer/install.sh` fetches and runs the Agent's script
with the same arguments. A device on its own (`bash -s -- /dev/sdX`)
still means `--format usb --device /dev/sdX`, and `--image FILE` still
means `--format img --output FILE`.

## From a clone

Clone this repository with its submodules, then install each package's
dependencies:

```bash
git clone --recurse-submodules <this repository's URL>
```

```bash
npm run setup
```

(Already cloned without `--recurse-submodules`? Run
`git submodule update --init`.) Then run the agent from this folder:

```bash
sudo "$(command -v node)" Agent/src/cli.ts --format iso
```

**The three packages must sit side by side, with these folder names.** The
Agent depends on `file:../Builder` and `file:../Installer`, the Installer
on `file:../Builder`, and the default settings point at
`../Builder/assets`. They can't be ordinary npm or GitHub dependencies:
they run as TypeScript, and Node.js won't run TypeScript from inside
`node_modules` (it does through the links that `file:` makes).

## Architecture

Each package has one job. They run as TypeScript directly (Node 24+, no
build step); `execa` is the only runtime dependency.

```
               vivienneos.json + your settings + command line
                                   │
                          ┌────────▼────────┐
                          │      Agent      │  the command you run
                          └──┬───────────┬──┘
           build(config) ┌───▼───┐   ┌───▼─────┐  createTarget(format)
                         │Builder│   │Installer│  .validate()  .write(result)
                         └───┬───┘   └───▲─────┘
                             └── BuildResult ┘
                         work/build/manifest.json
```

Dependencies point one way: agent → installer → builder, and agent →
builder. Packages import each other only by name (`@vivienneos/builder`,
`@vivienneos/builder/system`, `@vivienneos/installer`), through their
`package.json` `exports`, never by relative path. The installer uses the
builder's `BuildResult` contract and the shared host helpers in
`@vivienneos/builder/system`: running commands, mounting, the single
clean-up list that Ctrl+C unwinds, and the chroot that formats the stick's
ext4 with the new system's own tools. It never uses the build steps. Each
repository's `test/imports.test.ts` enforces its side of these rules.

### The build result

`build()` leaves everything in `WORKDIR/build/`, described by
`manifest.json` (the `BuildManifest` type in
[`Builder/src/build-result.ts`](Builder/src/build-result.ts)):

```
work/build/
  manifest.json            schema, version, Debian suite and ISO, build date,
                           kernel, config hash, the paths below (relative)
  grub.cfg                 boot menu, with ${LIVE_UUID} where the UUID goes
  live/vmlinuz
  live/initrd.img
  live/filesystem.squashfs the system
  live/filesystem.packages
  EFI/BOOT/BOOTX64.EFI     Debian's signed shim
  EFI/BOOT/grubx64.efi     Debian's signed GRUB
work/rootfs/               the unpacked system (manifest "rootfs"); usb and img
                           format ext4 with its tools
```

The boot menu needs the filesystem UUID of wherever `live/` ends up, which
only the output knows. So the builder writes it with a placeholder, and
each output fills it in. After a successful run, the agent deletes
everything in the work folder except Debian's ISO.

## Settings

[`Agent/vivienneos.json`](Agent/vivienneos.json) holds the defaults. Your
own file, given with `--config`, only needs the keys it changes: objects
merge, lists replace, and keys starting with `_` are comments. Paths are
relative to the file they're in. See [`Agent/examples/`](Agent/examples)
for a settings file, an overlay folder and a post-install script.
`--print-config` prints the defaults with their paths made right for the
current folder, so `--print-config > my.json` is a working start; check
yours (with the resulting boot menu) with `--check-config`.

Where the result goes is the `output` section:

```json
"output": { "format": "tar", "path": null, "device": null }
```

`path` is the file to make (`null` means `vivienneos.<format>` in the
current folder). `device` is the stick to erase, for `usb` only. Command
line options override the file.

## Output formats

| `format` | Result | Notes |
|---|---|---|
| `tar` (default) | `vivienneos.tar` | The whole build in one **uncompressed** tar, inside a `vivienneos/` folder. The system image is already zstd-compressed, so gzip would only cost time. Unpacked, it's a complete build result again. |
| `iso` | `vivienneos.iso` | For UEFI PCs (like the stick), a VM, or a stick written with `dd`. Uses Debian's signed shim and GRUB, as the stick does, and boots with Secure Boot on (tested in a VM, as a CD and as a disk). No persistence partition, so changes last until shutdown. Made with `xorriso` and `mtools`. |
| `usb` | your stick | EFI, LIVE and persistence partitions (`partitions` in the settings). Only a device you name. It must be a whole USB or SD disk (unless `--allow-any-disk`), big enough, not in use, and not holding this PC's system, the work folder, any of the three packages or the ISO. You confirm it by typing its name before the build starts, and it's checked again just before erasing. Every file is read back afterwards. |
| `img` | `vivienneos.img` | A disk image of `partitions.image_size`, laid out like the stick: write it with `dd`, or boot it in a VM. |
| `zip` | `vivienneos.zip` | The same `vivienneos/` folder as the tar, as a stored (uncompressed) ZIP64 zip, written by the installer itself. |

Output files are never overwritten: they're written as `FILE.part` and
renamed when complete.

## Options

```
--config FILE       settings to change from vivienneos.json
--format FORMAT     tar, iso, usb, img, zip (default: the settings' output.format)
--output FILE       the file to make, for tar, iso, img and zip
--device DEV        the stick to erase, for usb; it is never guessed
--iso FILE          use a Debian Live GNOME ISO you already have
--workdir DIR       where to build (needs about 25 GB; default ./work)
--allow-any-disk    allow a target disk that isn't USB or SD
--fast              skip Flatpak and its apps, and keep only English
                    LibreOffice and Firefox language packs
--print-config      print the default settings and stop
--check-config      check the settings, print the boot menu and stop
-h, --help          show this help
```

The builder and installer also have command lines of their own, for
building once and writing it out several times:

```bash
sudo "$(command -v node)" Builder/src/cli.ts --config Agent/vivienneos.json --config my.json
```

```bash
node Installer/src/cli.ts --build work/build --format iso --output vivienneos.iso
```

## Containers

The build needs loop devices, and `usb` needs the stick itself. In a
container, that means a rootful, privileged one with `/dev/loop-control`;
otherwise run it on the host.

## Development

From this folder, these run in each of Builder, Installer and Agent:

```bash
npm run typecheck
```

```bash
npm test
```

Or work in one package: `cd Builder && npm test`. Tests use `node --test`
and need neither root nor a real build. They cover the settings merge and
checks, option parsing, the `tar` and `zip` outputs against a small fake
build, the `iso`/`usb`/`img` checks, and each package's import
boundaries.

A change to a package is committed in its own repository first; then
commit the submodule's new commit here (`git add Agent`).
