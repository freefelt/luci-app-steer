#!/usr/bin/env bash
# Сквозной тест удалённого доступа на одной машине, без сети наружу:
#   нода (Go, xsteer: хаб + пересылка WebSocket) ↔ steer xsteer-remote (C, нативно)
#   ↔ помощник SteerKA (ucode, подставной ubus с ACL пакета) и устройство (Node + WebCrypto, код PWA).
# Нужно: XSTEER_SRC — исходники xsteer (Go), XSREMOTE — бинарник tests/xsremote.sh из steer,
# UCODE (и при необходимости LD_LIBRARY_PATH) — ucode с модулями fs.
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
: "${XSTEER_SRC:?каталог исходников xsteer}" "${XSREMOTE:?бинарник xsremote из steer tests/xsremote.sh}" "${UCODE:=ucode}"
work=$(mktemp -d); trap 'rm -rf -- "$work"' EXIT
(cd "$repo/ui" && npx rolldown tests/remote-e2e/device.js --format esm --platform node --file "$work/device.mjs" >/dev/null)
ucode_bin=$(command -v "$UCODE")
cat > "$work/helper" <<SH
#!/bin/sh
export REMOTE_ACL='$repo/root/usr/share/rpcd/acl.d' REMOTE_JOURNAL="\$REMOTE_RUN/journal.jsonl"
exec '$ucode_bin' -L '$repo/root/usr/share/ucode' '$repo/ui/tests/remote-e2e/helper.uc'
SH
chmod +x "$work/helper"
cd "$XSTEER_SRC"
XSTEER_REMOTE_C="$XSREMOTE" XSTEER_REMOTE_HELPER="$work/helper" XSTEER_REMOTE_DEVICE="$work/device.mjs" \
    go test -count=1 -run TestRemoteEndToEnd -v ./hub
