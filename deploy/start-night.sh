#!/bin/sh
# Start the official unattended shift: arm the chaos kills first, then start crew and chaos, then hands off.
#   deploy/start-night.sh /data/nightshift/nightshift.env [kills]
set -eu
ENVFILE="${1:?usage: start-night.sh /path/to/nightshift.env [kills]}"
KILLS="${2:-2}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
set -a; . "$ENVFILE"; set +a
node --disable-warning=ExperimentalWarning "$REPO/src/cli.ts" doctor
node --disable-warning=ExperimentalWarning "$REPO/src/cli.ts" chaos-arm "$KILLS"
systemctl --user enable --now nightshift.service
systemctl --user enable --now nightshift-chaos.service
echo "night started $(date -u +%FT%TZ). Do not touch it. Watch: tail -f $NIGHTSHIFT_HOME/logs/run-*.log"
