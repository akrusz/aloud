#!/usr/bin/env bash
set -euo pipefail

# ─────────────────────────────────────────────────
# Regenerate every committed icon raster from the SVG sources:
#
#   assets/app-icon.svg            rounded tile        (desktop)
#   assets/app-icon-ios.svg        full-bleed opaque   (iOS + store listings)
#   assets/app-icon-android-fg.svg adaptive foreground (transparent)
#   assets/app-icon-web.svg        the figure alone    (the app's favicon,
#                                                      the phones' launch screens)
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
render "$WEB" 512 "$ROOT/ts/ui/public/aloud.png"
ico "$WEB" "$ROOT/ts/ui/public/favicon.ico" 16 32 48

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
# 140 points across, the size of the loading orb that takes its place
# (.orb-kasina in app-base.css).
for scale in 1 2 3; do
    render "$WEB" $((140 * scale)) "$ROOT/ts/ios/App/App/Assets.xcassets/LaunchMark.imageset/launch-mark@${scale}x.png"
done
python3 "$SCRIPT_DIR/android-launch-mark.py" "$WEB" "$RES/drawable/launch_mark.xml"

echo "Done."
