# VivienneOS Builder

Builds **VivienneOS** from the official Debian 13 Live GNOME ISO: checks
the PC, gets Debian's ISO (reused from the work folder while it still
matches Debian's signed `SHA256SUMS`), customises it in a chroot, and
compresses it. It knows nothing about where the result ends up. It leaves
the finished system in `WORKDIR/build/`, described by `manifest.json`
(the `BuildResult` contract in `src/build-result.ts`), for the
[Installer](https://github.com/VivienneOS/Installer) to write out. Most
people want the [Agent](https://github.com/VivienneOS/Agent), which runs
both.

| | |
|---|---|
| `@vivienneos/builder` | `build()`, the build settings (load, merge, check), the grub.cfg template, the `BuildResult` contract |
| `@vivienneos/builder/system` | Host helpers the Installer shares: running commands, mounts, the clean-up list Ctrl+C unwinds, the chroot |
| `src/steps/` | One file per build step, numbered as on screen |
| `assets/` | Branding, GNOME defaults, scripts for the stick |
| `src/cli.ts` | A command line of its own, to build once and write the result out several times (`--help`) |

It imports no other VivienneOS package (`test/imports.test.ts` checks).

## Working on it

```bash
npm install
```

```bash
npm run typecheck
```

```bash
npm test
```

The tests need neither root nor a real build.
`test/fixtures/settings.json` is a copy of the Agent's default settings,
with paths into this repository: update it when the build settings
change.
