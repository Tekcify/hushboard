#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/publish-cdn.sh <tag> [--dir DIR] [--github-feed] [--dry-run]

Copies a published GitHub release to the Tekcify CDN and points the update
feed at it:

  hushboard/<version>/<file>   every installer and update file (immutable)
  hushboard/<stable name>      latest stable installers (stable releases only)
  hushboard/latest.json        the in-app update feed, uploaded last

--dir DIR      use files already downloaded to DIR instead of the release
--github-feed  also replace latest.json on the rolling "updater" release
--dry-run      print what would be uploaded, upload nothing

R2 settings come from the environment or from the file in HUSHBOARD_R2_ENV:
R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET and
optionally R2_PUBLIC_DOMAIN (default cdn.tekcify.com).
EOF
}

TAG=""
DIR=""
GITHUB_FEED=0
DRY_RUN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift ;;
    --github-feed) GITHUB_FEED=1 ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help) usage; exit 0 ;;
    -*) usage >&2; exit 2 ;;
    *) TAG="$1" ;;
  esac
  shift
done
[ -n "$TAG" ] || { usage >&2; exit 2; }
for tool in minisign codesign hdiutil spctl python3; do
  command -v "$tool" >/dev/null 2>&1 || { echo "$tool is required (run this on a Mac with minisign installed)." >&2; exit 1; }
done
[ "$TAG" != "updater" ] || { echo "The updater release is the feed, not a version." >&2; exit 2; }

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPO="${HUSHBOARD_REPO:-tekcify/hushboard}"
TEAM_ID="${HUSHBOARD_TEAM_ID:-44969WH79Y}"
VERSION="${TAG#v}"
STABLE=1
case "$VERSION" in *-*) STABLE=0 ;; esac

if [ -n "${HUSHBOARD_R2_ENV:-}" ]; then
  while IFS='=' read -r key value; do
    value="${value%\"}"; value="${value#\"}"
    export "$key=$value"
  done < <(grep -E '^R2_(ACCOUNT_ID|ACCESS_KEY_ID|SECRET_ACCESS_KEY|BUCKET|PUBLIC_DOMAIN)=' "$HUSHBOARD_R2_ENV")
fi
R2_PUBLIC_DOMAIN="${R2_PUBLIC_DOMAIN:-cdn.tekcify.com}"
BASE="https://$R2_PUBLIC_DOMAIN/hushboard"

if [ "$DRY_RUN" = 0 ]; then
  for key in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET; do
    [ -n "${!key:-}" ] || { echo "$key is not set." >&2; exit 1; }
  done
  export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" AWS_DEFAULT_REGION=auto
  ENDPOINT="https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com"
fi

if [ -z "$DIR" ]; then
  if [ "$(gh release view "$TAG" --repo "$REPO" --json isDraft --jq .isDraft)" = "true" ]; then
    echo "$TAG is still a draft. Publish it first; drafts are never offered to users." >&2
    exit 1
  fi
  DIR=$(mktemp -d)
  DIR_TMP="$DIR"
  trap 'rm -rf "$DIR_TMP"' EXIT
  gh release download "$TAG" --repo "$REPO" --dir "$DIR" --pattern '*'
fi

for required in latest.json SHA256SUMS.txt; do
  [ -f "$DIR/$required" ] || { echo "$TAG has no $required." >&2; exit 1; }
done

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$@"; else shasum -a 256 "$@"; fi
}
(cd "$DIR" && sha256 -c SHA256SUMS.txt)

WORK=$(mktemp -d)
trap 'rm -rf "$WORK" ${DIR_TMP:+"$DIR_TMP"}' EXIT
grep -v '  latest\.json$' "$DIR/SHA256SUMS.txt" > "$WORK/SHA256SUMS.txt"

python3 - "$DIR/latest.json" "$WORK/latest.json" "$VERSION" "$BASE/$VERSION" "$DIR" "${HUSHBOARD_TAURI_CONF:-$ROOT/src-tauri/tauri.conf.json}" "$WORK" <<'PY'
import base64, json, os, subprocess, sys
from urllib.parse import unquote, urlparse

src, dst, version, base, folder, conf, work = sys.argv[1:]
pubkey = os.path.join(work, "updater.pub")
with open(pubkey, "w") as f:
    f.write(base64.b64decode(json.load(open(conf))["plugins"]["updater"]["pubkey"]).decode())
manifest = json.load(open(src))
if manifest.get("version", "").lstrip("v") != version:
    sys.exit(f"latest.json is for {manifest.get('version')}, not {version}")
platforms = manifest.get("platforms") or {}
if not platforms:
    sys.exit("latest.json lists no platforms")
for target, entry in platforms.items():
    name = unquote(os.path.basename(urlparse(entry["url"]).path))
    if not os.path.isfile(os.path.join(folder, name)):
        sys.exit(f"{target} points at {name}, which is not in the release")
    if not entry.get("signature"):
        sys.exit(f"{target} has no signature")
    sig = os.path.join(work, "update.minisig")
    with open(sig, "w") as f:
        f.write(base64.b64decode(entry["signature"]).decode())
    check = subprocess.run(["minisign", "-Vqm", os.path.join(folder, name), "-p", pubkey, "-x", sig])
    if check.returncode != 0:
        sys.exit(f"{target}: the signature in latest.json does not match {name}")
    entry["url"] = f"{base}/{name}"
json.dump(manifest, open(dst, "w"), indent=2)
PY

check_mac_app() {
  local app="$1" what="$2" team
  team=$(codesign -dv "$app" 2>&1 | sed -n 's/^TeamIdentifier=//p')
  if [ "$team" != "$TEAM_ID" ] || ! codesign --verify --deep --strict "$app" 2>/dev/null; then
    echo "$what is not signed by team $TEAM_ID (found: ${team:-none}). Replace it with the notarized build first." >&2
    exit 1
  fi
  spctl -a -t exec "$app" 2>/dev/null || { echo "$what is not notarized." >&2; exit 1; }
  echo "$what: signed by $TEAM_ID and notarized"
}

for dmg in "$DIR"/*.dmg; do
  [ -e "$dmg" ] || continue
  mnt="$WORK/mnt"
  mkdir -p "$mnt"
  hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$dmg" >/dev/null
  if [ -d "$mnt/Hushboard.app" ]; then status=0; (check_mac_app "$mnt/Hushboard.app" "$(basename "$dmg")") || status=$?; else status=1; echo "$(basename "$dmg") has no Hushboard.app" >&2; fi
  hdiutil detach "$mnt" >/dev/null
  [ "$status" = 0 ] || exit 1
done
for tarball in "$DIR"/*.app.tar.gz; do
  [ -e "$tarball" ] || continue
  rm -rf "$WORK/app" && mkdir -p "$WORK/app"
  tar -xzf "$tarball" -C "$WORK/app"
  check_mac_app "$WORK/app/Hushboard.app" "$(basename "$tarball")"
done

content_type() {
  case "$1" in
    *.dmg) echo "application/x-apple-diskimage" ;;
    *.exe) echo "application/vnd.microsoft.portable-executable" ;;
    *.tar.gz) echo "application/gzip" ;;
    *.deb) echo "application/vnd.debian.binary-package" ;;
    *.rpm) echo "application/x-rpm" ;;
    *.json) echo "application/json" ;;
    *.txt|*.sig) echo "text/plain; charset=utf-8" ;;
    *) echo "application/octet-stream" ;;
  esac
}

stable_name() {
  case "$1" in
    *_universal.dmg) echo "Hushboard.dmg" ;;
    *_x64-setup.exe) echo "Hushboard-x64-setup.exe" ;;
    *_amd64.AppImage) echo "Hushboard-amd64.AppImage" ;;
    *_amd64.deb) echo "Hushboard-amd64.deb" ;;
    *.x86_64.rpm) echo "Hushboard.x86_64.rpm" ;;
    SHA256SUMS.txt) echo "SHA256SUMS.txt" ;;
  esac
}

put() {
  local file="$1" key="$2" cache="$3" disposition
  case "$key" in *.txt|*.json|*.sig) disposition="inline" ;; *) disposition="attachment" ;; esac
  if [ "$DRY_RUN" = 1 ]; then
    echo "would upload $(basename "$file") -> $BASE/${key#hushboard/} ($cache)"
    return
  fi
  aws s3 cp "$file" "s3://$R2_BUCKET/$key" --endpoint-url "$ENDPOINT" \
    --content-type "$(content_type "$key")" --cache-control "$cache" \
    --content-disposition "$disposition; filename=\"$(basename "$key")\"" --only-show-errors
  echo "$BASE/${key#hushboard/}"
}

for f in "$DIR"/*; do
  name=$(basename "$f")
  [ "$name" = "latest.json" ] && continue
  [ "$name" = "SHA256SUMS.txt" ] && f="$WORK/SHA256SUMS.txt"
  put "$f" "hushboard/$VERSION/$name" "public, max-age=31536000, immutable"
done

if [ "$STABLE" = 1 ]; then
  for f in "$DIR"/*; do
    name=$(basename "$f")
    alias=$(stable_name "$name")
    [ -n "$alias" ] || continue
    [ "$name" = "SHA256SUMS.txt" ] && f="$WORK/SHA256SUMS.txt"
    put "$f" "hushboard/$alias" "public, max-age=300"
  done
fi

if [ "$DRY_RUN" = 0 ]; then
  for url in $(python3 -c 'import json,sys; print("\n".join(sorted({p["url"] for p in json.load(open(sys.argv[1]))["platforms"].values()})))' "$WORK/latest.json"); do
    code=$(curl -s -o /dev/null -I -w '%{http_code}' "$url")
    [ "$code" = 200 ] || { echo "$url answered $code, so the feed was not changed." >&2; exit 1; }
  done
fi

cat "$WORK/latest.json"; echo
put "$WORK/latest.json" "hushboard/latest.json" "public, max-age=60"

if [ "$GITHUB_FEED" = 1 ]; then
  if [ "$DRY_RUN" = 1 ]; then
    echo "would replace latest.json on the updater release of $REPO"
  else
    if ! gh release view updater --repo "$REPO" >/dev/null 2>&1; then
      gh release create updater --repo "$REPO" --prerelease \
        --title "Update feed (used by the app)" \
        --notes "Holds latest.json for Hushboard's in-app updater. Downloads are on cdn.tekcify.com/hushboard."
    fi
    gh release upload updater "$WORK/latest.json" --repo "$REPO" --clobber
    echo "The updater release now points at $TAG on the CDN."
  fi
fi
