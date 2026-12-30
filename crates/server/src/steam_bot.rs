use std::error::Error;
use std::io::{self, IsTerminal, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use std::{fmt, fs};

use futures::FutureExt;
use futures::future::BoxFuture;
use serde::{Deserialize, Serialize};
use skinwatch_core::http::Http;
use skinwatch_core::now_ms;
use skinwatch_core::types::UnixMs;
use skinwatch_engine::MatchDraft;
use skinwatch_server::{MatchSource, Missed, write_private};
use skinwatch_steam::demo::is_demo;
use skinwatch_steam::sharing::{API_URL, Refusal, SharedMatch, next_code, read_code};
use steam_vent::auth::{
    AuthConfirmationHandler, ConsoleAuthConfirmationHandler, DeviceConfirmationHandler,
    NullGuardDataStore,
};
use steam_vent::{Connection, ConnectionTrait, GameCoordinator, ServerList};
use steam_vent_proto_csgo::GCHandshake;
use steam_vent_proto_csgo::cstrike15_gcmessages::{
    CDataGCCStrike15_v2_MatchInfo, CMsgGCCStrike15_v2_MatchList,
    CMsgGCCStrike15_v2_MatchListRequestFullGameInfo,
};
use steam_vent_proto_csgo::gcsdk_gcmessages::CMsgClientHello;
use steam_vent_proto_steam::steammessages_clientserver_2::{
    CMsgClientRequestFreeLicense, CMsgClientRequestFreeLicenseResponse,
};
use tokio::time::timeout;

use crate::read_demo;

pub const COMMAND: &str = "steam-login";
const FILE: &str = "steam-bot.json";
const COUNTER_STRIKE: u32 = 730;
const GAME_VERSION: u32 = 2_000_651;
const CONNECT_LIMIT: Duration = Duration::from_secs(45);
const ANSWER_LIMIT: Duration = Duration::from_secs(15);
const API_LIMIT: Duration = Duration::from_secs(20);
const LARGEST_ANSWER: usize = 64 * 1024;
const UPLOAD_TIME: UnixMs = 3 * 60 * 60 * 1000;

type Failure = Box<dyn Error + Send + Sync>;

#[derive(Serialize, Deserialize)]
struct Bot {
    account: String,
    token: String,
}

struct Line {
    _connection: Connection,
    coordinator: GameCoordinator,
}

pub struct SteamBot {
    http: Http,
    key: String,
    bot: Bot,
    viewer: Option<PathBuf>,
    line: Mutex<Option<Line>>,
}

struct Found {
    url: String,
    played_at: UnixMs,
}

impl SteamBot {
    pub fn load(data_dir: &Path, key: String, viewer: Option<PathBuf>) -> Option<Self> {
        let bot = fs::read(data_dir.join(FILE)).ok()?;
        Some(Self {
            http: Http::new(API_LIMIT, LARGEST_ANSWER),
            key,
            bot: serde_json::from_slice(&bot).ok()?,
            viewer,
            line: Mutex::default(),
        })
    }

    fn line(&self) -> MutexGuard<'_, Option<Line>> {
        self.line.lock().unwrap_or_else(PoisonError::into_inner)
    }

    async fn connect(&self) -> Result<Line, Missed> {
        let connect = async {
            let servers = ServerList::discover().await?;
            let Bot { account, token } = &self.bot;
            let connection = Connection::access(&servers, account, token).await?;
            let hello = CMsgClientHello {
                version: Some(GAME_VERSION),
                client_session_need: Some(0),
                client_launcher: Some(0),
                steam_launcher: Some(0),
                ..CMsgClientHello::default()
            };
            let (coordinator, _) = connection.game_coordinator(&GCHandshake { hello }).await?;
            Ok::<_, Failure>(Line {
                _connection: connection,
                coordinator,
            })
        };
        let failed = |error: &dyn fmt::Display| {
            eprintln!("Das Steam-Konto des Servers ist nicht verbunden: {error}");
            Missed::Unavailable
        };
        match timeout(CONNECT_LIMIT, connect).await {
            Ok(line) => line.map_err(|error| failed(&error)),
            Err(error) => Err(failed(&error)),
        }
    }

    async fn find(&self, shared: SharedMatch) -> Result<Found, Missed> {
        let known = self.line().take();
        let line = match known {
            Some(line) => line,
            None => self.connect().await?,
        };
        let answer = line.coordinator.one::<CMsgGCCStrike15_v2_MatchList>();
        let request = CMsgGCCStrike15_v2_MatchListRequestFullGameInfo {
            matchid: Some(shared.id),
            outcomeid: Some(shared.outcome),
            token: Some(shared.token),
            ..CMsgGCCStrike15_v2_MatchListRequestFullGameInfo::default()
        };
        let asked = line.coordinator.send(request).await;
        asked.map_err(|_| Missed::Broken)?;
        let answer = timeout(ANSWER_LIMIT, answer).await;
        let Ok(Ok(list)) = answer else {
            eprintln!("Counter-Strike hat zu einem Match nichts geantwortet.");
            return Err(Missed::Broken);
        };
        *self.line() = Some(line);
        let one = list.matches.iter().find(|one| one.matchid() == shared.id);
        let one = one.ok_or(Missed::Broken)?;
        found(one).ok_or_else(|| missing(played_at(one), now_ms()))
    }
}

fn found(one: &CDataGCCStrike15_v2_MatchInfo) -> Option<Found> {
    let rounds = one.roundstatsall.iter().rev();
    let rounds = rounds.chain(one.roundstats_legacy.as_ref());
    let url = rounds.map(|round| round.map()).find(|url| is_demo(url))?;
    Some(Found {
        url: url.to_owned(),
        played_at: played_at(one),
    })
}

fn played_at(one: &CDataGCCStrike15_v2_MatchInfo) -> UnixMs {
    UnixMs::from(one.matchtime()) * 1000
}

fn missing(played_at: UnixMs, now: UnixMs) -> Missed {
    match now - played_at < UPLOAD_TIME {
        true => Missed::Early,
        false => Missed::Gone,
    }
}

impl MatchSource for SteamBot {
    fn next(
        &self,
        steam_id: String,
        access: String,
        known: String,
    ) -> BoxFuture<'_, Result<Option<String>, Refusal>> {
        async move { next_code(&self.http, API_URL, &self.key, &steam_id, &access, &known).await }
            .boxed()
    }

    fn load(&self, code: String) -> BoxFuture<'_, Result<MatchDraft, Missed>> {
        async move {
            let shared = read_code(&code).ok_or(Missed::Gone)?;
            let Found { url, played_at } = self.find(shared).await?;
            match read_demo::start(&url, self.viewer.as_deref()).await {
                Ok(mut draft) => {
                    draft.played_at = Some(played_at);
                    Ok(draft)
                }
                Err(Missed::Gone) => Err(missing(played_at, now_ms())),
                Err(missed) => Err(missed),
            }
        }
        .boxed()
    }

    fn rest(&self) {
        self.line().take();
    }
}

fn ask(question: &str) -> io::Result<String> {
    print!("{question}: ");
    io::stdout().flush()?;
    let mut answer = String::new();
    io::stdin().read_line(&mut answer)?;
    Ok(answer.trim_end_matches(['\r', '\n']).to_owned())
}

fn ask_hidden(question: &str) -> io::Result<String> {
    let echo = |mode| io::stdin().is_terminal() && Command::new("stty").arg(mode).status().is_ok();
    let is_hidden = echo("-echo");
    let answer = ask(question);
    if is_hidden {
        echo("echo");
        println!();
    }
    answer
}

pub async fn log_in(data_dir: &Path) -> Result<(), Failure> {
    println!("Nimm ein eigenes, leeres Steam-Konto nur für den Server, nie dein eigenes.");
    let account = ask("Kontoname")?;
    let password = ask_hidden("Passwort")?;
    println!("Steam fragt gleich nach dem Code aus der E-Mail oder der App.");
    let servers = ServerList::discover().await?;
    let connection = Connection::login(
        &servers,
        &account,
        &password,
        NullGuardDataStore,
        ConsoleAuthConfirmationHandler::default().or(DeviceConfirmationHandler),
    )
    .await?;
    let token = connection.access_token().ok_or("Steam gab keinen Token.")?;
    let license = CMsgClientRequestFreeLicense {
        appids: vec![COUNTER_STRIKE],
        ..CMsgClientRequestFreeLicense::default()
    };
    let _: CMsgClientRequestFreeLicenseResponse = connection.job(license).await?;
    let token = token.to_owned();
    let bot = serde_json::to_vec(&Bot { account, token })?;
    write_private(&data_dir.join(FILE), &bot)?;
    println!("Fertig. Starte den Server jetzt neu. Die Anmeldung hält etwa 200 Tage.");
    Ok(())
}

#[cfg(test)]
mod tests {
    use steam_vent_proto_csgo::cstrike15_gcmessages::CMsgGCCStrike15_v2_MatchmakingServerRoundStats;

    use super::*;

    #[test]
    fn the_demo_is_in_the_last_round() {
        let round = |map: &str| CMsgGCCStrike15_v2_MatchmakingServerRoundStats {
            map: Some(map.into()),
            ..CMsgGCCStrike15_v2_MatchmakingServerRoundStats::default()
        };
        let url = "http://replay184.valve.net/730/0036_12.dem.bz2";
        let one = |maps: &[&str]| CDataGCCStrike15_v2_MatchInfo {
            matchtime: Some(1_767_323_045),
            roundstatsall: maps.iter().map(|map| round(map)).collect(),
            ..CDataGCCStrike15_v2_MatchInfo::default()
        };
        let found = |maps: &[&str]| found(&one(maps)).map(|found| (found.url, found.played_at));
        assert_eq!(found(&["", url]), Some((url.into(), 1_767_323_045_000)));
        assert_eq!(found(&["", "http://127.0.0.1/730/1.dem.bz2"]), None);
        assert_eq!(found(&[]), None);
    }

    #[test]
    fn a_fresh_match_may_still_be_uploading() {
        assert_eq!(missing(0, UPLOAD_TIME - 1), Missed::Early);
        assert_eq!(missing(0, UPLOAD_TIME), Missed::Gone);
    }

    #[test]
    fn the_server_starts_without_a_bot() {
        let dir = tempfile::tempdir().unwrap();
        assert!(SteamBot::load(dir.path(), "key".into(), None).is_none());
        fs::write(dir.path().join(FILE), r#"{"account":"a","token":"b"}"#).unwrap();
        assert!(SteamBot::load(dir.path(), "key".into(), None).is_some());
    }
}
