//! Embedded local HTTP backend for the desktop shell.
//!
//! Serves `/app/v1/*`, the endpoints the TS UI reaches via
//! `fetch('/app/v1/...')` against an injected base URL (`ui/src/app-base.ts`
//! plus the `initialization_script` in `lib.rs`). Bound to an ephemeral
//! `127.0.0.1` port so nothing is exposed off-box, and guarded by a per-launch
//! token + Host check (`AuthConfig`) so other local processes and
//! rebinding/localhost-fetching websites can't drive it either.
//!
//! Whisper STT (`POST /app/v1/stt/whisper`) runs on whisper.cpp via whisper-rs:
//! raw little-endian mono PCM in the body (i16 with `?format=i16`, f32
//! otherwise) plus a `?sample_rate=` query, an optional `?prompt=` (the setup
//! vocabulary) and an optional `x-stt-prior` header (the turn's transcript up
//! to where this clip begins, percent-encoded; incremental transcription sends
//! a turn in pieces). Both feed the initial prompt (stt_initial_prompt).
//! Returns `{text,language,duration}`, or 503 while the model is loading.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Query, Request, State},
    http::{header, HeaderName, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use tower_http::cors::CorsLayer;
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

// GGML models downloaded on demand from whisper.cpp's official mirror. The
// launch default is base.en (~142 MB, a good accuracy/size balance for a
// turn-based app); the Settings model-size + language pick retargets via the
// stt request's `model_size`/`lang` params (whisper_model_file).
const WHISPER_MODEL_BASE_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/";
const DEFAULT_WHISPER_MODEL: &str = "ggml-base.en.bin";
// Remembers the last retarget across launches (a bare file name under
// data_dir) so boot warms the model the user actually uses.
const LAST_WHISPER_MODEL_FILE: &str = "whisper-model";

/// The model to load at boot: the persisted last-used file when it parses as
/// a plain ggml file name (defense against a tampered data file), else the
/// default.
fn boot_whisper_model(data_dir: &Path) -> String {
    let saved = std::fs::read_to_string(data_dir.join(LAST_WHISPER_MODEL_FILE))
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let valid = saved.starts_with("ggml-")
        && saved.ends_with(".bin")
        && saved.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.');
    if valid {
        saved
    } else {
        DEFAULT_WHISPER_MODEL.to_string()
    }
}

/// Map the Settings size + language onto a whisper.cpp model file. English
/// gets the smaller, better `.en` variants; other languages the multilingual
/// ones. "large" is v3 (no `.en` variant exists). None = unknown size.
fn whisper_model_file(size: &str, lang: &str) -> Option<String> {
    let en = lang.eq_ignore_ascii_case("en");
    let stem = match size {
        "tiny" | "base" | "small" | "medium" => {
            if en {
                format!("{size}.en")
            } else {
                size.to_string()
            }
        }
        "large" => "large-v3".to_string(),
        _ => return None,
    };
    Some(format!("ggml-{stem}.bin"))
}
const TARGET_SAMPLE_RATE: u32 = 16_000;
// 30 s of 16 kHz f32 mono ≈ 1.9 MB, and onset pre-buffering can stretch an
// utterance past that, so cap generously.
const MAX_AUDIO_BYTES: usize = 8 * 1024 * 1024;

pub struct AppState {
    whisper: Mutex<Option<Arc<WhisperContext>>>,
    whisper_ready: AtomicBool,
    // Last whisper init failure (download or load), cleared on success. Drives
    // an honest 503 body and the system-info whisper block - without it a
    // first-run download failure is invisible outside the Rust log.
    whisper_error: Mutex<Option<String>>,
    // The model file the loader is targeting (whisper_model_file). An stt
    // request naming a different one retargets and the loader follows.
    whisper_model: Mutex<String>,
    // A run_whisper_loader thread is alive. Guards against spawning two.
    whisper_loading: AtomicBool,
    // (bytes downloaded, content-length if known) while a model download is in
    // flight; None otherwise. Read by the 503 body and system-info.
    whisper_progress: Mutex<Option<(u64, Option<u64>)>>,
    model_dir: PathBuf,
    // Piper voice models (.onnx/.onnx.json).
    piper_dir: PathBuf,
    // See tts::PiperCache.
    piper: crate::tts::PiperCache,
    // One JSON file per session, served by /app/v1/sessions and revealed by
    // /app/v1/open-sessions-folder. On desktop the TS UI persists here
    // (BackendSessionStore) rather than in webview localStorage, so saved
    // sessions are durable, openable files.
    sessions_dir: PathBuf,
    // Root app-data dir, surfaced by /app/v1/open-config-folder.
    data_dir: PathBuf,
}

type Shared = Arc<AppState>;

/// Per-launch auth for the loopback server. Loopback binding alone is not
/// enough: any local process, or any website via `fetch('http://127.0.0.1:…')`
/// or DNS rebinding, can reach this port, which proxies the claude CLI,
/// reads/writes session files, and runs installers. So every request must carry
/// a random per-launch bearer token only the webview knows (injected as
/// `window.__ALOUD_API_TOKEN__`; see `lib.rs` and `ui/src/app-base.ts`) plus a
/// loopback `Host` header - a rebinding request reaches the socket fine but
/// carries the attacker's hostname, so that check kills it before the token does.
struct AuthConfig {
    token: String,
    allowed_hosts: [String; 2],
}

/// Carries the per-launch token. `Authorization: Bearer <token>` is accepted
/// too, for hand-rolled callers and debugging.
const TOKEN_HEADER: HeaderName = HeaderName::from_static("x-aloud-token");

/// Constant-time equality: token comparison must not leak how many leading
/// bytes matched through response timing.
fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Reject anything not provably from our webview: bad `Host` → 403, bad token
/// → 401. Runs inside the CORS layer, so browser preflights (which never carry
/// custom headers) are still answered.
async fn require_token(State(auth): State<Arc<AuthConfig>>, req: Request, next: Next) -> Response {
    let host_ok = req
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .map(|h| auth.allowed_hosts.iter().any(|a| a == h))
        .unwrap_or(false);
    if !host_ok {
        return err(StatusCode::FORBIDDEN, "Bad Host header.").into_response();
    }
    let presented = req
        .headers()
        .get(&TOKEN_HEADER)
        .and_then(|v| v.to_str().ok())
        .or_else(|| {
            req.headers()
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.strip_prefix("Bearer "))
        });
    let token_ok = presented
        .map(|t| ct_eq(t.as_bytes(), auth.token.as_bytes()))
        .unwrap_or(false);
    if !token_ok {
        return err(StatusCode::UNAUTHORIZED, "Missing or invalid API token.").into_response();
    }
    next.run(req).await
}

/// The per-launch API token: 32 random bytes as lowercase hex.
fn random_token() -> String {
    use rand::Rng;
    let mut buf = [0u8; 32];
    rand::rng().fill_bytes(&mut buf);
    hex(&buf)
}

fn router(state: Shared, auth: Arc<AuthConfig>) -> Router {
    // The role-versioned prefix lives here in one place. The hosted, signed-in
    // service is /cloud/v1 on the remote Hono server.
    let app_v1 = Router::new()
        .route("/system-info", get(system_info))
        .route("/stt/whisper", post(stt_whisper))
        .route("/stt/whisper/models", get(stt_whisper_models))
        .route("/stt/whisper/warm", get(stt_whisper_warm))
        .route("/stt/whisper/download-model", post(stt_whisper_download_model))
        .route("/stt/whisper/remove-model", post(stt_whisper_remove_model))
        .route("/voices", get(voices))
        .route("/voices/preview", get(voices_preview))
        .route("/tts/download-model", post(tts_download_model))
        .route("/tts/uninstall-model", post(tts_uninstall_model))
        .route("/llm/claude_proxy/complete", post(llm_claude_proxy_complete))
        .route("/llm/claude_proxy/stream", post(llm_claude_proxy_stream))
        .route("/llm/claude_proxy/probe", get(llm_claude_proxy_probe))
        .route("/providers", get(providers))
        .route("/models/{provider}", get(models))
        .route("/judge", post(judge))
        .route("/stt-clips/{dir}/{name}/{kind}", post(stt_clip_put))
        .route("/google-oauth", post(google_oauth))
        .route("/ollama/pull", post(ollama_pull))
        .route("/ollama/delete", post(ollama_delete))
        .route("/ollama/restart", post(ollama_restart))
        .route("/ollama/upgrade", post(ollama_upgrade))
        .route("/install/{tool}", post(install_tool))
        .route("/sessions", get(sessions_list))
        .route(
            "/sessions/{id}",
            get(sessions_get).put(sessions_put).delete(sessions_delete),
        )
        .route("/open-config-folder", post(open_config_folder))
        .route("/open-sessions-folder", post(open_sessions_folder))
        .route("/open-session-file/{id}", post(open_session_file))
        .route("/open-voice-settings", post(open_voice_settings))
        .route("/mic-permission", get(mic_permission));
    // The webview origin (tauri://localhost in prod, http://localhost:4649 in
    // dev) differs from this server's 127.0.0.1:<port>, so every request is
    // cross-origin. Allow exactly the origins the webview can have; anything
    // else (a website fetching the loopback) gets no CORS headers.
    let cors = CorsLayer::new()
        .allow_origin([
            HeaderValue::from_static("tauri://localhost"), // macOS/Linux prod
            HeaderValue::from_static("http://tauri.localhost"), // Windows prod
            HeaderValue::from_static("http://localhost:4649"), // tauri:dev (Vite)
            HeaderValue::from_static("http://127.0.0.1:4649"),
        ])
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            TOKEN_HEADER,
            HeaderName::from_static("x-provider-key"),
            HeaderName::from_static("x-api-key"),
            STT_PRIOR_HEADER,
        ]);
    Router::new()
        .nest("/app/v1", app_v1)
        // Later .layer() calls are outermost, so requests hit CORS (answering
        // preflights tokenlessly) before the token check.
        .layer(middleware::from_fn_with_state(auth, require_token))
        .layer(cors)
        .layer(DefaultBodyLimit::max(MAX_AUDIO_BYTES))
        .with_state(state)
}

/// Bind an ephemeral loopback port, kick off model loading in the background,
/// spawn the server on Tauri's async runtime, and return the chosen port plus
/// the per-launch API token (both injected into the webview by `lib.rs`).
pub fn start(data_dir: PathBuf) -> (u16, String) {
    // Silences whisper.cpp/GGML's model-load dump by redirecting their stderr
    // into whisper-rs's logging hook, which is a no-op here because we don't
    // enable its `log_backend`/`tracing_backend` feature. Our own log:: lines
    // are unaffected; enable `log_backend` to see those internals when
    // debugging. Must run before the whisper context loads below.
    whisper_rs::install_logging_hooks();

    let state: Shared = Arc::new(AppState {
        whisper: Mutex::new(None),
        whisper_ready: AtomicBool::new(false),
        whisper_error: Mutex::new(None),
        whisper_model: Mutex::new(boot_whisper_model(&data_dir)),
        whisper_loading: AtomicBool::new(true),
        whisper_progress: Mutex::new(None),
        model_dir: data_dir.join("models"),
        piper_dir: data_dir.join("piper-models"),
        piper: Mutex::new(None),
        sessions_dir: data_dir.join("sessions"),
        data_dir,
    });

    // The download is large and the load slow, so keep both off the server
    // path. Until the loader finishes /app/v1/stt/whisper returns 503 with the
    // reason (loading / downloading / failed-and-retrying).
    {
        let state = state.clone();
        std::thread::spawn(move || run_whisper_loader(&state));
    }

    tauri::async_runtime::block_on(async {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind local api server");
        let port = listener
            .local_addr()
            .expect("local api server addr")
            .port();
        let token = random_token();
        let auth = Arc::new(AuthConfig {
            token: token.clone(),
            allowed_hosts: [format!("127.0.0.1:{port}"), format!("localhost:{port}")],
        });
        let app = router(state, auth);
        tauri::async_runtime::spawn(async move {
            if let Err(e) = axum::serve(listener, app).await {
                log::error!("local api server stopped: {e}");
            }
        });
        log::info!("local api server listening on 127.0.0.1:{port}");
        (port, token)
    })
}

/// Background loader: (re)load whichever model `whisper_model` targets,
/// retrying failures with backoff, until the loaded model matches the target.
/// At most one runs (`whisper_loading`); stt_whisper retargets and respawns.
/// Retrying matters because a first-run download can fail (offline launch, a
/// proxy blocking huggingface.co), and STT would otherwise stay dead.
fn run_whisper_loader(state: &AppState) {
    const INITIAL: Duration = Duration::from_secs(15);
    let mut delay = INITIAL;
    loop {
        let target = state.whisper_model.lock().unwrap().clone();
        let still_target = || *state.whisper_model.lock().unwrap() == target;
        match load_whisper(state, &target) {
            Ok(false) => break,
            Ok(true) => delay = INITIAL,
            Err(e) => {
                log::error!("whisper init failed (retrying in {}s): {e}", delay.as_secs());
                *state.whisper_error.lock().unwrap() = Some(e);
                // Sleep in 1s slices so a model switch doesn't wait out the
                // whole backoff before being picked up.
                let mut slept = Duration::ZERO;
                while slept < delay && still_target() {
                    std::thread::sleep(Duration::from_secs(1));
                    slept += Duration::from_secs(1);
                }
                delay = if still_target() {
                    (delay * 2).min(Duration::from_secs(300))
                } else {
                    INITIAL
                };
            }
        }
    }
    state.whisper_loading.store(false, Ordering::SeqCst);
}

/// Download (if absent) + load one model file. Ok(true) = loaded fine but the
/// target changed mid-load, so the result was discarded and the caller should
/// go again; Ok(false) = loaded and installed.
fn load_whisper(state: &AppState, file: &str) -> Result<bool, String> {
    std::fs::create_dir_all(&state.model_dir).map_err(|e| e.to_string())?;
    let path = state.model_dir.join(file);
    let fetch = || {
        let url = format!("{WHISPER_MODEL_BASE_URL}{file}");
        log::info!("downloading whisper model {file} -> {}", path.display());
        download(&url, &path, state, |_, _| {})?;
        log::info!("whisper model downloaded: {file}");
        Ok::<(), String>(())
    };
    let fresh = !path.exists();
    if fresh {
        fetch()?;
    }
    let ctx = match open_whisper(&path) {
        Ok(ctx) => ctx,
        // A file that was already here and won't load is either corrupt or an
        // environment problem, and the two need opposite responses: a corrupt
        // file must be replaced (one seen in the wild had the exact official
        // byte size, so only content tells), while deleting a good file on an
        // environment error would re-download 150MB-1.5GB per retry. The
        // manifest hash tells them apart; when it can't be fetched (offline),
        // the error stands and the next backoff attempt checks again.
        Err(e) if !fresh && !file_matches_manifest(file, &path).unwrap_or(true) => {
            log::warn!("whisper model {file} fails its checksum; replacing it ({e})");
            std::fs::remove_file(&path).map_err(|e| e.to_string())?;
            fetch()?;
            open_whisper(&path)?
        }
        Err(e) => return Err(e),
    };
    // Install only if this is still the wanted model - a switch mid-load must
    // not briefly publish the superseded one as ready.
    let current = state.whisper_model.lock().unwrap();
    if *current != file {
        return Ok(true);
    }
    *state.whisper.lock().unwrap() = Some(Arc::new(ctx));
    *state.whisper_error.lock().unwrap() = None;
    state.whisper_ready.store(true, Ordering::SeqCst);
    log::info!("whisper model ready: {file}");
    Ok(false)
}

fn open_whisper(path: &Path) -> Result<WhisperContext, String> {
    let _busy = crate::crash::busy(crate::crash::Phase::WhisperLoad);
    let model_path = path.to_str().ok_or("model path not UTF-8")?;
    WhisperContext::new_with_params(model_path, WhisperContextParameters::default())
        .map_err(|e| format!("load model: {e}"))
}

/// The sha256 Hugging Face publishes for a model file, read from its git-lfs
/// pointer (`/raw/main/<file>` serves the pointer; `/resolve/main/` the bytes).
/// Fetched rather than pinned here so a re-uploaded model doesn't turn every
/// download into a false "corrupt". Err = couldn't fetch or parse it.
fn expected_sha256(file: &str) -> Result<String, String> {
    let url = format!(
        "{}{file}",
        WHISPER_MODEL_BASE_URL.replacen("/resolve/", "/raw/", 1)
    );
    let pointer = ureq::get(&url)
        .call()
        .map_err(|e| e.to_string())?
        .body_mut()
        .read_to_string()
        .map_err(|e| e.to_string())?;
    parse_lfs_sha256(&pointer).ok_or_else(|| format!("no sha256 in lfs pointer for {file}"))
}

fn parse_lfs_sha256(pointer: &str) -> Option<String> {
    pointer
        .lines()
        .find_map(|line| line.trim().strip_prefix("oid sha256:"))
        .map(|hex| hex.trim())
        .filter(|hex| hex.len() == 64 && hex.chars().all(|c| c.is_ascii_hexdigit()))
        .map(|hex| hex.to_ascii_lowercase())
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn sha256_file(path: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex(&hasher.finalize()))
}

/// Whether an on-disk model matches the published hash. Err = manifest
/// unavailable (offline), which is not evidence either way.
fn file_matches_manifest(file: &str, path: &Path) -> Result<bool, String> {
    let expected = expected_sha256(file)?;
    Ok(sha256_file(path)? == expected)
}

/// Stream a URL to a file via a `.part` sibling, renamed on success so a
/// half-finished download can't be mistaken for a complete model, and checked
/// against the published sha256 before the rename so a corrupt transfer never
/// becomes a model file at all. Progress is reported in `whisper_progress` for the
/// 503 body / system-info, and in `on_progress` for the Settings download
/// button's ndjson stream.
fn download(
    url: &str,
    dest: &Path,
    state: &AppState,
    mut on_progress: impl FnMut(u64, Option<u64>),
) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    use std::io::{Read, Write};
    let tmp = dest.with_extension("part");
    // Best-effort: the bytes' host is also the manifest's, so if this fails
    // the download most likely will too, and when it doesn't, an unverified
    // model beats none (a corrupt one is caught on its first load failure).
    let file_name = dest.file_name().and_then(|n| n.to_str()).unwrap_or("");
    let expected = match expected_sha256(file_name) {
        Ok(hex) => Some(hex),
        Err(e) => {
            log::warn!("whisper model manifest unavailable, downloading unverified: {e}");
            None
        }
    };
    let response = ureq::get(url).call().map_err(|e| e.to_string())?;
    let total: Option<u64> = response
        .headers()
        .get("content-length")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.parse().ok());
    let mut reader = response.into_body().into_reader();
    let mut file = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    let mut buf = [0u8; 65536];
    let mut done: u64 = 0;
    let mut hasher = Sha256::new();
    *state.whisper_progress.lock().unwrap() = Some((0, total));
    let copied = loop {
        match reader.read(&mut buf) {
            Ok(0) => break Ok(()),
            Ok(n) => {
                if let Err(e) = file.write_all(&buf[..n]) {
                    break Err(e.to_string());
                }
                hasher.update(&buf[..n]);
                done += n as u64;
                *state.whisper_progress.lock().unwrap() = Some((done, total));
                on_progress(done, total);
            }
            Err(e) => break Err(e.to_string()),
        }
    };
    *state.whisper_progress.lock().unwrap() = None;
    let verified = copied.and_then(|()| match expected {
        Some(want) if hex(&hasher.finalize()) != want => Err(format!(
            "downloaded {file_name} failed its checksum ({done} bytes)"
        )),
        _ => Ok(()),
    });
    if let Err(e) = verified {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    std::fs::rename(&tmp, dest).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod whisper_integrity_tests {
    use super::*;

    #[test]
    fn parses_the_hf_lfs_pointer() {
        let pointer = "version https://git-lfs.github.com/spec/v1\n\
            oid sha256:A03779C86DF3323075F5E796CB2CE5029F00EC8869EEE3FDFB897AFE36C6D002\n\
            size 147964211\n";
        assert_eq!(
            parse_lfs_sha256(pointer).as_deref(),
            Some("a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002")
        );
        assert_eq!(parse_lfs_sha256("oid sha256:abc\n"), None);
        assert_eq!(parse_lfs_sha256("<html>not found</html>"), None);
    }

    #[test]
    fn hashes_a_file() {
        let dir = std::env::temp_dir().join(format!("aloud-sha-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("abc.bin");
        std::fs::write(&path, b"abc").unwrap();
        assert_eq!(
            sha256_file(&path).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// `GET /app/v1/system-info` - platform + tool availability.
async fn system_info(State(state): State<Shared>) -> Json<Value> {
    let tool = |name: &str| {
        let path = which::which(name).ok().map(|p| p.display().to_string());
        json!({ "installed": path.is_some(), "path": path })
    };
    // The UI's platform-string consumers expect "darwin", not Rust's "macos".
    let platform = match std::env::consts::OS {
        "macos" => "darwin",
        other => other,
    };
    Json(json!({
        "platform": platform,
        // The UI's is-desktop probe keys off this to enable desktop-only
        // features. The web Hono answers false.
        "desktop": true,
        // The UI sizes the Ollama context window from this
        // (contextLengthForRam). null when detection fails.
        "ram_gb": crate::providers::system_ram_gb(),
        // For the bug-report diagnostics: the webview's UA freezes the OS
        // version (WebKit reports "Mac OS X 10_15_7" forever), and ort-web
        // failures track webview builds (6z11), so send the real ones.
        "os": {
            "version": sysinfo::System::long_os_version(),
            "webview": tauri::webview_version().ok(),
        },
        // For the bug report: the CPU and the instruction sets the native
        // engines are built against (a missing one is an instant crash), plus
        // the last native crash recorded by src/crash.rs.
        "cpu": cpu_info(),
        "last_crash": crate::crash::last_crash(),
        "has_homebrew": which::which("brew").is_ok(),
        // STT health for the bug-report diagnostics block: ready, still
        // loading (error null), or failed-and-retrying (error set), plus the
        // targeted model file and download progress when one is in flight.
        "whisper": {
            "ready": state.whisper_ready.load(Ordering::SeqCst),
            "error": state.whisper_error.lock().unwrap().clone(),
            "model": state.whisper_model.lock().unwrap().clone(),
            "download": state.whisper_progress.lock().unwrap().map(|(done, total)| {
                json!({ "downloaded": done, "total": total })
            }),
        },
        "tools": {
            "claude_cli": tool("claude"),
            "ollama": tool("ollama"),
        },
    }))
}

fn cpu_info() -> Value {
    use sysinfo::{CpuRefreshKind, RefreshKind, System};
    let sys = System::new_with_specifics(RefreshKind::nothing().with_cpu(CpuRefreshKind::nothing()));
    #[allow(unused_mut)]
    let mut features: Vec<&str> = Vec::new();
    #[cfg(target_arch = "x86_64")]
    {
        macro_rules! probe {
            ($($f:tt),*) => { $(if std::is_x86_feature_detected!($f) { features.push($f); })* };
        }
        probe!("avx", "avx2", "fma", "f16c", "bmi2", "avx512f");
    }
    #[cfg(target_arch = "aarch64")]
    {
        macro_rules! probe {
            ($($f:tt),*) => { $(if std::arch::is_aarch64_feature_detected!($f) { features.push($f); })* };
        }
        probe!("dotprod", "fp16", "i8mm");
    }
    json!({
        "brand": sys.cpus().first().map(|c| c.brand().trim().to_string()),
        "arch": std::env::consts::ARCH,
        "features": features,
    })
}

fn default_lang() -> String {
    "en".to_string()
}

#[derive(Deserialize)]
struct WhisperModelsQuery {
    #[serde(default = "default_lang")]
    lang: String,
}

/// Rough download size per Settings size (whisper.cpp ggml files; .en and
/// multilingual are near-identical). For the picker's "N MB download" badge.
fn whisper_approx_mb(size: &str) -> u64 {
    match size {
        "tiny" => 75,
        "base" => 142,
        "small" => 466,
        "medium" => 1500,
        _ => 2900, // large-v3
    }
}

/// `GET /app/v1/stt/whisper/models?lang=xx` - per Settings size, the model
/// file the current language maps to and whether it's already on disk, so the
/// picker can badge "downloaded" vs "N MB download".
async fn stt_whisper_models(
    State(state): State<Shared>,
    Query(q): Query<WhisperModelsQuery>,
) -> Json<Value> {
    let models: Vec<Value> = ["tiny", "base", "small", "medium", "large"]
        .iter()
        .filter_map(|size| {
            let file = whisper_model_file(size, &q.lang)?;
            let bytes = std::fs::metadata(state.model_dir.join(&file)).ok().map(|m| m.len());
            Some(json!({
                "size": size,
                "file": file,
                "installed": bytes.is_some(),
                "bytes": bytes,
                "approx_download_mb": whisper_approx_mb(size),
            }))
        })
        .collect();
    Json(json!({ "models": models }))
}

/// `whisper_model_file`, with an unknown size as a 400.
fn requested_model(size: &str, lang: &str) -> ApiResult<String> {
    whisper_model_file(size, lang).ok_or_else(|| bad_request("Unknown Whisper model size."))
}

/// Retarget on an explicit size/language change: drop the old context (frees
/// its RAM), mark not-ready, (re)start the loader if none runs. Shared by the
/// stt request and the session-start warm probe.
fn retarget_whisper(state: &Shared, size: &str, lang: &str) -> ApiResult<()> {
    let file = requested_model(size, lang)?;
    let mut current = state.whisper_model.lock().unwrap();
    if *current != file {
        log::info!("whisper model switch: {} -> {file}", *current);
        let _ = std::fs::write(state.data_dir.join(LAST_WHISPER_MODEL_FILE), &file);
        *current = file;
        state.whisper_ready.store(false, Ordering::SeqCst);
        *state.whisper.lock().unwrap() = None;
        *state.whisper_error.lock().unwrap() = None;
        if !state.whisper_loading.swap(true, Ordering::SeqCst) {
            let state = state.clone();
            std::thread::spawn(move || run_whisper_loader(&state));
        }
    }
    Ok(())
}

/// `GET /app/v1/stt/whisper/warm?model_size=xx&lang=xx` - the session-start
/// probe. Existing at all answers "local Whisper lives here" (the web Hono
/// 404s), and the model params kick the loader NOW, during setup, rather than
/// on the first utterance, whose 503 would eat the user's first words after a
/// model switch. 200 unless the size is unknown; the body says how far
/// along the model is, which is what the setup page holds Begin on
/// (`ui/src/whisper-ready.ts`).
async fn stt_whisper_warm(
    State(state): State<Shared>,
    Query(q): Query<SttQuery>,
) -> ApiResult {
    if let Some(size) = q.model_size.as_deref() {
        retarget_whisper(&state, size, &q.lang)?;
    }
    Ok(Json(json!({
        "ready": state.whisper_ready.load(Ordering::SeqCst),
        "error": state.whisper_error.lock().unwrap().clone(),
        "progress": state.whisper_progress.lock().unwrap().map(|(done, total)| {
            json!({ "done": done, "total": total })
        }),
    })))
}

#[derive(Deserialize)]
struct WhisperModelReq {
    size: String,
    lang: Option<String>,
}

impl WhisperModelReq {
    fn model_file(&self) -> ApiResult<String> {
        requested_model(&self.size, self.lang.as_deref().unwrap_or("en"))
    }
}

/// `POST /app/v1/stt/whisper/download-model` {size, lang} - pre-fetch a model
/// from Settings instead of at session start. Streams ndjson progress lines
/// (same shape as /tts/download-model). Download only - the loader still owns
/// loading, on the next stt request that targets this file.
async fn stt_whisper_download_model(
    State(state): State<Shared>,
    Json(req): Json<WhisperModelReq>,
) -> ApiResult<Response> {
    let file = req.model_file()?;
    Ok(ndjson_stream(move |send| {
        let dest = state.model_dir.join(&file);
        if dest.exists() {
            send(json!({ "status": "done" }));
            return;
        }
        // The loader may already be pulling this (session start raced the
        // button); two writers on one .part would corrupt it.
        if state.whisper_progress.lock().unwrap().is_some() {
            send(json!({ "status": "error", "error": "A model download is already running." }));
            return;
        }
        if let Err(e) = std::fs::create_dir_all(&state.model_dir) {
            send(json!({ "status": "error", "error": e.to_string() }));
            return;
        }
        let url = format!("{WHISPER_MODEL_BASE_URL}{file}");
        log::info!("downloading whisper model (settings) {file}");
        let result = download(&url, &dest, &state, |done, total| {
            send(json!({ "status": "downloading", "completed": done, "total": total }));
        });
        match result {
            Ok(()) => send(json!({ "status": "done" })),
            Err(e) => send(json!({ "status": "error", "error": e })),
        }
    }))
}

/// `POST /app/v1/stt/whisper/remove-model` {size, lang} - delete a downloaded
/// model. If it's the loaded one, unload it too (the loader re-downloads on
/// the next stt request that wants it), so "removed" is never half-true.
async fn stt_whisper_remove_model(
    State(state): State<Shared>,
    Json(req): Json<WhisperModelReq>,
) -> ApiResult {
    let file = req.model_file()?;
    let path = state.model_dir.join(&file);
    if !path.exists() {
        return Ok(Json(json!({ "status": "not_found" })));
    }
    std::fs::remove_file(&path).map_err(|e| internal(e.to_string()))?;
    let current = state.whisper_model.lock().unwrap();
    if *current == file {
        state.whisper_ready.store(false, Ordering::SeqCst);
        *state.whisper.lock().unwrap() = None;
    }
    log::info!("removed whisper model {file}");
    Ok(Json(json!({ "status": "removed" })))
}

#[derive(Deserialize)]
struct SttQuery {
    sample_rate: Option<u32>,
    /// Settings model size (tiny/base/small/medium/large). Absent = keep the
    /// current model: the bug-report roundtrip and a sizeless warm probe must
    /// not retarget.
    model_size: Option<String>,
    /// 2-letter language (Settings). Picks .en vs multilingual model files and
    /// steers transcription.
    #[serde(default = "default_lang")]
    lang: String,
    /// PCM wire format: "i16" (the session engine; half the bytes) or
    /// absent/"f32" (the bug-report roundtrip).
    format: Option<String>,
    /// Initial prompt for this request alone: the setup screen's vocabulary
    /// (ui stt-picker.ts). Joined with any x-stt-prior by stt_initial_prompt.
    prompt: Option<String>,
}

/// Longest initial prompt the stt route passes on, in characters. whisper.cpp
/// conditions on at most 223 prompt tokens and drops the front of a longer
/// prompt, so stt_prompt keeps the tail too.
const MAX_STT_PROMPT_CHARS: usize = 500;

/// The client's `prompt` as whisper.cpp gets it: control characters become
/// spaces (a NUL would panic set_initial_prompt), and past MAX_STT_PROMPT_CHARS
/// only the tail is kept. None when nothing is left.
fn stt_prompt(raw: Option<&str>) -> Option<String> {
    let cleaned: String = raw?
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let cleaned = cleaned.trim();
    let skip = cleaned.chars().count().saturating_sub(MAX_STT_PROMPT_CHARS);
    let kept: String = cleaned.chars().skip(skip).collect();
    let kept = kept.trim_start();
    (!kept.is_empty()).then(|| kept.to_string())
}

/// The turn's transcript up to where the request's audio begins,
/// percent-encoded (encodeURIComponent). Header, not query: it is the
/// meditator's words.
const STT_PRIOR_HEADER: HeaderName = HeaderName::from_static("x-stt-prior");

/// The initial prompt for one stt request: the `?prompt=` vocabulary, then the
/// percent-decoded `x-stt-prior` bytes (lossy UTF-8), through stt_prompt, so
/// a long result loses its front and the prior, nearest the audio, survives.
fn stt_initial_prompt(query: Option<&str>, prior: Option<&[u8]>) -> Option<String> {
    let prior = prior.map(|raw| percent_encoding::percent_decode(raw).decode_utf8_lossy());
    let joined = match (query, prior.as_deref()) {
        (Some(q), Some(p)) => format!("{q} {p}"),
        (q, p) => q.or(p)?.to_string(),
    };
    stt_prompt(Some(&joined))
}

/// Transcribe raw mono PCM (i16 or f32 per `format`). Body and response match
/// the UI's WhisperPcmSttEngine adapter.
async fn stt_whisper(
    State(state): State<Shared>,
    Query(q): Query<SttQuery>,
    headers: axum::http::HeaderMap,
    body: Bytes,
) -> ApiResult {
    if let Some(size) = q.model_size.as_deref() {
        retarget_whisper(&state, size, &q.lang)?;
    }
    if !state.whisper_ready.load(Ordering::SeqCst) {
        // Say WHY: mid-download (with progress), failed-and-retrying (with the
        // error), or plain loading - an endless generic "loading" reads as a
        // dead mic.
        let msg = if let Some((done, total)) = *state.whisper_progress.lock().unwrap() {
            match total {
                Some(t) => format!(
                    "Downloading the speech model - {}% done.",
                    done * 100 / t.max(1)
                ),
                None => format!(
                    "Downloading the speech model - {} MB so far.",
                    done / (1024 * 1024)
                ),
            }
        } else {
            match state.whisper_error.lock().unwrap().clone() {
                Some(e) => format!(
                    "Local speech recognition isn't ready ({e}). It keeps retrying - check your connection, or switch to aloud cloud in Settings."
                ),
                None => "Whisper model still loading - try again in a moment.".to_string(),
            }
        };
        return Err(err(StatusCode::SERVICE_UNAVAILABLE, msg));
    }
    if body.is_empty() {
        return Err(bad_request("Empty request body."));
    }
    let is_i16 = q.format.as_deref() == Some("i16");
    if body.len() % (if is_i16 { 2 } else { 4 }) != 0 {
        return Err(bad_request("Body length not aligned to PCM frames."));
    }

    let samples: Vec<f32> = if is_i16 {
        body.chunks_exact(2)
            .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0)
            .collect()
    } else {
        body.chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect()
    };
    if samples.is_empty() {
        return Ok(Json(json!({ "text": "" })));
    }

    let sample_rate = q.sample_rate.unwrap_or(TARGET_SAMPLE_RATE);
    let ctx = state.whisper.lock().unwrap().clone().ok_or_else(|| {
        err(StatusCode::SERVICE_UNAVAILABLE, "Whisper model still loading - try again in a moment.")
    })?;

    // Whisper inference is CPU-heavy and blocking; keep it off the async
    // reactor so the server stays responsive.
    let lang = q.lang.clone();
    let prior = headers.get(&STT_PRIOR_HEADER).map(|v| v.as_bytes());
    let prompt = stt_initial_prompt(q.prompt.as_deref(), prior);
    let (text, duration) = tokio::task::spawn_blocking(move || {
        transcribe(&ctx, &samples, sample_rate, &lang, prompt.as_deref())
    })
    .await
    .map_err(|e| internal(format!("Transcription task failed: {e}")))?
    .map_err(|e| internal(format!("Transcription failed: {e}")))?;
    Ok(Json(json!({ "text": text.trim(), "language": q.lang, "duration": duration })))
}

/// A handler failure, answered as `{ error }` with the status.
struct ApiError(StatusCode, String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

type ApiResult<T = Json<Value>> = Result<T, ApiError>;

fn err(code: StatusCode, msg: impl Into<String>) -> ApiError {
    ApiError(code, msg.into())
}

fn bad_request(msg: impl Into<String>) -> ApiError {
    err(StatusCode::BAD_REQUEST, msg)
}

fn internal(msg: impl Into<String>) -> ApiError {
    err(StatusCode::INTERNAL_SERVER_ERROR, msg)
}

fn status_ok() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

/// Fallback when the client sends no `?text=`. The UI always sends text, so
/// this is rarely hit.
const DEFAULT_PREVIEW_TEXT: &str = "Take a slow breath, and let your shoulders soften.";

#[derive(Deserialize)]
struct VoicesQuery {
    engine: Option<String>,
    lang: Option<String>,
}

/// `GET /app/v1/voices` - aggregated Piper + macOS catalogue (or one engine via
/// `?engine=`), optionally filtered by `?lang=`. Off the async reactor because
/// it shells out to `say -v ?` and stats the model dir.
async fn voices(State(state): State<Shared>, Query(q): Query<VoicesQuery>) -> Json<Value> {
    let dir = state.piper_dir.clone();
    let voices = tokio::task::spawn_blocking(move || {
        crate::tts::list_voices(q.engine.as_deref(), q.lang.as_deref(), &dir)
    })
    .await
    .unwrap_or_else(|_| Value::Array(Vec::new()));
    Json(voices)
}

#[derive(Deserialize)]
struct PreviewQuery {
    voice: Option<String>,
    engine: Option<String>,
    text: Option<String>,
    rate: Option<u32>,
}

/// `GET /app/v1/voices/preview` - synthesize one utterance to a WAV. Also the
/// session TTS path the UI streams sentences through, so the AppState model
/// cache matters here, not just for previews.
async fn voices_preview(State(state): State<Shared>, Query(q): Query<PreviewQuery>) -> Response {
    let voice = match q.voice {
        Some(v) if !v.is_empty() => v,
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    let text = q.text.unwrap_or_else(|| DEFAULT_PREVIEW_TEXT.to_string());

    let result = tokio::task::spawn_blocking(move || {
        crate::tts::synth_preview(
            &state.piper_dir,
            &state.piper,
            &voice,
            q.engine.as_deref(),
            &text,
            q.rate,
        )
    })
    .await;

    match result {
        Ok(Ok(bytes)) => ([(header::CONTENT_TYPE, "audio/wav")], bytes).into_response(),
        Ok(Err(e)) => {
            log::warn!("voice preview failed: {e}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
        Err(e) => {
            log::error!("voice preview task failed: {e}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

#[derive(Deserialize)]
struct ModelReq {
    #[serde(default)]
    engine: String,
    #[serde(default)]
    voice: String,
}

/// `POST /app/v1/tts/download-model` - stream a Piper model download
/// (60-105 MB) as NDJSON progress lines.
async fn tts_download_model(
    State(state): State<Shared>,
    Json(req): Json<ModelReq>,
) -> ApiResult<Response> {
    if req.engine.is_empty() || req.voice.is_empty() {
        return Err(bad_request("engine and voice are required"));
    }
    Ok(ndjson_stream(move |send| {
        if let Err(e) = crate::tts::download_model(&state.piper_dir, &req.engine, &req.voice, &mut *send) {
            send(json!({ "status": "error", "error": e }));
        }
    }))
}

/// `POST /app/v1/tts/uninstall-model` - delete a downloaded Piper model.
async fn tts_uninstall_model(State(state): State<Shared>, Json(req): Json<ModelReq>) -> ApiResult {
    if req.voice.is_empty() {
        return Err(bad_request("voice is required"));
    }
    let status = crate::tts::uninstall_model(&state.piper_dir, &req.engine, &req.voice)
        .map_err(bad_request)?;
    Ok(Json(json!({ "status": status })))
}

/// `GET /app/v1/providers` - claude / ollama probes plus env-var checks for the
/// API-key providers, including the Ollama tier/recommendation block. See
/// `crate::providers`.
async fn providers() -> Json<Value> {
    let v = tokio::task::spawn_blocking(crate::providers::providers)
        .await
        .unwrap_or_else(|_| json!({}));
    Json(v)
}

/// `GET /app/v1/models/{provider}` - the provider's live model list, fetched
/// with the BYOK key the UI forwards over loopback as `x-provider-key`. See
/// `providers::models`.
async fn models(
    axum::extract::Path(provider): axum::extract::Path<String>,
    headers: axum::http::HeaderMap,
) -> Json<Value> {
    let key = headers
        .get("x-provider-key")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    // The upstream fetches are synchronous (ureq), same as providers().
    let v = tokio::task::spawn_blocking(move || crate::providers::models(&provider, key.as_deref()))
        .await
        .unwrap_or_else(|_| json!([]));
    Json(v)
}

/// `POST /app/v1/judge` - relay one TypeSafe request under the user's own key
/// (`x-provider-key`). TypeSafe answers no browser origin (CORS), so a sit
/// that brings its own Jev key reaches it through here. The upstream is fixed:
/// this is not a general proxy.
async fn judge(headers: axum::http::HeaderMap, Json(body): Json<Value>) -> ApiResult {
    let key = headers
        .get("x-provider-key")
        .and_then(|v| v.to_str().ok())
        .filter(|k| !k.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| bad_request("x-provider-key required"))?;
    tokio::task::spawn_blocking(move || crate::providers::typesafe_judge(&key, &body))
        .await
        .map_err(|e| internal(format!("judge task failed: {e}")))?
        .map(Json)
        .map_err(|e| err(StatusCode::BAD_GATEWAY, e))
}

/// `POST /app/v1/google-oauth` - desktop Google sign-in via the loopback PKCE
/// flow (meditation-pal-fae). Returns `{code, codeVerifier, redirectUri}` for
/// the UI to finish at the hosted `/cloud/v1/auth/google/desktop`, which holds
/// the client secret. Long-lived: it waits for the user to finish in the
/// browser. See `crate::oauth`.
async fn google_oauth(Json(body): Json<crate::oauth::OauthStart>) -> ApiResult {
    if body.client_id.trim().is_empty() {
        return Err(bad_request("client_id required"));
    }
    let r = crate::oauth::google_loopback(&body.client_id)
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, e))?;
    Ok(Json(json!({
        "code": r.code,
        "codeVerifier": r.code_verifier,
        "redirectUri": r.redirect_uri,
    })))
}

/// `POST /app/v1/ollama/pull` - stream a model pull as NDJSON progress lines.
async fn ollama_pull(Json(req): Json<crate::ollama::ModelReq>) -> ApiResult<Response> {
    if req.model.is_empty() {
        return Err(bad_request("model is required"));
    }
    Ok(ndjson_stream(move |send| {
        if let Err(e) = crate::ollama::pull_stream(&req.model, &mut *send) {
            send(json!({ "status": "error", "error": e }));
        }
    }))
}

/// `POST /app/v1/ollama/delete` - remove a pulled model. `{ ok: true }`, or
/// `{ error }` with a 502 on failure.
async fn ollama_delete(Json(req): Json<crate::ollama::ModelReq>) -> ApiResult {
    if req.model.is_empty() {
        return Err(bad_request("model is required"));
    }
    tokio::task::spawn_blocking(move || crate::ollama::delete(&req.model))
        .await
        .map_err(|e| internal(format!("delete task failed: {e}")))?
        .map_err(|e| err(StatusCode::BAD_GATEWAY, e))?;
    Ok(Json(json!({ "ok": true })))
}

/// Run a blocking, progress-emitting job on a worker thread and stream its
/// events back as NDJSON. `f` gets a `send` closure for `{status: ...}` events;
/// the stream ends when `f` returns.
fn ndjson_stream<F>(f: F) -> Response
where
    F: FnOnce(&mut dyn FnMut(Value)) + Send + 'static,
{
    let (tx, rx) = tokio::sync::mpsc::channel::<Result<String, std::io::Error>>(64);
    tokio::task::spawn_blocking(move || {
        // A client hang-up drops the receiver and sends fail; we just stop
        // reporting.
        let mut send = |v: Value| {
            let _ = tx.blocking_send(Ok(format!("{v}\n")));
        };
        f(&mut send);
    });
    ndjson_response(tokio_stream::wrappers::ReceiverStream::new(rx))
}

fn ndjson_response<S>(lines: S) -> Response
where
    S: tokio_stream::Stream<Item = Result<String, std::io::Error>> + Send + 'static,
{
    Response::builder()
        .header(header::CONTENT_TYPE, "application/x-ndjson")
        .header(header::CACHE_CONTROL, "no-cache")
        .body(axum::body::Body::from_stream(lines))
        .expect("build ndjson response")
}

/// `POST /app/v1/ollama/restart` - restart the local daemon, streaming progress
/// until the version endpoint answers again.
async fn ollama_restart() -> Response {
    ndjson_stream(|send| crate::ollama_tools::restart_stream(send))
}

/// `POST /app/v1/ollama/upgrade` - upgrade an existing install (brew on macOS,
/// install.sh on Linux). 400 + a download URL where there's no automatic path
/// (Windows, or macOS without Homebrew); otherwise streams.
async fn ollama_upgrade() -> Response {
    if let Some((error, download_url)) = crate::ollama_tools::upgrade_precheck() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": error, "download_url": download_url })),
        )
            .into_response();
    }
    ndjson_stream(|send| crate::ollama_tools::upgrade_stream(send))
}

/// `POST /app/v1/install/{tool}` - install an external tool (only `ollama`;
/// Piper is compiled in). Streams progress; 400 + download URL when there's no
/// automatic path.
async fn install_tool(axum::extract::Path(tool): axum::extract::Path<String>) -> Response {
    if let Err((status, error, download_url)) = crate::ollama_tools::install_precheck(&tool) {
        let code = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST);
        let mut body = json!({ "error": error });
        if let Some(url) = download_url {
            body["download_url"] = json!(url);
        }
        return (code, Json(body)).into_response();
    }
    ndjson_stream(move |send| crate::ollama_tools::install_stream(&tool, send))
}

#[cfg(target_os = "macos")]
const OPENER: &str = "open";
#[cfg(target_os = "windows")]
const OPENER: &str = "explorer";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const OPENER: &str = "xdg-open";

/// A detached spawn's outcome as `{status:"ok"}`, or a 500 naming what failed.
/// The user just wants the window to appear, so nothing waits on it.
fn spawned(cmd: &mut std::process::Command, what: &str) -> ApiResult {
    cmd.spawn()
        .map(|_| status_ok())
        .map_err(|e| internal(format!("could not {what}: {e}")))
}

fn reveal_dir(path: &Path) -> ApiResult {
    let _ = std::fs::create_dir_all(path); // best-effort; the dir may not exist yet
    spawned(std::process::Command::new(OPENER).arg(path), "open folder")
}

/// `POST /app/v1/open-session-file/{id}` - highlight one saved session's JSON
/// file in the file browser (macOS `open -R` and Windows `explorer /select,`
/// select it; Linux has no portable "select" flag, so it opens the parent dir).
/// 404 if it hasn't been written yet, so the UI can fail-soft.
async fn open_session_file(
    State(state): State<Shared>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> ApiResult {
    let path = session_path(&state, &id)?;
    if !path.exists() {
        return Err(err(StatusCode::NOT_FOUND, "session file not found"));
    }
    let mut cmd = std::process::Command::new(OPENER);
    #[cfg(target_os = "macos")]
    cmd.arg("-R").arg(&path);
    #[cfg(target_os = "windows")]
    cmd.arg(format!("/select,{}", path.display()));
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    cmd.arg(path.parent().unwrap_or(path.as_path()));
    spawned(&mut cmd, "reveal file")
}

/// `POST /app/v1/open-config-folder` - reveal the app's data directory. The TS
/// UI also pings this route with `OPTIONS` to decide whether to show the "Open
/// config folder" button; axum answers 405, which the detector counts as "route
/// exists", so registering the POST is enough.
async fn open_config_folder(State(state): State<Shared>) -> ApiResult {
    reveal_dir(&state.data_dir)
}

/// `POST /app/v1/open-sessions-folder` - reveal the session-logs dir, created
/// on first save.
async fn open_sessions_folder(State(state): State<Shared>) -> ApiResult {
    reveal_dir(&state.sessions_dir)
}

/// `POST /app/v1/open-voice-settings` - open macOS System Settings to the Spoken
/// Content pane, where Premium voices are installed. Other OSes get a 400 so
/// the UI can hide the button or fail-soft.
async fn open_voice_settings() -> ApiResult {
    if !cfg!(target_os = "macos") {
        return Err(bad_request("macOS only"));
    }
    spawned(
        std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.universalaccess?TextToSpeech"),
        "open settings",
    )
}

/// `GET /app/v1/mic-permission` - whether opening the microphone would raise
/// the OS prompt: `granted`, `prompt`, `denied`, or `unknown` where the shell
/// can't tell and the webview's own answer stands.
///
/// The UI asks before it listens for "begin" on the setup screen, which must
/// not be the thing that raises a prompt (ui/src/voice-start.ts). On macOS the
/// webview can't answer: WKWebView reports `prompt` until the page has
/// captured once in this launch, whatever the system grant says, because wry
/// answers the webview-level request itself and the real decision is TCC's.
async fn mic_permission() -> Json<Value> {
    Json(json!({ "status": mic_authorization() }))
}

#[cfg(target_os = "macos")]
fn mic_authorization() -> &'static str {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};

    #[link(name = "AVFoundation", kind = "framework")]
    extern "C" {
        static AVMediaTypeAudio: *const AnyObject;
    }

    // +[AVCaptureDevice authorizationStatusForMediaType:] reads the grant and
    // never prompts (requestAccessForMediaType: is the call that does).
    let status: isize = unsafe {
        msg_send![class!(AVCaptureDevice), authorizationStatusForMediaType: AVMediaTypeAudio]
    };
    // AVAuthorizationStatus: notDetermined, restricted, denied, authorized.
    match status {
        0 => "prompt",
        1 | 2 => "denied",
        3 => "granted",
        _ => "unknown",
    }
}

#[cfg(not(target_os = "macos"))]
fn mic_authorization() -> &'static str {
    "unknown"
}

#[cfg(test)]
mod mic_permission_tests {
    use super::*;

    /// The macOS arm sends an Objective-C message through a hand-written
    /// declaration; a wrong selector or type is a crash at run time, not a
    /// compile error, so run it.
    #[test]
    fn reads_the_grant_without_crashing() {
        assert!(["granted", "prompt", "denied", "unknown"].contains(&mic_authorization()));
    }
}

/// Session ids are `YYYY-MM-DD-HHMMSS`, but the client is untrusted, so allow
/// only a safe filename charset. This is what keeps `{id}` from escaping the
/// sessions dir: `..`, `/`, NUL and friends are all rejected.
fn safe_session_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn session_path(state: &AppState, id: &str) -> ApiResult<PathBuf> {
    if safe_session_id(id) {
        Ok(state.sessions_dir.join(format!("{id}.json")))
    } else {
        Err(bad_request("bad session id"))
    }
}

/// `POST /app/v1/stt-clips/{dir}/{name}/{kind}` - write one file of a developer
/// speech-clip capture (ui stt-clip-recorder.ts) to
/// `<data>/stt-clips/<dir>/<name>.<kind>`. The webview can't download a blob,
/// so the desktop saves each clip as it is transcribed. `kind` is `wav` or
/// `json`; the other two segments are plain ids, so nothing can be written elsewhere.
async fn stt_clip_put(
    State(state): State<Shared>,
    axum::extract::Path((dir, name, kind)): axum::extract::Path<(String, String, String)>,
    body: Bytes,
) -> ApiResult {
    if !safe_session_id(&dir) || !safe_session_id(&name) || !(kind == "wav" || kind == "json") {
        return Err(bad_request("bad clip name"));
    }
    let folder = state.data_dir.join("stt-clips").join(&dir);
    std::fs::create_dir_all(&folder)
        .map_err(|e| internal(format!("could not create clip folder: {e}")))?;
    std::fs::write(folder.join(format!("{name}.{kind}")), &body)
        .map_err(|e| internal(format!("could not save clip: {e}")))?;
    Ok(status_ok())
}

/// `GET /app/v1/sessions` - saved session ids (filenames sans `.json`).
async fn sessions_list(State(state): State<Shared>) -> Json<Value> {
    let ids: Vec<String> = std::fs::read_dir(&state.sessions_dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            name.to_string_lossy().strip_suffix(".json").map(str::to_string)
        })
        .collect();
    Json(json!({ "ids": ids }))
}

/// `GET /app/v1/sessions/{id}` - read one session's JSON (404 if absent).
async fn sessions_get(
    State(state): State<Shared>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> Response {
    // Plain-text 400, unlike the JSON `{error}` everywhere else.
    let Ok(path) = session_path(&state, &id) else {
        return (StatusCode::BAD_REQUEST, "bad session id").into_response();
    };
    match std::fs::read(&path) {
        Ok(bytes) => ([(header::CONTENT_TYPE, "application/json")], bytes).into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

/// `PUT /app/v1/sessions/{id}` - write one session's JSON (body is the state).
async fn sessions_put(
    State(state): State<Shared>,
    axum::extract::Path(id): axum::extract::Path<String>,
    body: Bytes,
) -> ApiResult {
    let path = session_path(&state, &id)?;
    let _ = std::fs::create_dir_all(&state.sessions_dir);
    std::fs::write(&path, &body).map_err(|e| internal(format!("could not save session: {e}")))?;
    Ok(status_ok())
}

/// `DELETE /app/v1/sessions/{id}` - remove one session's JSON (idempotent).
async fn sessions_delete(
    State(state): State<Shared>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> ApiResult {
    let path = session_path(&state, &id)?;
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(status_ok()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(status_ok()),
        Err(e) => Err(internal(format!("could not delete session: {e}"))),
    }
}

#[derive(Deserialize)]
struct ProbeQuery {
    model: Option<String>,
}

/// The `claude` CLI's cwd: an empty, app-owned scratch dir (why: `llm::claude_command`).
fn claude_cwd(state: &AppState) -> PathBuf {
    let cwd = state.data_dir.join("claude-cwd");
    let _ = std::fs::create_dir_all(&cwd);
    cwd
}

/// `GET /app/v1/llm/claude_proxy/probe?model=<id>` - can the local Claude
/// subscription serve `<id>` right now? Runs a cached probe against the `claude`
/// CLI (`crate::llm::claude_probe`) so the UI can grey out a model Anthropic has
/// pulled from subscriptions before offering it. Returns `{model, status}`,
/// status one of available/unavailable/cli_missing/unknown.
async fn llm_claude_proxy_probe(
    State(state): State<Shared>,
    Query(q): Query<ProbeQuery>,
) -> ApiResult {
    let model = q.model.unwrap_or_default();
    if model.trim().is_empty() {
        return Err(bad_request("model required"));
    }
    Ok(Json(crate::llm::claude_probe(&model, &claude_cwd(&state)).await))
}

/// `POST /app/v1/llm/claude_proxy/complete` - run one `claude` CLI completion
/// for the "Anthropic (Subscription)" provider. Desktop-only by nature, since
/// it needs the authenticated CLI. See `crate::llm`.
async fn llm_claude_proxy_complete(
    State(state): State<Shared>,
    Json(req): Json<crate::llm::CompleteRequest>,
) -> ApiResult {
    crate::llm::claude_complete(req, &claude_cwd(&state)).await.map(Json).map_err(proxy_err)
}

/// `POST /app/v1/llm/claude_proxy/stream` - the same reply as it is written, as
/// NDJSON. See `crate::claude_stream`.
async fn llm_claude_proxy_stream(
    State(state): State<Shared>,
    Json(req): Json<crate::llm::CompleteRequest>,
) -> Result<Response, ApiError> {
    use tokio_stream::StreamExt;
    let rx = crate::claude_stream::claude_stream(req, &claude_cwd(&state)).await.map_err(proxy_err)?;
    let lines = tokio_stream::wrappers::ReceiverStream::new(rx)
        .map(|v| Ok::<_, std::io::Error>(format!("{v}\n")));
    Ok(ndjson_response(lines))
}

fn proxy_err(e: crate::llm::ProxyError) -> ApiError {
    err(StatusCode::from_u16(e.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR), e.message)
}

fn transcribe(
    ctx: &WhisperContext,
    samples: &[f32],
    sample_rate: u32,
    lang: &str,
    prompt: Option<&str>,
) -> Result<(String, f64), String> {
    // The TS client downsamples to the 16 kHz mono whisper.cpp wants before
    // POSTing, so guard the assumption rather than resample here.
    if sample_rate != TARGET_SAMPLE_RATE {
        return Err(format!(
            "expected {TARGET_SAMPLE_RATE} Hz audio, got {sample_rate} Hz"
        ));
    }
    let duration = samples.len() as f64 / sample_rate as f64;
    // whisper.cpp returns nothing for under 100 ms, and under 201 samples its
    // mel padding reads past the end of the buffer. Padding the clip out would
    // be worse than an empty answer: a prompted decode of a sliver plus
    // silence is where Whisper continues its prompt with words nobody said.
    if samples.len() < MIN_WHISPER_SAMPLES {
        return Ok((String::new(), duration));
    }

    let _busy = crate::crash::busy(crate::crash::Phase::Whisper);
    // A fresh state per request: whisper.cpp keeps the initial prompt and the
    // decoded text on it (prompt_past), so a reused state could carry one
    // request's prompt into the next.
    let mut wstate = ctx.create_state().map_err(|e| e.to_string())?;
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_language(Some(lang));
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    if let Some(p) = prompt {
        params.set_initial_prompt(p);
    }

    wstate.full(params, samples).map_err(|e| e.to_string())?;

    let n = wstate.full_n_segments();
    let mut text = String::new();
    for i in 0..n {
        if let Some(segment) = wstate.get_segment(i) {
            let piece = segment.to_str_lossy().map_err(|e| e.to_string())?;
            text.push_str(piece.as_ref());
        }
    }
    // The model can stop partway through a character (seen in zh); what is
    // left of it decodes to U+FFFD, which nobody said.
    text.truncate(text.trim_end_matches('\u{FFFD}').len());
    Ok((text, duration))
}

/// 100 ms at TARGET_SAMPLE_RATE, whisper.cpp's own floor (whisper_full_with_state).
const MIN_WHISPER_SAMPLES: usize = TARGET_SAMPLE_RATE as usize / 10;

#[cfg(test)]
mod stt_prompt_tests {
    use super::*;

    fn query(uri: &str) -> SttQuery {
        Query::<SttQuery>::try_from_uri(&uri.parse().unwrap()).unwrap().0
    }

    #[test]
    fn reads_the_prompt_param() {
        let q = query("/stt/whisper?sample_rate=16000&format=i16&prompt=Felt%20sense%2C%20noting.");
        assert_eq!(q.prompt.as_deref(), Some("Felt sense, noting."));
        assert_eq!(query("/stt/whisper?sample_rate=16000&format=i16").prompt, None);
    }

    #[test]
    fn passes_an_ordinary_prompt_through() {
        let p = "Exploration, noting, felt sense. Twenty minutes, no timer.";
        assert_eq!(stt_prompt(Some(p)).as_deref(), Some(p));
        assert_eq!(stt_prompt(Some("探索，标记。")).as_deref(), Some("探索，标记。"));
    }

    #[test]
    fn drops_an_empty_prompt() {
        assert_eq!(stt_prompt(None), None);
        assert_eq!(stt_prompt(Some("")), None);
        assert_eq!(stt_prompt(Some(" \n\t\0 ")), None);
    }

    #[test]
    fn blanks_control_characters() {
        assert_eq!(stt_prompt(Some("felt\0sense\nnoting")).as_deref(), Some("felt sense noting"));
    }

    #[test]
    fn keeps_the_tail_of_a_long_prompt() {
        let long = format!("{}twenty minutes", "x".repeat(2000));
        let kept = stt_prompt(Some(&long)).unwrap();
        assert_eq!(kept.chars().count(), MAX_STT_PROMPT_CHARS);
        assert!(kept.ends_with("twenty minutes"));
        // Counted in characters, not bytes: a CJK prompt isn't cut to a third.
        let zh = "探".repeat(MAX_STT_PROMPT_CHARS + 10);
        assert_eq!(stt_prompt(Some(&zh)).unwrap().chars().count(), MAX_STT_PROMPT_CHARS);
    }

    fn initial(query: Option<&str>, prior: Option<&str>) -> Option<String> {
        stt_initial_prompt(query, prior.map(str::as_bytes))
    }

    #[test]
    fn initial_prompt_takes_either_source_alone() {
        assert_eq!(initial(None, None), None);
        assert_eq!(initial(Some("Felt sense, noting."), None).as_deref(), Some("Felt sense, noting."));
        assert_eq!(
            initial(None, Some("I%20notice%20a%20warmth%2C%20and")).as_deref(),
            Some("I notice a warmth, and")
        );
        assert_eq!(initial(None, Some("")), None);
    }

    #[test]
    fn initial_prompt_puts_the_prior_after_the_query() {
        assert_eq!(
            initial(Some("Felt sense, noting."), Some("and%20then")).as_deref(),
            Some("Felt sense, noting. and then")
        );
    }

    #[test]
    fn initial_prompt_decodes_non_ascii_prior() {
        // encodeURIComponent("胸口有点暖，")
        let prior = "%E8%83%B8%E5%8F%A3%E6%9C%89%E7%82%B9%E6%9A%96%EF%BC%8C";
        assert_eq!(initial(None, Some(prior)).as_deref(), Some("胸口有点暖，"));
    }

    #[test]
    fn initial_prompt_survives_malformed_encoding() {
        // A bad escape stays literal; a cut-off UTF-8 sequence decodes lossily.
        assert_eq!(initial(None, Some("100%zz")).as_deref(), Some("100%zz"));
        assert_eq!(initial(None, Some("warm%E8%83")).as_deref(), Some("warm\u{FFFD}"));
        // Raw bytes no encoder would send, and encoded controls, are cleaned too.
        assert_eq!(
            stt_initial_prompt(None, Some(&b"felt\xffsense%00noting%0A"[..])).as_deref(),
            Some("felt\u{FFFD}sense noting")
        );
    }

    #[test]
    fn initial_prompt_keeps_the_prior_when_too_long() {
        let query = "x".repeat(MAX_STT_PROMPT_CHARS);
        let kept = initial(Some(&query), Some("and%20then%20the%20breath")).unwrap();
        assert_eq!(kept.chars().count(), MAX_STT_PROMPT_CHARS);
        assert!(kept.ends_with(" and then the breath"));
        let long_prior = format!("{}%20end", "%E6%9A%96".repeat(MAX_STT_PROMPT_CHARS));
        let kept = initial(None, Some(&long_prior)).unwrap();
        assert_eq!(kept.chars().count(), MAX_STT_PROMPT_CHARS);
        assert!(kept.ends_with("暖 end"));
    }

    /// Runs the real decoder: a prompted request, then an unprompted one on the
    /// same context, must transcribe like an unprompted request that never saw
    /// the prompt. Needs a model file, so ignored by default:
    /// `ALOUD_WHISPER_MODEL=<ggml-*.bin> cargo test prompt_stays_in_its_request -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn prompt_stays_in_its_request() {
        let model = std::env::var("ALOUD_WHISPER_MODEL").expect("set ALOUD_WHISPER_MODEL");
        whisper_rs::install_logging_hooks();
        let ctx = WhisperContext::new_with_params(&model, WhisperContextParameters::default())
            .expect("load model");
        // Three seconds of quiet room noise (a fixed LCG, so every run matches).
        let mut seed: u32 = 1;
        let noise: Vec<f32> = (0..3 * TARGET_SAMPLE_RATE)
            .map(|_| {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                ((seed >> 8) as f32 / (1u32 << 24) as f32 - 0.5) * 0.01
            })
            .collect();
        let prompt = "Exploration, noting, felt sense. Twenty minutes, no timer.";
        let run = |p: Option<&str>| transcribe(&ctx, &noise, TARGET_SAMPLE_RATE, "en", p).unwrap().0;
        let before = run(None);
        let prompted = run(Some(prompt));
        let after = run(None);
        println!("unprompted: {before:?}\nprompted:   {prompted:?}\nafter:      {after:?}");
        assert_eq!(after, before);
    }
}
