#!/bin/sh
# Install the crew as systemd --user services that survive logout and reboot.
#   deploy/install.sh /data/nightshift/nightshift.env
set -eu
ENVFILE="${1:?usage: install.sh /path/to/nightshift.env}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node)"
UNITS="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
mkdir -p "$UNITS"
for unit in nightshift.service nightshift-chaos.service; do
  sed -e "s|@NODE@|$NODE|g" -e "s|@REPO@|$REPO|g" -e "s|@ENVFILE@|$ENVFILE|g" "$REPO/deploy/$unit" > "$UNITS/$unit"
done
# Linger keeps user services running with nobody logged in, and starts them at boot (reboot recovery).
loginctl enable-linger "$(id -un)" || echo "warn: enable-linger failed; run: sudo loginctl enable-linger $(id -un)"
systemctl --user daemon-reload
echo "installed. start the night with:  deploy/start-night.sh $ENVFILE"
