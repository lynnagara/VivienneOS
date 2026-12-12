#!/bin/bash
# Example post-install script. It runs as root inside the new system during
# the build, after VivienneOS is set up, with internet and fresh package
# lists. Every stick built with it comes out this way.
# Don't install or remove kernels here.
set -euo pipefail

# Install a program and make it the default for a file type, e.g. open
# plain text files with GNOME Text Editor for every account.
apt-get install -y gnome-text-editor
mkdir -p /etc/xdg
cat > /etc/xdg/mimeapps.list <<'LIST'
[Default Applications]
text/plain=org.gnome.TextEditor.desktop
LIST

echo "post-install: done"
