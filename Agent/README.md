# VivienneOS Agent

The command you run to build **VivienneOS**, a customised Debian Live GNOME
system, and write it out as a tar file, an ISO, a zip, a disk image or a
USB stick. It reads the settings, checks the PC, confirms the target, then
runs the [Builder](https://github.com/VivienneOS/Builder) and the
[Installer](https://github.com/VivienneOS/Installer). The user guide is in
[Docs](https://github.com/VivienneOS/Docs/blob/main/Installer.md).

```bash
curl -fsSL https://raw.githubusercontent.com/VivienneOS/Agent/main/install.sh | bash -s -- --format usb --device /dev/sdX
```

Without arguments that builds `vivienneos.tar` in the current folder.
`install.sh` downloads Agent, Builder and Installer into a hidden temporary
folder, runs this agent there with the arguments after `--`, and deletes
the folder afterwards.

| | |
|---|---|
| `src/cli.ts` | The command line (`--help` lists the options) |
| `vivienneos.json` | The default settings; yours, given with `--config`, change them |
| `examples/` | A settings file, an overlay folder and a post-install script |
| `install.sh` | The `curl \| bash` script |

## Working on it

This package needs Builder and Installer **next to it, with those folder
names**: it depends on `file:../Builder` and `file:../Installer`, and
`vivienneos.json` points at `../Builder/assets`. The parent repository,
which holds all three and Docs as submodules, sets that up (`npm run
setup` there). By hand: run `npm install` in Builder, then Installer,
then here.

```bash
npm run typecheck
```

```bash
npm test
```
