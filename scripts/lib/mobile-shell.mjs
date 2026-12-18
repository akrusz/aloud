/**
 * The native shell's clothes, for the screenshot scripts that shoot phone and
 * tablet screens (store-screenshots.mjs, and the landing page's phones in
 * site-screenshots.mjs). The web UI is the mobile app's UI, so it's shot in
 * Chrome at the device's size dressed as the Capacitor shell rather than from
 * a simulator: the CSS hook main.ts stamps in the app (html[data-platform]),
 * the safe-area insets Capacitor injects (--safe-area-inset-*), a status bar
 * drawn into the top inset (a webview never sees the real one), and the
 * setup's one native-only option, the built-in recognizer. Fonts are the
 * Mac's, so Android shots set text in SF rather than Roboto.
 */

/**
 * One entry per screenshot slot in the store consoles. `css` is the viewport
 * in CSS px, `out` the pixel size the store wants; the store script renders at
 * out/css, so text is rasterized at the final size rather than resampled.
 * `safe` is the system bars' inset in CSS px, `bar` which status bar to draw
 * into it.
 *
 * App Store: the console requires the iPhone "Dynamic Island (medium display)"
 * slot, which takes no other size, plus a large-display set; the iPad 13" set
 * covers every iPad. Smaller slots scale from these. Play: phone 9:16 at
 * 1080x1920 is what promotion eligibility asks for; the tablet set is optional.
 */
export const DEVICES = {
    'iphone-large': {
        label: 'App Store, iPhone with Dynamic Island (large display)',
        css: [440, 956],
        out: [1320, 2868],
        platform: 'ios',
        safe: { top: 62, bottom: 34 },
        bar: 'iphone',
    },
    'iphone-medium': {
        label: 'App Store, iPhone with Dynamic Island (medium display)',
        css: [402, 874],
        out: [1206, 2622],
        platform: 'ios',
        safe: { top: 62, bottom: 34 },
        bar: 'iphone',
    },
    ipad: {
        label: 'App Store, iPad 13" display',
        css: [1032, 1376],
        out: [2064, 2752],
        platform: 'ios',
        safe: { top: 24, bottom: 20 },
        bar: 'ipad',
    },
    android: {
        label: 'Play, phone',
        css: [405, 720],
        out: [1080, 1920],
        platform: 'android',
        safe: { top: 32, bottom: 24 },
        bar: 'android',
    },
    'android-tablet': {
        label: 'Play, 10" tablet',
        css: [810, 1440],
        out: [1620, 2880],
        platform: 'android',
        safe: { top: 32, bottom: 24 },
        bar: 'android',
    },
};

/** The 'iphone' status bar's height in CSS px, and the width of the gap it
 *  leaves for the Dynamic Island, which sits on the bar's midline. */
export const IPHONE_BAR_HEIGHT = 60;
export const IPHONE_ISLAND_GAP = 126;

/** Status bar glyphs, drawn in currentColor so they follow the theme. Shapes
 *  approximate the system ones at their real size in CSS px. */
const ICONS = {
    iosSignal: `<svg width="18" height="12" viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>`,
    iosWifi: `<svg width="16" height="12" viewBox="0 0 16 12"><path d="M8 2.6c2.3 0 4.4.9 6 2.4l1.2-1.2A10 10 0 0 0 8 .8 10 10 0 0 0 .8 3.8L2 5c1.6-1.5 3.7-2.4 6-2.4Z"/><path d="M8 6c1.4 0 2.6.5 3.6 1.4l1.2-1.2A6.8 6.8 0 0 0 8 4.2c-1.9 0-3.6.8-4.8 2l1.2 1.2C5.4 6.5 6.6 6 8 6Z"/><path d="M8 9.3c.6 0 1.1.2 1.5.6L8 11.4 6.5 9.9c.4-.4.9-.6 1.5-.6Z"/></svg>`,
    iosBattery: `<svg width="27" height="13" viewBox="0 0 27 13"><rect x="0.5" y="0.5" width="23" height="12" rx="3.5" fill="none" stroke="currentColor" stroke-opacity="0.4"/><rect x="2" y="2" width="20" height="9" rx="2"/><path d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2Z" fill-opacity="0.4"/></svg>`,
    androidWifi: `<svg width="17" height="13" viewBox="0 0 17 13"><path d="M8.5 13 0 3.2A13 13 0 0 1 8.5 0 13 13 0 0 1 17 3.2Z"/></svg>`,
    androidSignal: `<svg width="13" height="13" viewBox="0 0 13 13"><path d="M13 0v13H0Z"/></svg>`,
    androidBattery: `<svg width="8" height="14" viewBox="0 0 8 14"><rect x="2.5" y="0" width="3" height="2" rx="0.5"/><rect x="0" y="1.5" width="8" height="12.5" rx="1.5"/></svg>`,
};

/** The status bar for each device, as HTML laid over the top safe-area inset. */
function statusBar(bar, height) {
    const box = `position:fixed;top:0;left:0;right:0;height:${height}px;z-index:2147483647;pointer-events:none;display:flex;align-items:center;color:var(--text-primary);fill:currentColor;-webkit-font-smoothing:antialiased;`;
    const icons = (gap, ...names) =>
        `<div style="display:flex;align-items:center;gap:${gap}px">${names.map((n) => ICONS[n]).join('')}</div>`;
    switch (bar) {
        case 'iphone':
            // The ears either side of the Dynamic Island, items centred on
            // its midline.
            return `<div style="${box}height:${IPHONE_BAR_HEIGHT}px;font:600 17px/1 -apple-system,system-ui;letter-spacing:-0.2px">
                <div style="flex:1;display:flex;justify-content:center;padding-left:14px">9:41</div>
                <div style="width:${IPHONE_ISLAND_GAP}px"></div>
                <div style="flex:1;display:flex;justify-content:center;padding-right:10px">${icons(6, 'iosSignal', 'iosWifi', 'iosBattery')}</div>
            </div>`;
        case 'ipad':
            return `<div style="${box}justify-content:space-between;padding:0 20px;font:600 15px/1 -apple-system,system-ui">
                <div>9:41 AM&nbsp;&nbsp;Tue Jan 9</div>
                <div style="display:flex;align-items:center;gap:6px">${ICONS.iosWifi}<span>100%</span>${ICONS.iosBattery}</div>
            </div>`;
        case 'android':
            return `<div style="${box}justify-content:space-between;padding:0 22px;font:500 15px/1 Roboto,'Google Sans',system-ui">
                <div>9:41</div>
                ${icons(6, 'androidWifi', 'androidSignal', 'androidBattery')}
            </div>`;
        default:
            throw new Error(`no status bar '${bar}'`);
    }
}

/** Size the page as `device`, a touch screen, rendered at `dpr` (by default
 *  its store size's, out/css). Set before loading the app. */
export async function emulateDevice(cdp, device, { dpr = device.out[0] / device.css[0] } = {}) {
    const [width, height] = device.css;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: true });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
}

/** Wear the native shell's clothes: the platform hook main.ts stamps, the
 *  insets Capacitor injects, and the status bar the OS would draw. Run on the
 *  setup view, before Begin: the recognizer pick is one of its options. */
export async function dressAsMobile(cdp, device, theme) {
    const { top, bottom } = device.safe;
    await cdp.eval(`(() => {
        const h = document.documentElement;
        h.dataset.platform = ${JSON.stringify(device.platform)};
        h.setAttribute('data-theme', ${JSON.stringify(theme)});
        h.style.setProperty('--safe-area-inset-top', '${top}px');
        h.style.setProperty('--safe-area-inset-bottom', '${bottom}px');
        h.style.setProperty('--safe-area-inset-left', '0px');
        h.style.setProperty('--safe-area-inset-right', '0px');
        // The one setup option only a native build lists (stt-picker.ts,
        // gated on isCapacitor()), and its default there; Chrome's own
        // recognizer drops out in its favour. The change event is what moves
        // the rate pill off the cloud recognizer and shows the note a native
        // build puts under this pick.
        const stt = document.querySelector('#setup-stt-engine');
        if (stt && !stt.querySelector('option[value="capacitor"]')) {
            stt.querySelector('option[value="web-speech"]')?.remove();
            stt.prepend(new Option('Built-in transcription', 'capacitor', true, true));
            stt.dispatchEvent(new Event('change'));
        }
        // A native build sells no ☁, so a tablet's top bar has no balance
        // and + there (nav-balance.ts, gated on purchaseChannel()). Removed,
        // not hidden: a balance arriving later would show it again.
        document.getElementById('navBalance')?.remove();
        const bar = document.createElement('div');
        bar.innerHTML = ${JSON.stringify(statusBar(device.bar, top))};
        document.body.appendChild(bar);
        // Capacitor sets the insets before the app boots; these land after,
        // and main.ts measures the top chrome's midline (which the setup "?"
        // chip hangs from) at boot and on resize.
        window.dispatchEvent(new Event('resize'));
    })()`);
}
