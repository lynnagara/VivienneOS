# VivienneOS Installer

Takes a finished **VivienneOS** build (a folder with `manifest.json`, made
by the [Builder](https://github.com/VivienneOS/Builder)) and writes it out
in one format: `tar`, `iso`, `usb`, `img` or `zip`. It never changes
what's inside the system. Most people want the
[Agent](https://github.com/VivienneOS/Agent), which builds and installs in
one go.

The old `curl | bash` address still works: `install.sh` here fetches and
runs the Agent's script with the same arguments.

```bash
curl -fsSL https://raw.githubusercontent.com/VivienneOS/Installer/main/install.sh | bash -s -- /dev/sdX
```

| | |
|---|---|
| `src/targets/` | One file per output format, each with `validate()` and `write(result)` |
| `src/lib/disk.ts`, `src/lib/stick.ts` | Finding, checking and writing the stick |
| `src/config.ts` | The `partitions` and `output` settings |
| `src/cli.ts` | A command line of its own, to write a build out (`--help`) |

It uses only the Builder's `BuildResult` contract and its shared host
helpers (`@vivienneos/builder/system`), never the build steps
(`test/imports.test.ts` checks).

## Working on it

This package needs Builder **next to it, with that folder name**: it
depends on `file:../Builder`. Run `npm install` in Builder first, then
here.

```bash
npm run typecheck
```

```bash
npm test
```
