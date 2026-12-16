/* Populate download cards from the latest GitHub release.
 * Falls back to /releases/latest if the API call fails or is rate-limited.
 */

const REPO = 'akrusz/aloud';
const API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const FALLBACK = `https://github.com/${REPO}/releases/latest`;

// GitHub allows 60 anonymous calls an hour per IP, so reloads reuse the answer.
const CACHE_KEY = 'aloud-site-release';
const CACHE_TTL = 10 * 60 * 1000;

// Match release asset filenames to platforms. tauri-action emits tauri's
// standard names — `aloud_<version>_<arch>.dmg`, `aloud_<version>_<arch>-setup.exe`
// (NSIS), `aloud_<version>_<arch>.AppImage`. The patterns deliberately exclude
// the updater sidecars also on the release (`.sig`, `.app.tar.gz`, `.msi`,
// `.deb`, `latest.json`) so each card links the right installer.
const PLATFORM_PATTERNS = {
  macos:   /\.dmg$/i,
  windows: /-setup\.exe$/i,
  linux:   /\.AppImage$/i,
};

function detectPlatform() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua))     return null;
  if (/Android/.test(ua))         return 'android'; // before Linux: its UA says both
  if (/Mac/.test(ua))             return 'macos';
  if (/Windows/.test(ua))         return 'windows';
  if (/Linux|X11/.test(ua))       return 'linux';
  return null;
}

function setVersion(text) {
  const el = document.getElementById('release-version');
  if (el) el.textContent = text;
}

// A release filename has no spaces, so left alone it breaks wherever
// overflow-wrap finds room ("aarch64.dm" / "g"). A <wbr> after each underscore
// gives it real break points: "aloud_2.11.3_" / "aarch64.dmg".
function breakAfterUnderscores(name) {
  const parts = name.split('_');
  return parts.flatMap((part, i) =>
    i < parts.length - 1 ? [`${part}_`, document.createElement('wbr')] : [part]);
}

function applyAssets(version, assets) {
  setVersion(`v${version}`);

  for (const [platform, pattern] of Object.entries(PLATFORM_PATTERNS)) {
    const card = document.getElementById(`dl-${platform}`);
    if (!card) continue;
    const asset = assets.find(a => pattern.test(a.name));
    if (asset) {
      card.href = asset.browser_download_url;
      const fileEl = card.querySelector('[data-file]');
      if (fileEl) fileEl.replaceChildren(...breakAfterUnderscores(asset.name));
    }
  }

  // Highlight the visitor's likely platform.
  const detected = detectPlatform();
  if (detected) {
    const card = document.getElementById(`dl-${detected}`);
    if (card) card.setAttribute('data-detected', 'true');
  }
}

function applyFallback() {
  setVersion(/^zh\b/.test(document.documentElement.lang) ? '最新' : 'Latest');
  ['macos', 'windows', 'linux'].forEach(p => {
    const card = document.getElementById(`dl-${p}`);
    if (card) card.href = FALLBACK;
  });
}

function readCache() {
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE_KEY));
    const age = Date.now() - saved.ts;
    return age >= 0 && age < CACHE_TTL && Array.isArray(saved.assets) ? saved : null;
  } catch {
    return null;
  }
}

// A release is published before its builds are uploaded, so one still missing
// an installer is not kept.
function writeCache(version, assets) {
  const installers = Object.values(PLATFORM_PATTERNS).map(p => assets.find(a => p.test(a.name)));
  if (!installers.every(Boolean)) return;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      ts: Date.now(),
      version,
      assets: installers.map(({ name, browser_download_url }) => ({ name, browser_download_url })),
    }));
  } catch { /* private mode: ask again next time */ }
}

async function loadLatest() {
  const saved = readCache();
  if (saved) {
    applyAssets(saved.version, saved.assets);
    return;
  }
  try {
    const res = await fetch(API_URL, {
      headers: { 'Accept': 'application/vnd.github+json' },
    });
    if (!res.ok) throw new Error(`GitHub API ${res.status}`);
    const data = await res.json();
    const version = (data.tag_name || '').replace(/^v/, '');
    const assets = data.assets || [];
    applyAssets(version, assets);
    writeCache(version, assets);
  } catch (err) {
    console.warn('release fetch failed, using fallback:', err);
    applyFallback();
  }
}

loadLatest();

// krusz.eth click-to-copy — matches the About modal behavior in the app.
const ethBtn = document.getElementById('copy-eth');
if (ethBtn) {
  ethBtn.addEventListener('click', () => {
    navigator.clipboard.writeText('krusz.eth').then(() => {
      const original = ethBtn.textContent;
      ethBtn.textContent = /^zh\b/.test(document.documentElement.lang) ? '已复制！' : 'Copied!';
      setTimeout(() => { ethBtn.textContent = original; }, 1500);
    }).catch(err => console.warn('copy failed:', err));
  });
}
