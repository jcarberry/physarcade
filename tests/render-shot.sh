#!/bin/sh
# render-shot.sh out.png "scene=0&zoom=2,20,40" [WxH] : screenshot tests/render.html in headless Edge
D=$(cygpath -m "$(mktemp -d)"); P=$(cygpath -m "$(cd "$(dirname "$0")" && pwd)")
"/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --disable-gpu --hide-scrollbars --allow-file-access-from-files \
  $EDGE_ARGS --user-data-dir="$D" --window-size="${3:-980,770}" --screenshot="$(cygpath -m "$1")" "file:///$P/${4:-render.html}?$2" >/dev/null 2>&1
rm -rf "$D"
