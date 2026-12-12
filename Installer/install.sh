#!/bin/bash
# The old address of VivienneOS's curl | bash script, kept working:
#
#   curl -fsSL https://raw.githubusercontent.com/VivienneOS/Installer/main/install.sh | bash -s -- /dev/sdX
#
# The script itself now lives in the Agent repository. This one downloads
# it over HTTPS from the same owner and branch, and runs it with the same
# arguments and input, so everything behaves exactly as with the new
# address:
#
#   curl -fsSL https://raw.githubusercontent.com/VivienneOS/Agent/main/install.sh | bash -s -- ...
#
# Everything is in main(), which runs only once bash has read the whole
# script (it arrives on bash's input when piped).
set -euo pipefail

main() {
    local owner="${VIVIENNEOS_OWNER:-VivienneOS}"   # GitHub owner
    local branch="${VIVIENNEOS_BRANCH:-main}"
    local url="https://raw.githubusercontent.com/$owner/Agent/$branch/install.sh"
    local script
    command -v curl > /dev/null || { echo '❌ Needs curl.' >&2; exit 1; }
    script=$(curl -fsSL --proto '=https' --tlsv1.2 "$url" < /dev/null) \
        || { echo "❌ Couldn't download $url" >&2; exit 1; }
    # Same environment (VIVIENNEOS_OWNER, VIVIENNEOS_BRANCH), same input,
    # same arguments.
    exec bash -c "$script" install.sh "$@"
}

main "$@"
