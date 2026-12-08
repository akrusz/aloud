#!/usr/bin/env python3
"""Where the Firefox speech pop stands upstream (meditation-pal-cdzu), in a few
lines: the status of the two Bugzilla reports, what people have said on them
since a date, and this Mac's macOS and Firefox versions.

While the pop lasts, macOS voices are off in Firefox on a Mac (macVoicesOff in
ts/ui/src/adapters/browser-tts.ts). Apple's fix is due in a macOS point
release; once a comment names it, update macOS, make macVoicesOff return
false, listen to a voice preview in Firefox, and leave it off if it is clean.

Usage:
  scripts/tools/check-firefox-pop.py              comments from the last 30 days
  scripts/tools/check-firefox-pop.py 2026-12-07   comments since that date
"""

import json
import subprocess
import sys
import urllib.request
from datetime import date, timedelta

BUGS = {2057741: "the pop", 2081197: "cancel() wedges speech"}
API = "https://bugzilla.mozilla.org/rest/bug"
BOTS = ("release-mgmt-account-bot", "bugbot")
MAX_CHARS = 320


def get(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "bugzilla-status-check"})
    with urllib.request.urlopen(req, timeout=20) as res:
        return json.load(res)


def local(cmd: list[str]) -> str:
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=5).stdout.strip() or "?"
    except (OSError, subprocess.SubprocessError):
        return "?"


def main() -> int:
    if len(sys.argv) > 1 and sys.argv[1] in ("-h", "--help"):
        print(__doc__.strip())
        return 0
    since = sys.argv[1] if len(sys.argv) > 1 else (date.today() - timedelta(days=30)).isoformat()

    ids = ",".join(str(i) for i in BUGS)
    fields = "id,status,resolution,last_change_time"
    try:
        bugs = {b["id"]: b for b in get(f"{API}?id={ids}&include_fields={fields}")["bugs"]}
        comments = {i: get(f"{API}/{i}/comment?new_since={since}")["bugs"][str(i)]["comments"] for i in BUGS}
    except (OSError, KeyError, ValueError) as err:
        print(f"Bugzilla did not answer: {err}", file=sys.stderr)
        return 1

    for bug_id, what in BUGS.items():
        b = bugs.get(bug_id, {})
        state = " ".join(x for x in (b.get("status", "?"), b.get("resolution", "")) if x)
        print(f"{bug_id} ({what}): {state}, last changed {b.get('last_change_time', '?')[:10]}")
        said = [c for c in comments[bug_id] if not c["creator"].startswith(BOTS)]
        if not said:
            print(f"  nothing said since {since}")
        for c in said:
            text = " ".join(line for line in c["text"].split("\n") if line and not line.startswith(">"))
            if len(text) > MAX_CHARS:
                text = text[:MAX_CHARS].rstrip() + "..."
            print(f"  {c['creation_time'][:10]} {c['creator'].split('@')[0]}: {text}")

    firefox = local(["defaults", "read", "/Applications/Firefox.app/Contents/Info", "CFBundleShortVersionString"])
    print(f"this Mac: macOS {local(['sw_vers', '-productVersion'])}, Firefox {firefox}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
