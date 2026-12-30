use std::io::{self, Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{ExitCode, Stdio};
use std::time::Duration;
use std::{env, fs};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde_json::json;
use skinwatch_core::http::{Http, HttpError};
use skinwatch_engine::MatchDraft;
use skinwatch_server::Missed;
use skinwatch_steam::demo::{DOWNLOAD_LIMIT, LARGEST_DEMO, Parts, is_demo};
use tokio::process::Command;
use tokio::sync::mpsc;

pub const COMMAND: &str = "read-demo";
const VIEWER: &str = "SKINWATCH_VIEWER_DIR";
const LARGEST_UNPACKED: u64 = 700_000_000;
const TIME_LIMIT: Duration = Duration::from_secs(10 * 60);
const GONE: u8 = 3;

pub async fn start(url: &str, viewer: Option<&Path>) -> Result<MatchDraft, Missed> {
    let program = env::current_exe().map_err(|_| Missed::Broken)?;
    let mut command = Command::new("/usr/bin/nice");
    command.args(["-n", "19"]).arg(program).args([COMMAND, url]);
    command
        .env_clear()
        .envs(viewer.map(|folder| (VIEWER, folder)))
        .stdin(Stdio::null())
        .kill_on_drop(true);
    let done = tokio::time::timeout(TIME_LIMIT, command.output()).await;
    let Ok(Ok(done)) = done else {
        eprintln!("Eine Demo ließ sich nicht auswerten: Zeit abgelaufen oder kein Prozess.");
        return Err(Missed::Broken);
    };
    if done.status.code() == Some(GONE.into()) {
        return Err(Missed::Gone);
    }
    if !done.status.success() {
        let reason = String::from_utf8_lossy(&done.stderr);
        let status = done.status;
        eprintln!(
            "Eine Demo ließ sich nicht auswerten: {status} {}",
            reason.trim()
        );
        return Err(Missed::Broken);
    }
    serde_json::from_slice(&done.stdout).map_err(|error| {
        eprintln!("Eine Auswertung ist nicht lesbar: {error}");
        Missed::Broken
    })
}

pub fn main(url: &str) -> ExitCode {
    let _ = fs::write("/proc/self/oom_score_adj", "1000");
    if !is_demo(url) {
        eprintln!("Das ist keine Demo von Valve.");
        return ExitCode::FAILURE;
    }
    let viewer = env::var_os(VIEWER).map(PathBuf::from);
    let http = Http::new(DOWNLOAD_LIMIT, LARGEST_DEMO);
    let done = tokio::runtime::Runtime::new()
        .map_err(|error| error.to_string())
        .and_then(|runtime| runtime.block_on(read(&http, url, viewer.as_deref())));
    match done {
        Ok(Some(draft)) => match io::stdout().write_all(&draft) {
            Ok(()) => ExitCode::SUCCESS,
            Err(_) => ExitCode::FAILURE,
        },
        Ok(None) => ExitCode::from(GONE),
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

struct Stream {
    parts: mpsc::Receiver<Vec<u8>>,
    part: Cursor<Vec<u8>>,
}

impl Read for Stream {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        loop {
            match self.part.read(buffer)? {
                0 if !buffer.is_empty() => match self.parts.blocking_recv() {
                    Some(part) => self.part = Cursor::new(part),
                    None => return Ok(0),
                },
                size => return Ok(size),
            }
        }
    }
}

async fn read(http: &Http, url: &str, viewer: Option<&Path>) -> Result<Option<Vec<u8>>, String> {
    let (sender, parts) = mpsc::channel(1);
    let viewer = viewer.map(Path::to_owned);
    let reading = tokio::task::spawn_blocking(move || {
        let part = Cursor::default();
        let demo = skinwatch_demo::unpack_stream(Stream { parts, part }, LARGEST_UNPACKED)?;
        let walls = skinwatch_demo::map_of(&demo)
            .zip(viewer)
            .and_then(|(map, viewer)| fs::read(viewer.join(format!("maps/{map}.mesh"))).ok());
        skinwatch_demo::read(&demo, walls.as_deref())
    });
    let mut load = Parts::new(http, url);
    loop {
        match load.next().await {
            Ok(Some(part)) => {
                if sender.send(part).await.is_err() {
                    break;
                }
            }
            Ok(None) => break,
            Err(HttpError::Status(404 | 410)) => return Ok(None),
            Err(error) => return Err(error.to_string()),
        }
    }
    drop(sender);
    let demo = reading.await.map_err(|error| error.to_string())?;
    let demo = demo.map_err(|error| error.to_string())?;
    let draft = json!({
        "report": demo.report,
        "replay": STANDARD.encode(&demo.replay),
        "playedAt": null,
        "title": null,
    });
    Ok(Some(draft.to_string().into_bytes()))
}
