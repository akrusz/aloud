#!/usr/bin/env bash
set -euo pipefail

# ─────────────────────────────────────────────────
# Regenerate every committed icon raster from the SVG sources:
#
#   assets/app-icon.svg            rounded tile        (desktop)
#   assets/app-icon-ios.svg        full-bleed opaque   (iOS + store listings)
#   assets/app-icon-android-fg.svg adaptive foreground (transparent)
#   assets/app-icon-web.svg        the figure alone    (the phones' launch screens,
#                                                      the app's loading mark, and
#                                                      on a dark tile, the favicon)
#
# The site's own favicon (docs/favicon.ico, docs/assets/aloud.png) is copied
# by hand from ts/ui/public/.
#
# Requires: rsvg-convert (librsvg), magick (ImageMagick), iconutil (macOS),
# and ts/node_modules for the Tauri CLI.
# ─────────────────────────────────────────────────

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

GROUND='#250e13'
TILE="$ROOT/assets/app-icon.svg"
FULL="$ROOT/assets/app-icon-ios.svg"
ANDROID_FG="$ROOT/assets/app-icon-android-fg.svg"
WEB="$ROOT/assets/app-icon-web.svg"

for tool in rsvg-convert magick iconutil; do
    command -v "$tool" &>/dev/null || { echo "Error: $tool not found (brew install librsvg imagemagick)"; exit 1; }
done

# magick stamps the time into a PNG, which would change the file on every run
NO_DATES=(-define png:exclude-chunks=date,time)

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# render <source> <pixels> <output>
render() { rsvg-convert -w "$2" -h "$2" "$1" -o "$3"; }

# ico <source> <output> <sizes...>
ico() {
    local src="$1" out="$2" pngs=()
    shift 2
    for size in "$@"; do
        render "$src" "$size" "$TMP/ico_$size.png"
        pngs+=("$TMP/ico_$size.png")
    done
    magick "${pngs[@]}" "$out"
}

echo "→ Tauri bundle set"
(cd "$ROOT/ts" && npx tauri icon --ios-color "$GROUND" "$TILE" >/dev/null)

echo "→ assets/aloud.png, assets/aloud.ico, assets/aloud.icns"
render "$TILE" 512 "$ROOT/assets/aloud.png"
ico "$TILE" "$ROOT/assets/aloud.ico" 16 32 48 64 128 256
"$SCRIPT_DIR/generate-icon.sh" >/dev/null
cp "$ROOT/assets/aloud.ico" "$ROOT/ts/src-tauri/icons/icon.ico"
cp "$ROOT/assets/aloud.icns" "$ROOT/ts/src-tauri/icons/icon.icns"

echo "→ The app's favicon"
# The figure on the dark ground, filling the frame but for one pixel in sixteen
# on the right and the bottom, where its tail is. The tile has the corners
# macOS gives the icon in the Dock and the app switcher: rounder than the rect in
# app-icon.svg, measured off the system's drawing of the installed app.
python3 - "$WEB" "$GROUND" "$TMP/tab.svg" <<'PY'
import re, sys
svg = open(sys.argv[1]).read()
x, y, size, _ = map(float, re.search(r'viewBox="([^"]+)"', svg).group(1).split())
size *= 16 / 15
tile = (
    f'<path transform="translate({x} {y}) scale({size / 824})" '
    'd="M0 268C0 78 78 0 268 0H556C746 0 824 78 824 268V556'
    'C824 746 746 824 556 824H268C78 824 0 746 0 556Z"'
)
figure = re.search(r"<g>.*</g>", svg, re.S).group(0)
open(sys.argv[3], "w").write(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x} {y} {size} {size}">'
    f'<clipPath id="tile">{tile}/></clipPath>'
    f'<g clip-path="url(#tile)">{tile} fill="{sys.argv[2]}"/>{figure}</g></svg>'
)
PY
render "$TMP/tab.svg" 512 "$ROOT/ts/ui/public/aloud.png"
ico "$TMP/tab.svg" "$ROOT/ts/ui/public/favicon.ico" 16 32 48

echo "→ assets/store/play-store-icon-512.png (Play listing; alpha rejected)"
render "$FULL" 512 "$TMP/play.png"
magick "$TMP/play.png" -background "$GROUND" -alpha remove -alpha off "${NO_DATES[@]}" "$ROOT/assets/store/play-store-icon-512.png"

echo "→ iOS app icon (Capacitor)"
render "$FULL" 1024 "$TMP/ios.png"
magick "$TMP/ios.png" -background "$GROUND" -alpha remove -alpha off "${NO_DATES[@]}" \
    "$ROOT/ts/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"

echo "→ Android launcher icons (Capacitor)"
RES="$ROOT/ts/android/app/src/main/res"
# foreground layer: 108dp adaptive canvas at each density
for entry in "mdpi 108" "hdpi 162" "xhdpi 216" "xxhdpi 324" "xxxhdpi 432"; do
    set -- $entry
    render "$ANDROID_FG" "$2" "$RES/mipmap-$1/ic_launcher_foreground.png"
done
# legacy (pre-API-26) launcher icons: the tile, and a circle-masked full-bleed
for entry in "mdpi 48" "hdpi 72" "xhdpi 96" "xxhdpi 144" "xxxhdpi 192"; do
    set -- $entry
    density="$1"; size="$2"; half=$((size / 2))
    render "$TILE" "$size" "$RES/mipmap-$density/ic_launcher.png"
    render "$FULL" "$size" "$TMP/round_$size.png"
    magick "$TMP/round_$size.png" \
        \( -size "${size}x${size}" xc:black -fill white -draw "circle $half,$half $half,0" -alpha copy \) \
        -compose CopyOpacity -composite "${NO_DATES[@]}" "$RES/mipmap-$density/ic_launcher_round.png"
done

echo "→ Phone launch screens"
# 140 points across, the size of the page's own loading mark that takes its
# place (#boot-mark in ui/src/style.css).
for scale in 1 2 3; do
    render "$WEB" $((140 * scale)) "$ROOT/ts/ios/App/App/Assets.xcassets/LaunchMark.imageset/launch-mark@${scale}x.png"
done
python3 "$SCRIPT_DIR/android-launch-mark.py" "$WEB" "$RES/drawable/launch_mark.xml"

echo "→ The app's loading mark, and the outline that ripples out of it"
python3 - "$WEB" "$ROOT/ts/ui/src/assets" <<'PY'
import re, sys
svg = open(sys.argv[1]).read()
size = float(re.search(r'viewBox="\S+ \S+ (\S+)', svg).group(1))
box = re.search(r'viewBox="[^"]+"', svg).group(0)
paths = re.findall(r"<path[^>]*/>", svg)
note = "<!-- Generated by scripts/assets/generate-app-icons.sh from assets/app-icon-web.svg. -->"
head = f'<svg xmlns="http://www.w3.org/2000/svg" {box}>{note}'
open(f"{sys.argv[2]}/boot-mark.svg", "w").write(head + "".join(paths) + "</svg>\n")
outline = re.search(r' d="([^"]+)"', paths[0]).group(1)
# Ten points of room on every side for the line's own width (#boot-mark's
# ::before and ::after in ui/src/style.css reach out as far).
px = size / 140
x, y, *_ = map(float, box[9:-1].split())
padded = f'viewBox="{x - 10 * px:.1f} {y - 10 * px:.1f} {size + 20 * px:.1f} {size + 20 * px:.1f}"'
open(f"{sys.argv[2]}/boot-ring.svg", "w").write(
    head.replace(box, padded)
    + "".join(
        f'<path fill="none" stroke="#e71f75" stroke-width="{w * px:.1f}" stroke-opacity="{o}" d="{outline}"/>'
        for w, o in ((7, 0.12), (3.5, 0.2), (1.3, 0.75))
    )
    + "</svg>\n"
)
PY

echo "Done."
