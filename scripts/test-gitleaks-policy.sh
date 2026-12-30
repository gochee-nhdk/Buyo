#!/usr/bin/env bash
# Isolated controls: no real credential and no access to any service.
set -euo pipefail

scanner="$(realpath "${1:?usage: test-gitleaks-policy.sh /path/to/gitleaks}")"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# A fingerprint must contain a complete commit ID, path, rule and positive line.
# A path-only or wildcard exception would violate the policy.
python3 - "$root/.gitleaksignore" <<'PY'
import re, sys
from pathlib import Path
entries = [line.strip() for line in Path(sys.argv[1]).read_text().splitlines()
           if line.strip() and not line.lstrip().startswith('#')]
assert entries, "missing reviewed historical fingerprints"
assert len(set(entries)) == len(entries), "duplicate historical fingerprints"
assert all(re.fullmatch(r"[0-9a-f]{40}:[^:*?\[\]]+:[a-z0-9-]+:[1-9][0-9]*", entry)
           for entry in entries), "non-exact fingerprint is not allowed"
PY

cd "$work"
git init -q
git config user.name "Buyo CI Probe"
git config user.email probe@example.invalid
mkdir -p server/src/__tests__
fixture=server/src/__tests__/gitleaks-probe.test.js
echo '// intentionally clean' > "$fixture"
git add "$fixture"
git commit -qm clean

scan() {
  "$scanner" git --config "$root/.gitleaks.toml" --gitleaks-ignore-path "$1" \
    --ignore-gitleaks-allow --redact=100 --no-banner --exit-code 2 \
    --report-format json --report-path "$work/report.json" "$work" >"$work/scan.log" 2>&1
}
expect() {
  local expected="$1" ignore="$2" actual=0
  scan "$ignore" || actual=$?
  if [[ "$actual" != "$expected" ]]; then
    echo "Secret scan control failed (expected $expected, got $actual)" >&2
    tail -n 5 "$work/scan.log" >&2
    exit 1
  fi
}
write_probe() {
  # Generate a structurally valid provider-token shape from a public test seed.
  # It is not issued by any provider and is never printed or sent anywhere.
  python3 - "$fixture" "$1" <<'PY'
import hashlib, sys
from pathlib import Path
fake = "ghp_" + hashlib.sha256(sys.argv[2].encode()).hexdigest()[:36]
Path(sys.argv[1]).write_text("const example = '" + fake + "';\n")
PY
  git add "$fixture"
  git commit -qm synthetic-probe
}
expect 0 "$root/.gitleaksignore"
write_probe 'nonfunctional test only'
expect 2 "$root/.gitleaksignore"
python3 - "$work/report.json" "$work/.gitleaksignore" <<'PY'
import json, sys
from pathlib import Path
findings = json.loads(Path(sys.argv[1]).read_text())
assert any(item["RuleID"] == "github-pat" for item in findings), "expected token detector did not fire"
assert all(item["Secret"] == "REDACTED" for item in findings), "report contains unredacted values"
Path(sys.argv[2]).write_text("\n".join(item["Fingerprint"] for item in findings) + "\n")
PY
expect 0 "$work/.gitleaksignore"
write_probe 'nonfunctional replacement probe'
expect 2 "$work/.gitleaksignore"
printf '%s\n' 'Gitleaks policy controls passed (clean, detection, exact fingerprint, new commit rejection).'
