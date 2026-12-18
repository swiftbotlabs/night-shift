#!/bin/sh
# Belt and braces for a VM reboot: systemd (linger + enabled unit) already restarts the crew at boot.
# This @reboot cron fallback starts it if systemd --user did not come up. Starting twice is harmless:
# the supervisor refuses to run while another live supervisor holds the shift lock.
#   crontab: @reboot /data/nightshift/night-shift/deploy/reboot-recover.sh /data/nightshift/nightshift.env
set -eu
ENVFILE="${1:?usage: reboot-recover.sh /path/to/nightshift.env}"
sleep 30
if ! systemctl --user is-active --quiet nightshift.service; then
  systemctl --user start nightshift.service || {
    REPO="$(cd "$(dirname "$0")/.." && pwd)"
    set -a; . "$ENVFILE"; set +a
    nohup node --disable-warning=ExperimentalWarning "$REPO/src/cli.ts" start >> "$NIGHTSHIFT_HOME/logs/reboot-recover.out" 2>&1 &
  }
fi
