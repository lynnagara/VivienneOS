#!/bin/bash
# VivienneOS, without cloning anything.
#
#   curl -fsSL https://raw.githubusercontent.com/VivienneOS/Agent/main/install.sh | bash -s -- [OPTIONS]
#
#   e.g.  ... | bash                                          vivienneos.tar here
#         ... | bash -s -- --format usb --device /dev/sdX     write a stick
#
# Downloads VivienneOS's three packages (the Agent, Builder and Installer
# repositories) over HTTPS, side by side, into a hidden temporary folder,
# runs the agent (Agent/src/cli.ts) with the arguments given after "--"
# (as root, through sudo, when it builds), then deletes the folder, also
# if it fails or is stopped with Ctrl+C.
#
# It runs from the folder you're in, so relative paths (--config, --iso,
# --output) work as usual, the output file lands here, and the build
# folder is ./work here: keep it to skip downloading Debian's ISO next
# time.
#
# Piped into bash, this script arrives on bash's input, so the installer
# reads your answers from the terminal (/dev/tty) instead. Everything is in
# main(), which runs only once bash has read the whole script.
set -euo pipefail

OWNER="${VIVIENNEOS_OWNER:-VivienneOS}"   # GitHub owner of the three repositories
BRANCH="${VIVIENNEOS_BRANCH:-main}"
# Side by side, with exactly these names: the Agent links to ../Builder and
# ../Installer, and its settings point at ../Builder/assets.
PACKAGES=(Builder Installer Agent)
AGENT=Agent/src/cli.ts   # in the temporary folder
NODE_MIN=24

fail() { echo "❌ $*" >&2; exit 1; }

main() {
    # ** Checks ** #
    [ "$(uname -m)" = x86_64 ] || fail "Needs a 64-bit x86 (amd64) PC; this is $(uname -m)."
    command -v curl > /dev/null || fail 'Needs curl.'
    command -v tar > /dev/null || fail 'Needs tar.'
    NODE=$(command -v node) || fail "Needs Node.js $NODE_MIN or newer: https://nodejs.org"
    NPM=$(command -v npm) || fail 'Needs npm (it comes with Node.js).'
    local major
    major=$("$NODE" -p 'process.versions.node.split(".")[0]' < /dev/null)
    [ "$major" -ge "$NODE_MIN" ] || fail "Needs Node.js $NODE_MIN or newer; this is $("$NODE" --version)."

    # Root only for building; --check-config, --print-config and --help
    # need neither root nor answers from you.
    local a building=1
    for a in "$@"; do
        case "$a" in --check-config|--print-config|-h|--help) building=0 ;; esac
    done
    SUDO=()
    [ "$building" -eq 0 ] || [ "$(id -u)" -eq 0 ] || SUDO=(sudo)

    # Where the installer reads your answers: the terminal, even when this
    # script itself came through a pipe.
    local input=/dev/stdin
    if [ ! -t 0 ]; then
        if { : < /dev/tty; } 2> /dev/null; then
            input=/dev/tty
        elif [ "$building" -eq 1 ]; then
            fail 'Needs a terminal, to ask you to confirm a stick before erasing it.'
        else
            input=/dev/null
        fi
    fi

    # ** Temporary folder, removed however this ends ** #
    START_DIR=$PWD
    TMP=$(mktemp -d "${TMPDIR:-/tmp}/.vivienneos-installer-XXXXXX")
    trap cleanup EXIT
    trap 'exit 130' INT TERM

    # ** Download: one tarball per package ** #
    echo "Downloading VivienneOS ($OWNER, $BRANCH) ..."
    local pkg url
    for pkg in "${PACKAGES[@]}"; do
        url="https://github.com/$OWNER/$pkg/archive/refs/heads/$BRANCH.tar.gz"
        mkdir "$TMP/$pkg"
        curl -fsSL --proto '=https' --tlsv1.2 "$url" < /dev/null \
            | tar -xz -C "$TMP/$pkg" --strip-components=1 \
            || fail "Couldn't download $url"
    done
    [ -f "$TMP/$AGENT" ] || fail "The Agent download doesn't contain $AGENT."
    # Each package's own dependencies (execa); the packages are linked.
    for pkg in "${PACKAGES[@]}"; do
        (cd "$TMP/$pkg" && "$NPM" ci --omit=dev --no-audit --no-fund --silent < /dev/null) \
            || fail "Couldn't install the $pkg package's dependencies (npm ci)."
    done

    # ** Run, from the folder you started in ** #
    cd "$START_DIR"
    local status=0
    "${SUDO[@]}" "$NODE" "$TMP/$AGENT" "$@" < "$input" || status=$?
    exit "$status"
}

cleanup() {
    cd "$START_DIR"
    rm -rf "$TMP"
}

main "$@"
