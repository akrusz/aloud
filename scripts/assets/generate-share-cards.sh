#!/usr/bin/env bash
set -euo pipefail

# ─────────────────────────────────────────────────
# Render the committed PNGs from the share/store SVG sources.
#
# Usage: scripts/assets/generate-share-cards.sh [site]
#        site  only the site's wordmark and card, docs/assets/wordmark.svg and
#              aloud-share.png, both from the app's wordmark.svg. release.sh
#              draws it this way at every release (share_cards_step,
#              scripts/lib/share-cards.sh). The rest is by hand: the
#              Play feature graphic and the Play video's thumbnail, and the
#              video cards, which still use Knewave and need it installed
#              (assets/fonts).
#
# Requires: rsvg-convert (librsvg).
# ─────────────────────────────────────────────────

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

ONLY="${1:-}"
case "$ONLY" in
    ''|site) ;;
    *) echo "Usage: $0 [site]"; exit 1 ;;
esac

command -v rsvg-convert &>/dev/null || { echo "Error: rsvg-convert not found (brew install librsvg)"; exit 1; }

render() {  # render <svg> <width> <png>
    rsvg-convert -w "$2" "$1" -o "$3"
    echo "→ $3"
}

WORDMARK="$ROOT/ts/ui/src/assets/wordmark.svg"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# The same, with the app's wordmark drawn into the SVG's <g id="wordmark"/>:
# centred at data-at, data-width wide, with a line outside its own outline of
# data-keyline's width (in the drawing's units, half of it showing) and colour.
render_marked() {
    python3 - "$WORDMARK" "$1" "$TMP/card.svg" <<'PY'
import re, sys
mark, card, out = sys.argv[1:]
mark, card = open(mark).read(), open(card).read()
x, y, w, h = map(float, re.search(r'viewBox="([^"]+)"', mark).group(1).split())
paths = re.findall(r"<path[^>]*/>", mark)
outline = re.search(r' d="[^"]+"', paths[0]).group(0)
slot = re.search(r'<g id="wordmark" data-at="(\S+) (\S+)" data-width="(\S+)" data-keyline="(\S+) (\S+)"/>', card)
assert slot, f"{sys.argv[2]} has lost its place for the wordmark"
cx, cy, width = map(float, slot.groups()[:3])
line, colour = slot.groups()[3:]
k = width / w
open(out, "w").write(card.replace(slot.group(0),
    f'<g transform="translate({cx - k * (x + w / 2):.1f} {cy - k * (y + h / 2):.1f}) scale({k:.4f})">'
    f'<path fill="{colour}" fill-rule="evenodd" stroke="{colour}" stroke-width="{line}" stroke-linejoin="round"{outline}/>'
    + "".join(paths) + "</g>"))
PY
    render "$TMP/card.svg" "$2" "$3"
}

cp "$WORDMARK" "$ROOT/docs/assets/wordmark.svg"
render_marked "$ROOT/assets/share-card.svg"        1200 "$ROOT/docs/assets/aloud-share.png"
[ "$ONLY" = site ] && exit 0
render_marked "$ROOT/assets/store/feature-graphic.svg" 1024 "$ROOT/assets/store/play-feature-graphic-1024x500.png"
render_marked "$ROOT/assets/store/video-thumbnail.svg" 1280 "$ROOT/assets/store/video-thumbnail-1280x720.png"
# And as a JPEG, for an upload form that turns the PNG down.
sips -s format jpeg -s formatOptions 95 "$ROOT/assets/store/video-thumbnail-1280x720.png" --out "$ROOT/assets/store/video-thumbnail-1280x720.jpg" >/dev/null
echo "→ $ROOT/assets/store/video-thumbnail-1280x720.jpg"

# fc-list matches the family itself: piped into grep -q, pipefail fails the pipe
# with SIGPIPE whenever grep stops early, and the font reads as missing.
if [ -z "$(fc-list Knewave 2>/dev/null)" ] && ! ls ~/Library/Fonts 2>/dev/null | grep -qi knewave; then
    echo "Error: Knewave not found locally (assets/fonts) - the video cards would render in a fallback face."
    exit 1
fi
render "$ROOT/assets/store/video-title-card.svg"   1080 "$ROOT/assets/store/video-title-card.png"
render "$ROOT/assets/store/video-end-card.svg"     1080 "$ROOT/assets/store/video-end-card.png"

echo "Done."
