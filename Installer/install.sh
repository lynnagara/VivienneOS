#!/bin/bash
# A second address for VivienneOS's curl | bash script:
#
#   curl -fsSL https://raw.githubusercontent.com/seanpmaxwell/VivienneOS/main/Installer/install.sh | bash -s -- /dev/sdX
#
# The script itself lives in the Agent folder. This one downloads
# it over HTTPS from the same owner and branch, and runs it with the same
# arguments and input, so everything behaves exactly as with the main
# address:
#
#   curl -fsSL https://raw.githubusercontent.com/seanpmaxwell/VivienneOS/main/Agent/install.sh | bash -s -- ...
#
# Everything is in main(), which runs only once bash has read the whole
# script (it arrives on bash's input when piped).
set -euo pipefail

main() {
    local owner="${VIVIENNEOS_OWNER:-seanpmaxwell}"   # GitHub owner
    local branch="${VIVIENNEOS_BRANCH:-main}"
    local url="https://raw.githubusercontent.com/$owner/VivienneOS/$branch/Agent/install.sh"
    local script
    command -v curl > /dev/null || { echo '❌ Needs curl.' >&2; exit 1; }
    script=$(curl -fsSL --proto '=https' --tlsv1.2 "$url" < /dev/null) \
        || { echo "❌ Couldn't download $url" >&2; exit 1; }
    # Same environment (VIVIENNEOS_OWNER, VIVIENNEOS_BRANCH), same input,
    # same arguments.
    exec bash -c "$script" install.sh "$@"
}

main "$@"
