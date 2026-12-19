#!/bin/sh
# Regenerate a finished night's morning report from its saved state with the crew's current report generator.
# Reads the run folder (never writes into it, except the one output file named below) and the patient's git repo.
#   bin/regenerate-morning-report.sh <run-folder> <generator-commit> <patient-git-dir> <code-url> <code-rev> <sonar-project-key> <out-file>
# Example (the axios night):
#   bin/regenerate-morning-report.sh runs/night-20261219-0400 <commit> /path/to/patient.git \
#     'https://github.com/axios/axios/blob/{rev}/{file}#L{line}' d0b4227ce75fd93ff069aecda4b45361db4371cb \
#     swiftbotlabs_axios-night-shift runs/night-20261219-0400/morning-report-regenerated.md
set -eu
RUN="$(realpath -e "${1:?run folder}")"; COMMIT="${2:?generator commit}"; PATIENT_GIT="$(realpath -e "${3:?patient git dir}")"
CODE_URL="${4:?code url template}"; CODE_REV="${5:?code rev}"; PROJECT="${6:?sonar project key}"; OUT="${7:?out file}"
SHIFT="$(basename "$RUN")"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
case "$SHIFT" in night-[0-9]*-[0-9]*) ;; *) echo "not a run folder: $RUN" >&2; exit 2 ;; esac
[ -f "$RUN/state/shift.json" ] && [ -f "$RUN/$SHIFT.jsonl" ] && [ -d "$RUN/tirion" ] || { echo "missing saved state, run log or tirion/ in $RUN" >&2; exit 2; }
[ ! -L "$OUT" ] || { echo "refusing: $OUT is a symlink" >&2; exit 2; }
SHA="$(git -C "$REPO" rev-parse --verify "$COMMIT^{commit}")"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/regen-$SHIFT.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
# The generator exactly as committed, in a clean clone (no work-tree changes), with the repo's own dependencies.
git clone -q --no-hardlinks "$REPO" "$WORK/crew"
git -C "$WORK/crew" checkout -q --detach "$SHA"
ln -s "$REPO/node_modules" "$WORK/crew/node_modules"
# A run home holding copies of the saved state, the run log and the Tirion sessions (the originals are only read).
mkdir -p "$WORK/home/logs" "$WORK/home/evidence" "$WORK/home/reports"
cp -a "$RUN/state" "$WORK/home/state"
cp -a "$RUN/$SHIFT.jsonl" "$WORK/home/logs/run-$SHIFT.jsonl"
cp -a "$RUN/tirion" "$WORK/home/evidence/tirion"
git clone -q --no-hardlinks "$PATIENT_GIT" "$WORK/patient"
before="$(cd "$RUN" && sha256sum -c SHA256SUMS.txt --quiet && echo ok)"
# NODE_OPTIONS is passed through for a Node build without TypeScript type stripping (a local .ts loader).
env -i PATH=/usr/bin:/bin HOME="$WORK" NODE_OPTIONS="${NODE_OPTIONS:-}" NIGHTSHIFT_MODE=live NIGHTSHIFT_HOME="$WORK/home" NIGHTSHIFT_PATIENT_DIR="$WORK/patient" \
  SONAR_PROJECT_KEY="$PROJECT" SONAR_ORGANIZATION=swiftbotlabs SONAR_HOST_URL=https://sonarcloud.io \
  NIGHTSHIFT_CODE_URL="$CODE_URL" NIGHTSHIFT_CODE_REV="$CODE_REV" GIT_BIN=/usr/bin/git \
  node --disable-warning=ExperimentalWarning "$WORK/crew/src/cli.ts" report >/dev/null
GEN="$WORK/home/reports/morning-$SHIFT.md"
[ -s "$GEN" ] || { echo "the generator wrote no report" >&2; exit 1; }
# The header below says only "Needs you" and the end time on the Shift line differ from the raw report, and that
# the regenerated end time is the saved finishedAt: check all three, fail otherwise.
python3 -I - "$RUN/morning-$SHIFT.md" "$GEN" "$RUN/state/shift.json" <<'PY'
import json, re, sys
def split(path):
    text = open(path, encoding="utf-8").read()
    head, sep, rest = text.partition("## Needs you\n")
    if not sep:
        sys.exit(f"no Needs you section in {path}")
    rest = rest[rest.find("\n## "):]
    shift = re.search(r"^- Shift: (\S+) -> (\S+)$", head, re.M)
    if not shift:
        sys.exit(f"no Shift line in {path}")
    return head.replace(shift.group(0), "- Shift: <times>") + rest, shift.group(1), shift.group(2)
raw, raw_start, raw_end = split(sys.argv[1])
gen, gen_start, gen_end = split(sys.argv[2])
saved = json.load(open(sys.argv[3], encoding="utf-8"))
if raw != gen:
    sys.exit("the regenerated report differs from the raw one outside Needs you and the Shift line")
if raw_start != gen_start or gen_end != saved.get("finishedAt"):
    sys.exit("the Shift line differs in an unexpected way")
print(f"Shift end: raw {raw_end}, regenerated {gen_end} (saved finishedAt)", file=sys.stderr)
PY
after="$(cd "$RUN" && sha256sum -c SHA256SUMS.txt --quiet && echo ok)"
[ "$before" = ok ] && [ "$after" = ok ] || { echo "raw files changed?" >&2; exit 1; }
{
  echo "> **Regenerated, not the raw morning report.** Regenerated on $(date -u +%Y-%m-%d) from this run's saved state"
  echo "> (\`state/\`, \`$SHIFT.jsonl\`, \`tirion/\`) by the report generator of crew commit \`$(echo "$SHA" | cut -c1-7)\`, with"
  echo "> \`bin/regenerate-morning-report.sh\`. The raw original, written by the crew at the end of the night, is unchanged at"
  echo "> [\`morning-$SHIFT.md\`](morning-$SHIFT.md) (SHA-256 in \`SHA256SUMS.txt\`). Two things differ: the"
  echo "> \"Needs you\" section, and the end time on the Shift line (the crew wrote the raw report a few milliseconds before it"
  echo "> saved \`finishedAt\` in \`state/shift.json\`, so the raw report has the clock time and this one has the saved time)."
  echo "> The flagged lines were read from the patient's git history at the scanned commit; each link goes to the line"
  echo "> with the same text at \`$(echo "$CODE_REV" | cut -c1-7)\` ($(echo "$CODE_URL" | sed 's|/blob/.*||'))."
  echo
  cat "$GEN"
} > "$OUT.tmp"
mv "$OUT.tmp" "$OUT"
echo "wrote $OUT"
