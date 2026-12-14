# VivienneOS

VivienneOS is a stable, portable Linux distribution based on Debian Live.
You can boot it in persistent or read-only mode for everyday use or
OpSec-related tasks.

## Requirements

- A 64-bit x86 Linux PC
- Node.js 24 or newer
- About 25 GB of free disk space
- `sudo`

The build requires loop devices. If you're using a container, it must be
rootful and privileged, with access to `/dev/loop-control` and, for USB
output, the target device. Otherwise, run the build on the host.

## Quick start

Build `vivienneos.tar` in the current directory:

```bash
curl -fsSL https://raw.githubusercontent.com/seanpmaxwell/VivienneOS/main/Agent/install.sh | bash
```

To write directly to a USB stick, replace `/dev/sdX` with your device:

```bash
curl -fsSL https://raw.githubusercontent.com/seanpmaxwell/VivienneOS/main/Agent/install.sh | bash -s -- --format usb --device /dev/sdX
```

**This erases the target disk.** The agent shows its size, model and serial
number. You must type the device name to confirm before the build starts.
See [USB safety checks](#usb-safety-checks).

Everything after `--` goes to the agent. See
[Options and settings](#options-and-settings).

The script downloads the repository over HTTPS into a hidden temporary
directory, installs dependencies with `npm ci` and runs the agent. It uses
`sudo` for builds. `--check-config`, `--print-config` and `--help` don't
require root.

The script reads your answers from the terminal and removes the temporary
directory when it finishes, fails or receives Ctrl+C.

The build directory defaults to `./work`. Keep it to reuse the downloaded
Debian ISO on your next build.

### Alternative commands

You can also use
`https://raw.githubusercontent.com/seanpmaxwell/VivienneOS/main/Installer/install.sh`.
It fetches and runs `Agent/install.sh` with the same arguments.

These shortcuts also work:

- `bash -s -- /dev/sdX` is equivalent to `bash -s -- --format usb --device /dev/sdX`.
- `--image FILE` is equivalent to `--format img --output FILE`.

## Output formats

| Format | Default output | Description |
|---|---|---|
| `tar` (default) | `vivienneos.tar` | An uncompressed archive containing the complete build in `vivienneos/`. The system image is already zstd-compressed. |
| `iso` | `vivienneos.iso` | A bootable UEFI image for PCs and VMs. You can also write it to a USB stick with `dd`. Changes are lost at shutdown. |
| `usb` | Your device | A bootable disk with EFI, LIVE and persistence partitions, configured under `partitions`. |
| `img` | `vivienneos.img` | A disk image with the same layout as `usb`. Its size comes from `partitions.image_size`. Write it with `dd` or boot it in a VM. |
| `zip` | `vivienneos.zip` | The same `vivienneos/` directory as `tar`, stored in an uncompressed ZIP64 archive. The installer writes it directly. |

The ISO uses `xorriso` and `mtools`. Like the USB output, it uses Debian's
signed shim and GRUB. Secure Boot has been tested in a VM with the ISO
attached as both a CD and a disk. The ISO has no persistence partition.

Output files are never overwritten. The installer writes to `FILE.part`
and renames it when complete.

### USB safety checks

You must specify the target with `--device`. The agent never guesses which
disk to erase.

The target must:

- Be a whole USB or SD disk, unless you pass `--allow-any-disk`.
- Have enough space and not be in use.
- Contain none of the host operating system, build directory, three
  VivienneOS packages or Debian ISO.

`--allow-any-disk` allows disks other than USB or SD devices.

You must type the device name to confirm before the build starts. The
installer checks the disk again immediately before erasing it and reads
back every file after writing.

## Options and settings

### Command-line options

```text
--config FILE       Override settings from vivienneos.json
--format FORMAT     tar, iso, usb, img or zip (default: output.format)
--output FILE       Output file for tar, iso, img or zip
--device DEV        Disk to erase for usb output
--iso FILE          Use an existing Debian Live GNOME ISO
--workdir DIR       Build directory (default: ./work)
--allow-any-disk    Allow target disks other than USB or SD
--fast              Skip Flatpak and its apps. Keep only English
                    LibreOffice and Firefox language packs
--print-config      Print the default settings and exit
--check-config      Check the settings, print the boot menu and exit
-h, --help          Show help
```

### Configuration

[`Agent/vivienneos.json`](Agent/vivienneos.json) contains the defaults.
Use `--config` to supply your own JSON file. You only need to include the
settings you want to change.

- Objects merge. Lists replace existing lists.
- Keys starting with `_` are comments.
- Paths are relative to the file that defines them.
- Command-line options override the configuration file.

Use `--print-config > my.json` to save the defaults with paths adjusted
for your current directory. Use `--config my.json --check-config` to
validate your settings and preview the boot menu.

See [`Agent/examples/`](Agent/examples) for a configuration file, an
overlay directory and a post-install script.

The `output` section controls where the build goes:

```json
{
  "output": {
    "format": "tar",
    "path": null,
    "device": null
  }
}
```

When `path` is `null`, the output file defaults to `vivienneos.<format>`
in the current directory. `device` specifies the disk to erase for `usb`
output only.

## Building from a clone

Clone the repository and install dependencies for all three packages:

```bash
git clone https://github.com/seanpmaxwell/VivienneOS.git
cd VivienneOS
npm run setup
```

Run the agent from the repository root. For example, to build an ISO:

```bash
sudo "\$(command -v node)" Agent/src/cli.ts --format iso
```

**Keep `Agent/`, `Builder/` and `Installer/` side by side with their
original names.** The packages use local dependencies:

- Agent: `file:../Builder` and `file:../Installer`
- Installer: `file:../Builder`

The default settings also reference `../Builder/assets`.

Node.js doesn't run TypeScript directly inside `node_modules`. The local
`file:` links let Node.js run the source files in their original
directories. Replacing them with ordinary npm or GitHub dependencies
won't work.

### Build once, write multiple outputs

You can run the builder and installer separately to reuse a build.

Build the system:

```bash
sudo "\$(command -v node)" Builder/src/cli.ts --config Agent/vivienneos.json --config my.json
```

Write the build to an ISO:

```bash
node Installer/src/cli.ts --build work/build --format iso --output vivienneos.iso
```

## For developers

### Folder layout

| Folder | Purpose |
|---|---|
| [`Agent/`](Agent) | Reads settings, checks the host, confirms the target and runs the builder and installer. Contains `vivienneos.json`, `install.sh` and `examples/`. |
| [`Builder/`](Builder) | Builds the operating system. Contains the build steps, build settings and `assets/`. |
| [`Installer/`](Installer) | Writes a finished build without modifying the OS. Handles output formats, disk operations and the `partitions` and `output` settings. |
| [`Docs/`](Docs) | User documentation. |
| [`dev/`](dev/README.md) | Optional Docker Compose environment for building and testing VivienneOS. |

### Architecture

All three packages run directly as TypeScript on Node.js 24 or newer.
There's no compilation step. `execa` is the only external runtime
dependency.

The agent combines the default settings, your configuration and
command-line options. It creates and validates the output target, calls
`build(config)` and passes the resulting `BuildResult` to the installer.

```text
Agent
├── Builder    build(config) → BuildResult
└── Installer  createTarget(format) → .validate(), .write(result)
    └── Builder
```

Packages import each other by name through their `package.json` `exports`,
never by relative path:

- `@vivienneos/builder`
- `@vivienneos/builder/system`
- `@vivienneos/installer`

The installer uses the builder's `BuildResult` contract and shared system
helpers, but never its build steps. The helpers run commands, manage
mounts and share a cleanup list that Ctrl+C unwinds. They also provide
the chroot used to format ext4 partitions with the new system's tools.

Each package's `test/imports.test.ts` enforces these import rules.

### Build result

`build()` writes the build to `WORKDIR/build/`. The manifest describes
its contents. See `BuildManifest` in
[`Builder/src/build-result.ts`](Builder/src/build-result.ts).

With the default work directory, the layout is:

```text
work/build/
  manifest.json              Build metadata and relative paths
  grub.cfg                   Boot menu with a \${LIVE_UUID} placeholder
  live/vmlinuz
  live/initrd.img
  live/filesystem.squashfs   Compressed system image
  live/filesystem.packages
  EFI/BOOT/BOOTX64.EFI       Debian's signed shim
  EFI/BOOT/grubx64.efi       Debian's signed GRUB
work/rootfs/                 Unpacked system
```

The manifest records the schema, version, Debian suite and ISO, build
date, kernel, configuration hash and relative paths. Its `rootfs` entry
points to the unpacked system, whose tools format ext4 partitions for
`usb` and `img`.

The boot menu needs the UUID of the filesystem containing `live/`.
The builder leaves `${LIVE_UUID}` in `grub.cfg` so the output target can
fill it in.

After a successful run, the agent removes everything in the work
directory except the Debian ISO.

### Tests

From the repository root, run type checks and tests across all three
packages:

```bash
npm run typecheck
npm test
```

To test one package:

```bash
cd Builder && npm test
```

Tests use `node --test`. They don't require root or a real build.

They cover configuration merging and validation, command-line parsing,
`tar` and `zip` output using a mock build, `iso`, `usb` and `img`
validation, and package import boundaries.
