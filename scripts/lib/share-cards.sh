# The site's link-preview cards (docs/assets/*-share.png), redrawn by
# release.sh at every release and committed alone, without asking, when their
# bytes changed. One that cannot be drawn (no Chrome, no rsvg-convert, a page
# that changed shape) is shown and skipped, and nothing here ever fails the
# release. This relies on the renderers being byte-stable from run to run, as
# all of them are: one that is not would commit its card at every release. To
# look at a card before then, run its script by hand. Sourced from the repo
# root; ts/tests/share-cards-sh.test.ts runs it against stand-in renderers.
# bash 3.2 (macOS).

# card|how it is drawn
SHARE_CARDS='docs/assets/aloud-evals-share.png|node scripts/assets/evals-share-card.mjs
docs/assets/aloud-how-to-share.png|node scripts/assets/page-share-card.mjs how-to
docs/assets/aloud-tips-share.png|node scripts/assets/page-share-card.mjs tips
docs/assets/aloud-voice-commands-share.png|node scripts/assets/page-share-card.mjs voice-commands
docs/assets/aloud-share.png|bash scripts/assets/generate-share-cards.sh site'

# In release.sh, after the evals page step (a rebuilt page redraws its card)
# and ahead of the pre-release check.
share_cards_step() {
    local card draw before after out changed=""
    while IFS='|' read -r card draw; do
        before=$(git hash-object -- "$card" 2>/dev/null || true)
        # </dev/null: a renderer reading stdin would eat the rest of the list.
        if ! out=$($draw </dev/null 2>&1); then
            echo ""
            printf '%s\n' "$out" | sed 's/^/  /'
            echo "  The share card $card could not be redrawn (above); carrying on."
            continue
        fi
        after=$(git hash-object -- "$card" 2>/dev/null || true)
        [ -n "$after" ] || continue
        # A card never committed goes in even when drawn the same: the check
        # for a clean tree ignores untracked files, so it would ship without it.
        if [ "$after" != "$before" ] || ! git cat-file -e "HEAD:$card" 2>/dev/null; then
            changed="$changed $card"
        fi
    done <<EOF
$SHARE_CARDS
EOF
    [ -n "$changed" ] || return 0
    echo ""
    echo "  Share cards out of date with their sources: redrawn and committed."
    # $changed is a list of paths, split on purpose. A new card may never have
    # been tracked, and git commit takes only known paths.
    git add -- $changed || true
    git diff --stat HEAD -- $changed | sed 's/^/  /'
    git commit -q -m "Site: share cards redrawn from their pages" -- $changed ||
        echo "  The commit failed; the check for a clean tree below stops for it."
    return 0
}
