import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor configuration for the iOS / Android mobile wrapper.
 *
 * The bundle ID (app.aloud.meditation) and app name carry the final
 * "aloud" branding (rebrand done in 1.0). They're the visible identity
 * in the App Store / Play Store, and once set on a published app they're
 * effectively permanent — don't change them. `npx cap add ios/android`
 * bakes them into the generated native projects.
 *
 * Full build/run steps, the required Info.plist / AndroidManifest permission
 * strings, and the native-adapter map live in dev-docs/mobile.md. The generated
 * ios/ and android/ projects ARE committed (they carry icons, signing, and the
 * permission strings), so edit them in place - `cap add` is a one-time step, not
 * something to re-run.
 */
const config: CapacitorConfig = {
    appId: 'app.aloud.meditation',
    appName: 'aloud',
    webDir: 'ui/dist',

    // Live reload during development.
    // Uncomment + set to your Vite dev server URL (or run via
    // `npx cap run ios --livereload --external` which Capacitor will
    // wire up automatically when --livereload is passed).
    //
    // server: {
    //     url: 'http://192.168.1.x:5173',
    //     cleartext: true,
    // },

    ios: {
        // Allow http://localhost requests during dev. Production builds
        // should talk to your real backend over https.
        limitsNavigationsToAppBoundDomains: false,
    },

    android: {
        // Mirror iOS — relaxed network policy for dev builds.
        allowMixedContent: true,
    },

    plugins: {
        // Says ahead of time what ui/index.html's viewport tag says. Without
        // it Android lays the page out between the system bars, reads the tag,
        // and lays it out again: everything on it jumped at launch.
        SystemBars: {
            initialViewportFitValueHint: 'cover',
        },

        // @capacitor-community/speech-recognition + the mic need usage strings
        // on iOS — NOT set here, they live in ios/App/App/Info.plist
        // (NSMicrophoneUsageDescription + NSSpeechRecognitionUsageDescription).
        // Without them iOS crashes on first mic use instead of prompting. The
        // exact strings to paste are in dev-docs/mobile.md. This block is left
        // empty deliberately; the plugin reads Info.plist, not config.
        SpeechRecognition: {},

        // @capgo/capacitor-social-login bundles ALL providers by default —
        // including the Facebook + Twitter SDKs, which bloat the binary and (the
        // Facebook SDK especially) drag in data-collection that needs App Store
        // privacy-manifest disclosures. We only use Google + Apple, so bundle
        // only those. Applied at `cap sync`/`cap add` time.
        SocialLogin: {
            providers: {
                google: true,
                apple: true,
                facebook: false,
                twitter: false,
            },
        },
    },
};

export default config;
