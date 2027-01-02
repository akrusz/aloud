//! `/app/v1/llm/claude_proxy/stream`: a `claude` CLI reply as it is written,
//! from a process started before it was asked for.
//!
//! The CLI takes about a second to start, and a one-shot run (`llm.rs`) prints
//! nothing until the reply is whole. In `stream-json` mode it starts, waits for
//! its prompt on stdin and prints each piece as it arrives. So each request
//! leaves the next one's process waiting (`WAITING`), started with the same
//! model and system prompt. One process still serves one request: what the
//! model is sent is the same as from a one-shot run.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::mpsc;
use tokio::time::timeout;

use crate::llm::{
    self, claude_args, CompleteRequest, ProxyError, SAFE_MODE_REJECTED, TIMEOUT,
};

/// How long a process waits for a request before it is let go. It holds about
/// 140 MB and no quota (measured 2027-01-01, CLI 2.1.358); past this, the next
/// reply pays for a start.
const IDLE_LIMIT: Duration = Duration::from_secs(10 * 60);

/// Set once the installed CLI has rejected the streaming flags: replies then
/// come whole from the one-shot run, for the app's run.
static STREAM_REJECTED: AtomicBool = AtomicBool::new(false);

static POOL: Pool = Pool { waiting: Mutex::new(None), started: AtomicU64::new(0) };

/// What a process was started with, all of it fixed at its start.
#[derive(Clone, PartialEq, Eq)]
struct Key {
    binary: PathBuf,
    cwd: PathBuf,
    model: String,
    system: Option<String>,
    safe_mode: bool,
}

struct Pool {
    waiting: Mutex<Option<(u64, Key, Child)>>,
    started: AtomicU64,
}

impl Pool {
    /// The waiting process, if it was started for `key` and still runs. One
    /// started for anything else is let go.
    fn take(&self, key: &Key) -> Option<Child> {
        let (_, had, mut child) = self.waiting.lock().unwrap().take()?;
        if !matches!(child.try_wait(), Ok(None)) {
            return None;
        }
        if had == *key {
            return Some(child);
        }
        retire(child);
        None
    }

    /// Start the next request's process, to wait at most `idle`.
    fn start_next(&'static self, key: Key, idle: Duration) {
        let Ok(child) = spawn(&key) else { return };
        let id = self.started.fetch_add(1, Ordering::Relaxed);
        let before = self.waiting.lock().unwrap().replace((id, key, child));
        if let Some((.., before)) = before {
            retire(before);
        }
        tokio::spawn(async move {
            tokio::time::sleep(idle).await;
            let idle = self.waiting.lock().unwrap().take_if(|(w, ..)| *w == id);
            if let Some((.., child)) = idle {
                retire(child);
            }
        });
    }
}

/// Let a process that has nothing to do go: it exits by itself once its stdin
/// closes, and is killed (kill_on_drop) only if it doesn't.
fn retire(mut child: Child) {
    drop(child.stdin.take());
    tokio::spawn(async move {
        let _ = timeout(Duration::from_secs(10), child.wait()).await;
    });
}

fn stream_command(key: &Key) -> Command {
    let mut cmd = claude_args(&key.binary, &key.cwd, &key.model, key.safe_mode);
    cmd.args(["--input-format", "stream-json", "--output-format", "stream-json"])
        // `-p` refuses stream-json without it.
        .arg("--verbose")
        .arg("--include-partial-messages");
    if let Some(system) = &key.system {
        cmd.args(["--system-prompt", system]);
    }
    cmd.stdin(Stdio::piped());
    cmd
}

fn spawn(key: &Key) -> std::io::Result<Child> {
    stream_command(key).spawn()
}

/// How one process's run ended, when not with a whole reply.
enum Ended {
    /// The client hung up.
    Gone,
    /// It doesn't know a flag it was given; what it printed.
    UnknownOption(String),
    Failed(String),
}

/// Answer `req`, sending `{"text"}` for each piece, then `{"done": true,
/// "finish_reason", "tokens_used"}` or `{"error"}`. An error here is one from
/// before anything was run.
pub async fn claude_stream(
    req: CompleteRequest,
    cwd: &Path,
) -> Result<mpsc::Receiver<Value>, ProxyError> {
    req.check()?;
    let binary = llm::claude_binary()?;
    let cwd = cwd.to_path_buf();
    let (tx, rx) = mpsc::channel(64);
    tokio::spawn(async move {
        answer(&POOL, &STREAM_REJECTED, &SAFE_MODE_REJECTED, binary, cwd, req, tx).await;
    });
    Ok(rx)
}

async fn answer(
    pool: &'static Pool,
    stream_rejected: &AtomicBool,
    safe_mode_rejected: &AtomicBool,
    binary: PathBuf,
    cwd: PathBuf,
    req: CompleteRequest,
    tx: mpsc::Sender<Value>,
) {
    let prompt = req.prompt();
    // Three at most: a waiting process that turns out to be dead, a CLI too old
    // for `--safe-mode`, then the run that answers.
    for _ in 0..3 {
        if stream_rejected.load(Ordering::Relaxed) {
            break;
        }
        let key = Key {
            binary: binary.clone(),
            cwd: cwd.clone(),
            model: req.model().to_string(),
            system: req.system().map(String::from),
            safe_mode: !safe_mode_rejected.load(Ordering::Relaxed),
        };
        let waiting = pool.take(&key);
        let waited = waiting.is_some();
        let child = match waiting.map_or_else(|| spawn(&key), Ok) {
            Ok(child) => child,
            Err(e) => {
                let _ = tx.send(json!({ "error": format!("failed to run claude: {e}") })).await;
                return;
            }
        };
        let mut said = false;
        let run = run_one(child, &prompt, &tx, &mut said, || pool.start_next(key, IDLE_LIMIT));
        let ended = match timeout(TIMEOUT, run).await {
            Ok(Ok(())) | Ok(Err(Ended::Gone)) => return,
            Ok(Err(ended)) => ended,
            Err(_) => Ended::Failed("claude CLI timed out".to_string()),
        };
        match ended {
            Ended::UnknownOption(stderr) if stderr.contains("--safe-mode") => {
                safe_mode_rejected.store(true, Ordering::Relaxed);
            }
            Ended::UnknownOption(_) => stream_rejected.store(true, Ordering::Relaxed),
            // It may have died waiting; a fresh one may not.
            Ended::Failed(_) if waited && !said => {}
            Ended::Failed(detail) => {
                let _ = tx.send(json!({ "error": detail })).await;
                return;
            }
            Ended::Gone => return,
        }
    }
    // A CLI too old to stream: the whole reply, from a one-shot run.
    let whole = tokio::select! {
        r = llm::complete_with(&binary, &cwd, &req) => r,
        () = tx.closed() => return,
    };
    match whole {
        Ok(body) => {
            let _ = tx.send(json!({ "text": body["text"] })).await;
            let _ = tx
                .send(json!({
                    "done": true,
                    "finish_reason": body["finish_reason"],
                    "tokens_used": body["tokens_used"],
                }))
                .await;
        }
        Err(e) => {
            let _ = tx.send(json!({ "error": e.message })).await;
        }
    }
}

/// Put `prompt` to `child` and pass its reply on. `asked` is called once the
/// prompt is in.
async fn run_one(
    mut child: Child,
    prompt: &str,
    tx: &mpsc::Sender<Value>,
    said: &mut bool,
    asked: impl FnOnce(),
) -> Result<(), Ended> {
    let mut stdin = child.stdin.take().expect("stdin is piped");
    let mut lines = BufReader::new(child.stdout.take().expect("stdout is piped")).lines();
    let mut stderr = child.stderr.take().expect("stderr is piped");
    let message = json!({ "type": "user", "message": { "role": "user", "content": prompt } });
    // A CLI that has already exited refuses this; what it printed says why.
    let wrote = stdin.write_all(format!("{message}\n").as_bytes()).await.is_ok();
    // Closed, so that it exits once it has answered.
    drop(stdin);
    if wrote {
        asked();
    }
    loop {
        let line = tokio::select! {
            line = lines.next_line() => line,
            () = tx.closed() => return Err(Ended::Gone),
        };
        let Ok(Some(line)) = line else { break };
        let Ok(event) = serde_json::from_str::<Value>(&line) else { continue };
        if let Some(text) = text_delta(&event) {
            *said = true;
            tx.send(json!({ "text": text })).await.map_err(|_| Ended::Gone)?;
        } else if event["type"] == "result" {
            if llm::is_error(&event) {
                let detail = llm::error_detail(&event).unwrap_or("unknown");
                return Err(Ended::Failed(format!("claude CLI error: {detail}")));
            }
            if !*said {
                let text = event["result"].as_str().unwrap_or("");
                tx.send(json!({ "text": text })).await.map_err(|_| Ended::Gone)?;
            }
            let done = json!({
                "done": true,
                "finish_reason": event["stop_reason"],
                "tokens_used": llm::tokens_used(&event),
            });
            let sent = tx.send(done).await.map_err(|_| Ended::Gone);
            retire(child);
            return sent;
        }
    }
    let mut detail = String::new();
    let _ = stderr.read_to_string(&mut detail).await;
    let detail = detail.trim().to_string();
    if detail.contains("unknown option") {
        return Err(Ended::UnknownOption(detail));
    }
    Err(Ended::Failed(if detail.is_empty() {
        "claude CLI ended without a reply".to_string()
    } else {
        format!("claude CLI failed: {detail}")
    }))
}

/// The reply's own words in a `--include-partial-messages` event, its thinking
/// left out.
fn text_delta(event: &Value) -> Option<&str> {
    let delta = &event["event"]["delta"];
    (event["type"] == "stream_event" && delta["type"] == "text_delta")
        .then(|| delta["text"].as_str())
        .flatten()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// A stand-in `claude` that logs each start and each prompt, and runs
    /// `body` with the prompt in `$line`. `reject` names a flag it refuses.
    struct Fake {
        binary: PathBuf,
        dir: PathBuf,
        pool: &'static Pool,
        stream_rejected: AtomicBool,
        safe_mode_rejected: AtomicBool,
    }

    const OK: &str = r#"
echo '{"type":"system","subtype":"init"}'
echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hm"}}}'
echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello. "}}}'
echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"And now?"}}}'
echo '{"type":"result","is_error":false,"result":"Hello. And now?","stop_reason":"end_turn","usage":{"input_tokens":3,"output_tokens":4}}'"#;

    impl Fake {
        fn new(name: &str, reject: &str, body: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("aloud-claude-stream-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let log = dir.join("log");
            let script = format!(
                "#!/bin/sh\necho \"start $*\" >> '{log}'\n\
                 for a in \"$@\"; do if [ \"$a\" = \"{reject}\" ]; then echo \"error: unknown option '$a'\" >&2; exit 1; fi; done\n\
                 case \"$*\" in *stream-json*) ;; *) printf '%s' '{{\"result\":\"Whole.\",\"stop_reason\":\"end_turn\"}}'; exit 0;; esac\n\
                 read -r line || {{ echo 'let go' >> '{log}'; exit 0; }}\n\
                 echo \"prompt $line\" >> '{log}'\n{body}\n",
                log = log.display(),
            );
            let binary = dir.join("claude");
            std::fs::write(&binary, script).unwrap();
            std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();
            let pool = Box::leak(Box::new(Pool {
                waiting: Mutex::new(None),
                started: AtomicU64::new(0),
            }));
            Self {
                binary,
                dir,
                pool,
                stream_rejected: AtomicBool::new(false),
                safe_mode_rejected: AtomicBool::new(false),
            }
        }

        async fn ask(&self, system: &str, said: &str) -> Vec<Value> {
            let req: CompleteRequest = serde_json::from_value(json!({
                "messages": [{ "role": "user", "content": said }],
                "system": system,
                "model": "haiku",
            }))
            .unwrap();
            let (tx, mut rx) = mpsc::channel(64);
            answer(
                self.pool,
                &self.stream_rejected,
                &self.safe_mode_rejected,
                self.binary.clone(),
                self.dir.clone(),
                req,
                tx,
            )
            .await;
            let mut got = Vec::new();
            while let Some(v) = rx.recv().await {
                got.push(v);
            }
            got
        }

        /// The log once it holds `n` lines starting with `what`.
        async fn log_with(&self, n: usize, what: &str) -> Vec<String> {
            for _ in 0..200 {
                let log = std::fs::read_to_string(self.dir.join("log")).unwrap_or_default();
                let lines: Vec<String> = log.lines().map(String::from).collect();
                if lines.iter().filter(|l| l.starts_with(what)).count() >= n {
                    return lines;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            panic!("never {n} of {what:?}: {:?}", std::fs::read_to_string(self.dir.join("log")));
        }
    }

    impl Drop for Fake {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn text(got: &[Value]) -> String {
        got.iter().filter_map(|v| v["text"].as_str()).collect()
    }

    #[tokio::test]
    async fn passes_the_words_on_as_they_come_and_leaves_the_thinking_out() {
        let fake = Fake::new("words", "-", OK);
        let got = fake.ask("calm", "hi").await;
        assert_eq!(
            got,
            [
                json!({ "text": "Hello. " }),
                json!({ "text": "And now?" }),
                json!({ "done": true, "finish_reason": "end_turn", "tokens_used": 7 }),
            ]
        );
    }

    #[tokio::test]
    async fn the_next_reply_comes_from_the_process_already_waiting() {
        let fake = Fake::new("waiting", "-", OK);
        fake.ask("calm", "one").await;
        let log = fake.log_with(2, "start").await;
        assert_eq!(log.iter().filter(|l| l.starts_with("prompt")).count(), 1, "{log:?}");
        assert_eq!(text(&fake.ask("calm", "two").await), "Hello. And now?");
        let log = fake.log_with(3, "start").await;
        let prompts: Vec<_> = log.iter().filter(|l| l.starts_with("prompt")).collect();
        assert!(prompts.len() == 2 && prompts[1].contains("two"), "{log:?}");
    }

    #[tokio::test]
    async fn one_started_for_another_system_prompt_is_let_go() {
        let fake = Fake::new("other", "-", OK);
        fake.ask("calm", "one").await;
        fake.log_with(2, "start").await;
        fake.ask("brisk", "two").await;
        let log = fake.log_with(1, "let go").await;
        let answered = log.iter().position(|l| l.contains("prompt") && l.contains("two")).unwrap();
        assert!(log[..answered].iter().any(|l| l.contains("--system-prompt brisk")), "{log:?}");
    }

    #[tokio::test]
    async fn one_that_waited_too_long_is_let_go() {
        let fake = Fake::new("idle", "-", OK);
        let key = Key {
            binary: fake.binary.clone(),
            cwd: fake.dir.clone(),
            model: "haiku".into(),
            system: None,
            safe_mode: true,
        };
        fake.pool.start_next(key.clone(), Duration::from_millis(100));
        fake.log_with(1, "let go").await;
        assert!(fake.pool.take(&key).is_none());
    }

    #[tokio::test]
    async fn a_process_that_died_waiting_costs_a_start_and_no_error() {
        let fake = Fake::new("died", "-", OK);
        fake.ask("calm", "one").await;
        fake.log_with(2, "start").await;
        if let Some((_, _, child)) = fake.pool.waiting.lock().unwrap().as_mut() {
            child.start_kill().unwrap();
        }
        assert_eq!(text(&fake.ask("calm", "two").await), "Hello. And now?");
    }

    #[tokio::test]
    async fn a_cli_too_old_for_safe_mode_answers_without_it() {
        let fake = Fake::new("old-safe", "--safe-mode", OK);
        assert_eq!(text(&fake.ask("calm", "one").await), "Hello. And now?");
        assert!(fake.safe_mode_rejected.load(Ordering::Relaxed));
        assert!(!fake.stream_rejected.load(Ordering::Relaxed));
    }

    #[tokio::test]
    async fn a_cli_too_old_to_stream_answers_whole_and_is_remembered() {
        let fake = Fake::new("old-stream", "--include-partial-messages", OK);
        let got = fake.ask("calm", "one").await;
        assert_eq!(text(&got), "Whole.");
        assert_eq!(got.last().unwrap()["done"], true);
        assert!(fake.stream_rejected.load(Ordering::Relaxed));
        let before = fake.log_with(2, "start").await.len();
        fake.ask("calm", "two").await;
        let log = fake.log_with(3, "start").await;
        assert!(!log[before..].iter().any(|l| l.contains("stream-json")), "{log:?}");
    }

    #[tokio::test]
    async fn an_error_in_the_result_is_an_error() {
        let fake = Fake::new(
            "limit",
            "-",
            r#"echo '{"type":"result","is_error":true,"result":"Claude usage limit reached"}'"#,
        );
        let got = fake.ask("calm", "one").await;
        assert_eq!(got.len(), 1, "{got:?}");
        assert!(got[0]["error"].as_str().unwrap().contains("usage limit"));
    }

    #[tokio::test]
    async fn a_client_that_hangs_up_ends_the_run() {
        let fake = Fake::new("gone", "-", "sleep 30\necho late >> late");
        let req: CompleteRequest =
            serde_json::from_value(json!({ "messages": [{ "role": "user", "content": "hi" }] }))
                .unwrap();
        let (tx, rx) = mpsc::channel(4);
        let run = answer(
            fake.pool,
            &fake.stream_rejected,
            &fake.safe_mode_rejected,
            fake.binary.clone(),
            fake.dir.clone(),
            req,
            tx,
        );
        let hang_up = async {
            fake.log_with(1, "prompt").await;
            drop(rx);
        };
        timeout(Duration::from_secs(5), async { tokio::join!(run, hang_up) })
            .await
            .expect("the run ends with its client");
    }

    /// Real CLI, two replies: the second from the waiting process. Spends
    /// subscription quota; run with
    /// `cargo test claude_stream_live -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn claude_stream_live() {
        for turn in ["I notice some warmth in my chest.", "It spreads a little."] {
            let req: CompleteRequest = serde_json::from_value(json!({
                "messages": [{ "role": "user", "content": turn }],
                "system": "You are a meditation facilitator. Reply in two short sentences.",
                "model": "haiku",
            }))
            .unwrap();
            let from = std::time::Instant::now();
            let mut rx = claude_stream(req, &std::env::temp_dir()).await.unwrap();
            let (mut first, mut words, mut done) = (None, String::new(), false);
            while let Some(v) = rx.recv().await {
                assert!(v["error"].is_null(), "{v}");
                if let Some(t) = v["text"].as_str() {
                    first.get_or_insert_with(|| from.elapsed());
                    words += t;
                }
                done |= v["done"] == true;
            }
            println!("first words {:?}, whole {:?}: {} chars", first.unwrap(), from.elapsed(), words.len());
            assert!(done && !words.is_empty());
            tokio::time::sleep(Duration::from_secs(3)).await;
        }
    }
}
