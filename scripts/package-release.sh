#!/usr/bin/env bash
# Package the committed project with its tested production frontend.
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
OUT="$(realpath -m "${1:-$ROOT}")"
mkdir -p "$OUT"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/release"
# Only committed sources are included. Local .env files, caches, credentials,
# and node_modules must never enter the archive.
git -C "$ROOT" archive --format=tar HEAD | tar -xf - -C "$work/release"
test -s "$ROOT/client/dist/index.html"
test -s "$ROOT/client/dist/version.json"
mkdir -p "$work/release/client/dist"
cp -a "$ROOT/client/dist/." "$work/release/client/dist/"
for file in sbom-server.cdx.json sbom-client.cdx.json; do
  test -s "$OUT/$file"
  cp "$OUT/$file" "$work/release/$file"
done
for required in package.json package-lock.json client/package.json client/package-lock.json server/package.json server/package-lock.json api/health.js client/api/health.js client/dist/index.html client/dist/version.json README.md SECURITY.md; do
  test -s "$work/release/$required"
done
if find "$work/release" \( -name node_modules -o -name .env -o -name '.env.local' -o -name .git \) -print -quit | grep -q .; then
  echo 'Refusing to package local dependencies or environment files' >&2
  exit 1
fi
(cd "$work/release" && zip -qr "$work/Buyo-Release.zip" .)
unzip -tq "$work/Buyo-Release.zip"
mv "$work/Buyo-Release.zip" "$OUT/Buyo-Release.zip"
(cd "$OUT" && sha256sum Buyo-Release.zip sbom-server.cdx.json sbom-client.cdx.json > checksums.sha256)
