#!/usr/bin/env bash
#
# Fingerprint reader fix for VivienneOS / Debian 13
# Goodix readers with USB IDs 27c6:5335, 27c6:5385 and 27c6:5395
#
# This script does everything in fingerprint-reader-fix.md in one go:
#
#   1. Installs the build packages that are missing, and remembers which ones
#      it added so it can remove them again at the end.
#   2. Downloads the Goodix driver and libfprint into
#      ~/Downloads/fingerprint-reader-fix/
#   3. Builds libfprint with the driver and installs it.
#   4. Removes the build packages it added in step 1 (and whatever they
#      pulled in), but never anything you had before or the reader needs.
#   5. Writes about.md and tells you what was left in Downloads.
#
# How to run it: as your normal admin account (NOT with sudo), in VivienneOS mode:
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/seanpmaxwell/VivienneOS/refs/heads/main/Docs/troubleshooting/fingerprint-reader-fix/script.sh)
#
# It is safe to run again: every step skips what is already done.

# Stop at the first error, treat unset variables as errors, and make a
# failure anywhere in a pipeline count as a failure of the whole pipeline.
set -euo pipefail

# Use plain byte order for sorting. Several steps compare sorted lists with
# `comm`, which only works if every list is sorted the same way.
export LC_ALL=C


# =============================================================================
#  Settings
# =============================================================================

# Where the sources, logs and bookkeeping files go.
DIR="$HOME/Downloads/fingerprint-reader-fix"

# The community Goodix driver. DRIVER_REF is the commit this script was
# tested with; run with DRIVER_REF=main in front of the command to get the
# newest version instead.
DRIVER_URL="https://github.com/AndyHazz/goodix53x5-libfprint.git"
DRIVER_REF="${DRIVER_REF:-4400977}"

# libfprint itself. The driver's patch is written for this exact version.
LIBFPRINT_URL="https://gitlab.freedesktop.org/libfprint/libfprint.git"
LIBFPRINT_REF="v1.94.10"

# USB IDs of the supported readers, as a regular expression for `lsusb`.
READER_IDS='27c6:(5335|5385|5395)'

# Only needed while building. Removed again at the end if this script
# installed them.
BUILD_PACKAGES=(
  git build-essential meson ninja-build pkg-config
  libglib2.0-dev libgusb-dev libopencv-dev libssl-dev libpixman-1-dev libgudev-1.0-dev
)

# Needed to actually use the reader. Always kept.
RUNTIME_PACKAGES=(fprintd libpam-fprintd)

# Bookkeeping files, so the clean-up in step 4 only removes what we added:
ADDED_LIST="$DIR/.packages-added-by-script"  # build packages this script installed
BEFORE_LIST="$DIR/.packages-before-script"   # every package installed before that

# libfprint build options: install over Debian's copy in /usr, build all the
# usual drivers, and skip the extras (udev files, docs, tests) we don't need.
MESON_OPTS=(
  --prefix=/usr
  -Ddrivers=default
  -Dudev_hwdb=disabled -Dudev_rules=disabled
  -Dintrospection=false -Dinstalled-tests=false -Ddoc=false
)


# =============================================================================
#  Helpers
# =============================================================================

# Coloured output: a step heading, a green tick, a plain indented note, and
# an error that ends the script.
step() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
ok()   { printf '    \033[32m✓\033[0m %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
die()  { printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

# If any command fails without its own error message, say where we stopped.
trap 'die "Stopped at line $LINENO. Nothing after this step was done; fix the problem and run the script again."' ERR

# Succeeds if the given package is fully installed.
installed() {
  [ "$(dpkg-query -W -f='${Status}' "$1" 2>/dev/null)" = "install ok installed" ]
}

# apt-get as root, without any interactive questions.
apt_get() {
  sudo DEBIAN_FRONTEND=noninteractive apt-get "$@"
}

# Print the names of the packages `apt-get remove <args>` would remove,
# sorted, without actually removing anything (-s = simulate).
would_remove() {
  apt-get -s remove "$@" | awk '/^Remv/ {print $2}' | sort -u
}

# Print each argument on its own line (handy for feeding arrays to comm/grep).
lines() {
  printf '%s\n' "$@"
}

# Check out a branch, tag or commit in a git folder, without the long
# "detached HEAD" explanation.
git_checkout() {
  git -C "$1" -c advice.detachedHead=false checkout -q "$2"
}


# =============================================================================
#  Before we start: is this the right machine and the right account?
# =============================================================================

[ "$(id -u)" -ne 0 ] \
  || die "Run this as your normal admin account, without sudo. It asks for your password when it needs it."
command -v apt-get > /dev/null || die "This script is for Debian-based systems (apt)."
command -v lsusb   > /dev/null || die "lsusb not found (package usbutils)."

reader=$(lsusb | grep -oE "$READER_IDS" | head -1) \
  || die "No Goodix 27c6:5335/5385/5395 fingerprint reader found. This fix is only for that reader."
ok "Found the Goodix fingerprint reader: $reader"

# Ask for the password once now, so later sudo calls don't interrupt the build.
sudo -v || die "This needs an account that can use sudo."
mkdir -p "$DIR"


# =============================================================================
#  1. Install the missing packages
# =============================================================================

step "1/5  Checking packages"

# Remember everything that is installed right now, so step 4 knows what was
# already here. If an earlier run installed packages but stopped before its
# clean-up (ADDED_LIST is not empty), keep that run's snapshot instead:
# it still describes the system as it was before this script touched it.
if [ ! -s "$ADDED_LIST" ]; then
  dpkg-query -W -f='${Status} ${Package}\n' \
    | awk '$3 == "installed" {print $4}' \
    | sort -u > "$BEFORE_LIST"
fi
touch "$ADDED_LIST"

# Find out which packages are missing.
missing=()
for p in "${BUILD_PACKAGES[@]}" "${RUNTIME_PACKAGES[@]}"; do
  if installed "$p"; then
    ok "$p (already installed)"
  else
    note "$p (will be installed)"
    missing+=("$p")
  fi
done

if [ ${#missing[@]} -eq 0 ]; then
  ok "Everything needed is already installed"
else
  apt_get update -q
  apt_get install -y --no-install-recommends "${missing[@]}"

  # Write down which BUILD packages we just added (the runtime packages are
  # never removed, so they're left out). comm -12 = lines in both lists.
  comm -12 <(lines "${missing[@]}" | sort) <(lines "${BUILD_PACKAGES[@]}" | sort) >> "$ADDED_LIST"
  sort -u -o "$ADDED_LIST" "$ADDED_LIST"

  ok "Installed: ${missing[*]}"
fi


# =============================================================================
#  2. Download the sources
# =============================================================================

step "2/5  Getting the sources into $DIR"

DRIVER_DIR="$DIR/goodix53x5-libfprint"
LIBFPRINT_DIR="$DIR/libfprint"

# The driver: download it once, at the tested commit.
if [ -d "$DRIVER_DIR/.git" ]; then
  ok "Driver already downloaded"
else
  git clone -q "$DRIVER_URL" "$DRIVER_DIR"
  git_checkout "$DRIVER_DIR" "$DRIVER_REF"
  ok "Driver downloaded ($DRIVER_REF)"
fi

# libfprint: download it once, then make sure it's at the right version.
if [ -d "$LIBFPRINT_DIR/.git" ]; then
  ok "libfprint already downloaded"
else
  git clone -q "$LIBFPRINT_URL" "$LIBFPRINT_DIR"
  ok "libfprint downloaded"
fi

current_tag=$(git -C "$LIBFPRINT_DIR" describe --tags --exact-match 2>/dev/null || true)
if [ "$current_tag" != "$LIBFPRINT_REF" ]; then
  git_checkout "$LIBFPRINT_DIR" "$LIBFPRINT_REF" \
    || die "Couldn't switch libfprint to $LIBFPRINT_REF. Delete $LIBFPRINT_DIR and run the script again."
fi
ok "libfprint is at $LIBFPRINT_REF"


# =============================================================================
#  3. Build and install libfprint with the driver
# =============================================================================

step "3/5  Building and installing libfprint with the Goodix driver"

# The driver's own install.sh copies its files into libfprint and patches it.
# If it can't patch something it prints "MANUAL" and asks for hand edits.
"$DRIVER_DIR/install.sh" "$LIBFPRINT_DIR" > "$DIR/driver-install.log" 2>&1
if grep -q "MANUAL" "$DIR/driver-install.log"; then
  cat "$DIR/driver-install.log"
  die "The driver couldn't be added to libfprint automatically (see above)."
fi
ok "Driver added to libfprint"

# Configure the build (or re-configure it, if an earlier run already did).
cd "$LIBFPRINT_DIR"
if [ -d builddir ]; then
  meson setup --reconfigure builddir "${MESON_OPTS[@]}" > "$DIR/build.log" 2>&1
else
  meson setup builddir "${MESON_OPTS[@]}" > "$DIR/build.log" 2>&1
fi
grep -q goodix53x5 builddir/meson-logs/meson-log.txt \
  || die "goodix53x5 isn't in the driver list. See $DIR/build.log"

# Compile.
note "Compiling (a minute or two)..."
ninja -C builddir >> "$DIR/build.log" 2>&1 || die "Build failed. See $DIR/build.log"
ok "Built"

# Install over Debian's libfprint, and hold Debian's package so a system
# update doesn't put the old, driverless version back.
sudo ninja -C builddir install >> "$DIR/build.log" 2>&1
sudo apt-mark hold libfprint-2-2 > /dev/null
ok "Installed, and Debian's libfprint-2-2 held so updates don't replace it"

# The new libfprint links against libraries that came in with the build
# packages (OpenCV, for example). apt thinks nothing needs them, so it would
# remove them in step 4 or in a later autoremove. Find which packages own
# those libraries, and mark the ones apt calls "automatic" as wanted.
LIB=$(find /usr/lib -name 'libfprint-2.so.2' -print -quit)
[ -n "$LIB" ] || die "Can't find the installed libfprint-2.so.2. See $DIR/build.log"
ldd_out=$(ldd "$LIB")

mapfile -t libpkgs < <(
  awk '/=>/ {print $3}' <<< "$ldd_out" | while read -r f; do
    # Ask dpkg who owns the file (by its real path first, then as linked).
    dpkg -S "$(readlink -f "$f")" 2>/dev/null || dpkg -S "$f" 2>/dev/null || true
  done | cut -d: -f1 | sort -u   # "package:arch: /path" -> "package"
)
mapfile -t auto < <(comm -12 <(lines "${libpkgs[@]}") <(apt-mark showauto | sort -u))
if [ ${#auto[@]} -gt 0 ]; then
  sudo apt-mark manual "${auto[@]}" > /dev/null
fi
ok "Marked the driver's libraries as wanted (${#auto[@]} packages)"

if grep -q 'not found' <<< "$ldd_out"; then
  die "The new libfprint is missing libraries: $(grep 'not found' <<< "$ldd_out")"
fi

# Restart fprintd so it loads the new libfprint, then check it sees the reader.
sudo systemctl restart fprintd
fprintd_out=$(fprintd-list "$USER" 2>&1 || true)
if grep -q Goodix <<< "$fprintd_out"; then
  ok "fprintd sees the reader: $(grep -o 'Goodix[^.]*' <<< "$fprintd_out" | head -1)"
else
  die "fprintd doesn't see the reader yet. Output: $(tail -2 <<< "$fprintd_out")"
fi


# =============================================================================
#  4. Remove the build packages this script installed
# =============================================================================

step "4/5  Removing the build packages this script installed"

# The build packages we added, minus any that have since been removed.
added=()
while read -r p; do
  if [ -n "$p" ] && installed "$p"; then added+=("$p"); fi
done < "$ADDED_LIST"

if [ ${#added[@]} -eq 0 ]; then
  ok "Nothing to remove: every build package was already installed before"
else
  # What apt would remove along with them (their now-unused dependencies),
  # limited to packages that weren't on the system before this script ran.
  # comm -23 = lines only in the first list.
  mapfile -t remove < <(comm -23 <(would_remove --autoremove "${added[@]}") "$BEFORE_LIST")

  if [ ${#remove[@]} -eq 0 ]; then
    ok "Nothing to remove: all of it was already installed before"
  else
    # Double-check what removing exactly that list would take with it.
    # It must not touch anything you had before, fprintd and its PAM module,
    # libfprint, or any package the new libfprint needs (found in step 3).
    protected=(fprintd libpam-fprintd libfprint-2-2 "${libpkgs[@]}")
    mapfile -t conflicts < <(
      comm -12 <(would_remove "${remove[@]}") <(cat "$BEFORE_LIST" <(lines "${protected[@]}") | sort -u)
    )

    if [ ${#conflicts[@]} -gt 0 ]; then
      note "Removing them would also remove packages you had before or that the reader needs:"
      note "  ${conflicts[*]}"
      note "So nothing was removed. The fingerprint reader works; the build packages just stay installed."
    else
      apt_get remove -y "${remove[@]}" > "$DIR/cleanup.log" 2>&1
      : > "$ADDED_LIST"   # empty the list: nothing of ours is left to remove
      ok "Removed ${#remove[@]} packages (the build packages this script added, and what they pulled in)"
    fi
  fi
fi


# =============================================================================
#  5. Write about.md and finish
# =============================================================================

step "5/5  Done"

# A short note next to the sources, explaining what they are.
cat > "$DIR/about.md" <<'EOF'
# Fingerprint reader (Goodix 27c6:5395)

Some Dell laptops have a Goodix fingerprint reader that Debian doesn't support: the Dell XPS 15 7590 and 9570, XPS 15 9575, XPS 13 7390 2-in-1 and XPS 13 9305. GNOME shows no Fingerprint Login option, and `fprintd-list "$USER"` finds no devices.

This page adds a community driver to libfprint (the library behind fprintd). It was tested on a Dell XPS 15 7590 running VivienneOS.

It isn't in the installer on purpose: the driver is third-party code (it runs inside fprintd as root and handles the sensor's encryption), not reviewed by Debian or the libfprint project, and building it needs about 1 GB of build packages.
EOF
ok "Wrote $DIR/about.md"

cat <<EOF

The fingerprint reader is ready. Enrol a finger in
  Settings > System > Users > Fingerprint Login
then lock the screen (Super+L) and touch the sensor to test it.

Two source folders are in $DIR:
  goodix53x5-libfprint   the Goodix driver
  libfprint              libfprint with the driver built in
The reader doesn't need them any more, so you can delete them:
  rm -rf "$DIR"
Keep them if you want to update the driver later: running this script
again reuses them and only downloads what's missing.
EOF
