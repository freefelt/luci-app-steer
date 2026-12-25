#!/usr/bin/env bash
# Оболочка «SteerKA снаружи» для ноды xsteer (XNODE_REMOTE_WEB): та же сборка панели, что в пакете,
# и страница /r/ без встроенных скриптов (CSP ноды). На роутер не ставится.
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd)
out=${1:?каталог вывода}
mkdir -p "$out"
(cd "$repo/ui" && npx vite build --outDir "$out/.build" --emptyOutDir >/dev/null)
cp "$out/.build/app.js" "$out/.build/app.css" "$out/"
rm -rf "$out/.build"
cp "$repo"/remote-web/* "$out/"
cp "$repo"/htdocs/mobile/icon-*.png "$out/"
# Запасной декодер QR — отдельным файлом: в пакет роутера он не попадает.
cp "$repo/ui/node_modules/jsqr/dist/jsQR.js" "$out/jsqr.js"
cp "$repo/ui/node_modules/jsqr/LICENSE" "$out/jsqr-LICENSE.txt"
asset_version=$(cat "$out/app.js" "$out/app.css" | sha256sum | cut -c1-12)
sed -i "s/@STEER_ASSET_VERSION@/$asset_version/g" "$out/index.html" "$out/boot.js" "$out/sw.js"
echo "$out"
