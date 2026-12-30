use std::collections::VecDeque;

use futures::FutureExt;
use futures::future::BoxFuture;
use skinwatch_engine::MatchDraft;
use skinwatch_steam::sharing::Refusal;

use super::accounts::Real;
use super::*;
use crate::{MatchSource, Missed};

const FILE: &str = "match-loading.json";
const ACCESS: &str = "ABCD-EFGHJ-KLMN";
const SILENT: &str = "SSSS-EFGHJ-KLMN";
const HOUR: i64 = 60;
const STEAM_ID: &str = "76561198000000001";
const CODES: [&str; 3] = [
    "CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK",
    "CSGO-HADqf-jjyJ8-cSP2r-smZRo-TO2xK",
    "CSGO-JADqf-jjyJ8-cSP2r-smZRo-TO2xK",
];

#[derive(Default)]
struct Valve {
    known: Mutex<usize>,
    is_silent: Mutex<bool>,
    misses: Mutex<VecDeque<Missed>>,
    loaded: Mutex<Vec<String>>,
}

impl Valve {
    fn knows(&self, matches: usize) {
        *self.known.lock().unwrap() = matches;
    }

    fn is_silent(&self, is_silent: bool) {
        *self.is_silent.lock().unwrap() = is_silent;
    }

    fn misses(&self, misses: impl IntoIterator<Item = Missed>) {
        self.misses.lock().unwrap().extend(misses);
    }

    fn loaded(&self) -> usize {
        std::mem::take(&mut *self.loaded.lock().unwrap()).len()
    }
}

fn draft(id: &str) -> MatchDraft {
    let report = include_str!("../../../matches/tests/sample.json");
    let mut report: Value = serde_json::from_str(report).unwrap();
    report["id"] = id.into();
    serde_json::from_value(json!({ "report": report })).unwrap()
}

impl MatchSource for Valve {
    fn next(
        &self,
        steam_id: String,
        access: String,
        known: String,
    ) -> BoxFuture<'_, Result<Option<String>, Refusal>> {
        assert_eq!(steam_id, STEAM_ID);
        let place = CODES.iter().position(|code| *code == known);
        let answer = match place {
            _ if *self.is_silent.lock().unwrap() || access == SILENT => Err(Refusal::Unavailable),
            _ if access != ACCESS => Err(Refusal::Access),
            None => Err(Refusal::Code),
            Some(place) => {
                let codes = &CODES[..*self.known.lock().unwrap()];
                Ok(codes.get(place + 1).map(|code| (*code).to_owned()))
            }
        };
        async move { answer }.boxed()
    }

    fn load(&self, code: String) -> BoxFuture<'_, Result<MatchDraft, Missed>> {
        let place = CODES.iter().position(|known| *known == code).unwrap();
        self.loaded.lock().unwrap().push(code);
        let missed = self.misses.lock().unwrap().pop_front();
        let answer = missed.map_or_else(|| Ok(draft(&format!("e1a5e1a{place}"))), Err);
        async move { answer }.boxed()
    }
}

struct Loading {
    dir: TempDir,
    valve: Arc<Valve>,
    running: Real,
    guest: String,
}

fn wish(access: &str, code: &str) -> Value {
    json!({ "access": access, "code": code, "agreed": true })
}

impl Loading {
    async fn new() -> Self {
        let dir = TempDir::new().unwrap();
        let valve = Arc::new(Valve::default());
        valve.knows(1);
        let supabase = supabase().await;
        for id in [STEAM_ID, "76561198000000002"] {
            let profile = format!(
                "<profile><steamID64>{id}</steamID64><steamID>Leni</steamID><visibilityState>3</visibilityState></profile>"
            );
            Mock::given(method("GET"))
                .and(path(format!("/profiles/{id}/")))
                .respond_with(ResponseTemplate::new(200).set_body_string(profile))
                .mount(&supabase)
                .await;
        }
        let source = Some(Arc::clone(&valve) as Arc<dyn MatchSource>);
        let running = Real::start_loading(supabase, dir.path(), None, source).await;
        let guest = running.enter("gast@example.org").await;
        let this = Self {
            dir,
            valve,
            running,
            guest,
        };
        this.connect(STEAM_ID).await;
        this
    }

    async fn connect(&self, id: &str) {
        let args = json!({ "input": id });
        self.ask("steam_set_profile", args).await;
    }

    async fn ask(&self, command: &str, args: Value) -> Value {
        self.running.answer(&self.guest, command, args).await
    }

    async fn start(&self) {
        let status = self
            .ask("start_match_loading", wish(ACCESS, CODES[0]))
            .await;
        assert_eq!(status["active"], true);
    }

    async fn status(&self) -> Value {
        self.ask("match_loading", json!({})).await
    }

    async fn look(&self, minutes: i64) -> bool {
        let accounts = &self.running.accounts;
        loop {
            match accounts.look(&*self.valve, minutes * 60_000).await {
                Ok(true) => {}
                looked => return looked.is_ok(),
            }
        }
    }

    fn change_access(&self, file: &Path, before: &str, after: &str) {
        let order = std::fs::read_to_string(file).unwrap();
        assert!(order.contains(before));
        std::fs::write(file, order.replace(before, after)).unwrap();
    }

    async fn matches(&self) -> usize {
        let cards = self.ask("list_matches", json!({})).await;
        cards.as_array().unwrap().len()
    }

    fn file(&self) -> std::path::PathBuf {
        self.dir.path().join("accounts").join(GUEST_ID).join(FILE)
    }
}

#[tokio::test]
async fn new_matches_arrive_until_the_user_stops() {
    let loading = Loading::new().await;
    let status = loading.status().await;
    assert_eq!(status["available"], true);
    assert_eq!(
        (&status["active"], &status["matches"]),
        (&json!(false), &json!(60))
    );
    assert!(loading.look(0).await);
    assert_eq!(loading.valve.loaded(), 0);

    loading.start().await;
    assert!(loading.look(0).await);
    assert_eq!((loading.valve.loaded(), loading.matches().await), (1, 1));
    loading.valve.knows(3);
    assert!(loading.look(29).await);
    assert_eq!(loading.valve.loaded(), 0);
    assert!(loading.look(30).await);
    assert_eq!((loading.valve.loaded(), loading.matches().await), (2, 3));
    let status = loading.status().await;
    assert_eq!(
        (&status["loaded"], &status["problem"]),
        (&json!(3), &Value::Null)
    );
    assert_eq!(status["lookedAt"], 30 * 60_000);
    let data = loading.ask("export_account", json!({})).await;
    assert_eq!(data["matchLoading"]["loaded"], 3);
    assert!(!status.to_string().contains(ACCESS) && !data.to_string().contains(ACCESS));

    loading.valve.knows(1);
    loading.start().await;
    let status = loading.ask("stop_match_loading", json!({})).await;
    assert_eq!(status["active"], false);
    assert!(!loading.file().exists());
    assert!(loading.look(HOUR).await);
    assert_eq!((loading.valve.loaded(), loading.matches().await), (0, 3));
}

#[tokio::test]
async fn a_start_needs_consent_and_codes_of_the_own_account() {
    let loading = Loading::new().await;
    let refused = async |args: Value, code: &str| {
        let running = &loading.running;
        let answer = running.send(&loading.guest, "start_match_loading", args);
        let answer: Value = answer.await.json().await.unwrap();
        assert_eq!(answer["code"], code);
        assert!(!loading.file().exists());
    };
    let mut unwilling = wish(ACCESS, CODES[0]);
    unwilling["agreed"] = false.into();
    refused(unwilling, "invalid_input").await;
    refused(json!({ "agreed": true }), "invalid_input").await;
    refused(wish("ABCD", CODES[0]), "invalid_access").await;
    refused(wish(ACCESS, "CSGO-nichts"), "invalid_code").await;
    refused(wish("ZZZZ-EFGHJ-KLMN", CODES[0]), "invalid_access").await;
    refused(
        wish(ACCESS, &CODES[0].replace("GADqf", "KADqf")),
        "invalid_code",
    )
    .await;
    loading.valve.is_silent(true);
    refused(wish(ACCESS, CODES[0]), "steam_unavailable").await;
    loading.ask("steam_logout", json!({})).await;
    refused(wish(ACCESS, CODES[0]), "no_account").await;
    loading.connect(STEAM_ID).await;
    for _ in 0..2 {
        refused(wish(ACCESS, CODES[0]), "steam_unavailable").await;
    }
    refused(wish(ACCESS, CODES[0]), "too_many_tries").await;
}

#[tokio::test]
async fn another_steam_account_ends_the_loading() {
    let loading = Loading::new().await;
    loading.start().await;
    loading.connect(STEAM_ID).await;
    assert!(loading.file().exists());
    loading.connect("76561198000000002").await;
    assert_eq!(loading.status().await["active"], false);
    assert!(!loading.file().exists());
    loading.connect(STEAM_ID).await;
    loading.start().await;
    loading.ask("steam_logout", json!({})).await;
    assert!(!loading.file().exists());
}

#[tokio::test]
async fn a_login_that_nobody_waits_for_also_ends_the_loading() {
    let loading = Loading::new().await;
    loading.start().await;
    let answer = "ns:http://specs.openid.net/auth/2.0\nis_valid:true\n";
    Mock::given(method("POST"))
        .and(path("/openid/login"))
        .respond_with(ResponseTemplate::new(200).set_body_string(answer))
        .mount(&loading.running.supabase)
        .await;
    let begun = loading.ask("steam_begin_login", json!({})).await;
    let url = Url::parse(begun["url"].as_str().unwrap()).unwrap();
    let mut fields = url.query_pairs();
    let return_to = fields.find(|(name, _)| name == "openid.return_to").unwrap();
    let return_to = return_to.1.into_owned();
    let claimed = "https://steamcommunity.com/openid/id/76561198000000002";
    let nonce = chrono::Utc::now()
        .format("%Y-%m-%dT%H:%M:%SZab")
        .to_string();
    let mut back = Url::parse(&return_to).unwrap();
    back.query_pairs_mut().extend_pairs([
        ("openid.ns", "http://specs.openid.net/auth/2.0"),
        ("openid.mode", "id_res"),
        (
            "openid.op_endpoint",
            "https://steamcommunity.com/openid/login",
        ),
        ("openid.claimed_id", claimed),
        ("openid.identity", claimed),
        ("openid.return_to", &return_to),
        ("openid.response_nonce", &nonce),
        ("openid.assoc_handle", "1234567890"),
        (
            "openid.signed",
            "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle",
        ),
        ("openid.sig", "c2ln"),
    ]);
    let page = loading.running.client.get(back).send().await.unwrap();
    assert_eq!(page.status(), StatusCode::OK);
    assert!(!loading.file().exists());
}

#[tokio::test]
async fn a_broken_match_is_tried_again_and_then_skipped() {
    let loading = Loading::new().await;
    loading.valve.knows(2);
    loading.valve.misses([Missed::Broken; 3]);
    loading.start().await;
    for (minutes, loaded, matches) in [(0, 1, 0), (29, 0, 0), (30, 1, 0), (89, 0, 0), (90, 2, 1)] {
        assert!(loading.look(minutes).await);
        let found = (loading.valve.loaded(), loading.matches().await);
        assert_eq!(found, (loaded, matches), "{minutes}");
    }
}

#[tokio::test]
async fn a_match_that_is_still_uploading_waits_and_a_deleted_one_is_skipped() {
    let loading = Loading::new().await;
    loading.valve.knows(2);
    loading.valve.misses([Missed::Early; 5]);
    loading.start().await;
    for turn in 0..5 {
        assert!(loading.look(turn * 30).await);
        assert_eq!((loading.valve.loaded(), loading.matches().await), (1, 0));
    }
    loading.valve.misses([Missed::Gone]);
    assert!(loading.look(5 * 30).await);
    assert_eq!((loading.valve.loaded(), loading.matches().await), (2, 1));
}

#[tokio::test]
async fn a_silent_steam_loses_no_match() {
    let loading = Loading::new().await;
    loading.start().await;
    loading.valve.misses([Missed::Unavailable; 4]);
    for _ in 0..4 {
        assert!(!loading.look(0).await);
    }
    assert_eq!(loading.status().await["problem"], "steam");
    assert!(loading.look(0).await);
    assert_eq!(loading.matches().await, 1);
    assert_eq!(loading.status().await["problem"], Value::Null);
}

#[tokio::test]
async fn a_refused_code_rests_for_a_day() {
    let loading = Loading::new().await;
    let wrong = "ZZZZ-EFGHJ-KLMN";
    loading.start().await;
    assert!(loading.look(0).await);
    loading.change_access(&loading.file(), ACCESS, wrong);
    assert!(loading.look(30).await);
    assert_eq!(loading.status().await["problem"], "access");
    loading.change_access(&loading.file(), wrong, ACCESS);
    assert!(loading.look(24 * HOUR).await);
    assert_eq!(loading.status().await["problem"], "access");
    assert!(loading.look(24 * HOUR + 30).await);
    assert_eq!(loading.status().await["problem"], Value::Null);
    loading.start().await;
    assert_eq!(loading.status().await["problem"], Value::Null);
}

#[tokio::test]
async fn one_account_never_holds_up_another() {
    let loading = Loading::new().await;
    let owner = loading.running.enter("ich@example.org").await;
    let answer = |command, args| loading.running.answer(&owner, command, args);
    answer("steam_set_profile", json!({ "input": STEAM_ID })).await;
    answer("start_match_loading", wish(ACCESS, CODES[0])).await;
    loading.start().await;
    loading.valve.knows(3);
    let accounts = &loading.running.accounts;
    assert_eq!(accounts.look(&*loading.valve, 0).await, Ok(true));
    assert_eq!((loading.valve.loaded(), loading.matches().await), (2, 1));

    loading.change_access(&loading.dir.path().join(FILE), ACCESS, SILENT);
    assert!(loading.look(0).await);
    assert_eq!((loading.valve.loaded(), loading.matches().await), (2, 3));
    assert_eq!(loading.status().await["problem"], Value::Null);
    let silent = answer("match_loading", json!({})).await;
    assert_eq!(
        (&silent["active"], &silent["problem"]),
        (&json!(true), &json!("steam"))
    );

    loading.change_access(&loading.dir.path().join(FILE), SILENT, ACCESS);
    assert!(loading.look(5).await);
    assert_eq!(loading.valve.loaded(), 2);
    assert_eq!(
        answer("match_loading", json!({})).await["problem"],
        Value::Null
    );
}

#[tokio::test]
async fn a_closed_account_loads_nothing_and_a_deleted_one_leaves_no_code() {
    let loading = Loading::new().await;
    loading.start().await;
    let accounts = &loading.running.accounts;
    accounts.close(GUEST_ID.into()).await;
    assert!(loading.look(0).await);
    assert_eq!(loading.valve.loaded(), 0);
    assert_eq!(loading.status().await["active"], true);
    accounts.erase(GUEST_ID.into()).await.unwrap();
    assert!(!loading.file().exists());
    assert!(loading.look(0).await);
    assert_eq!(loading.valve.loaded(), 0);
}

#[tokio::test]
async fn a_server_without_a_bot_offers_nothing() {
    let dir = TempDir::new().unwrap();
    let running = Real::start_with(dir.path(), None).await;
    let guest = running.enter("gast@example.org").await;
    let status = running.answer(&guest, "match_loading", json!({})).await;
    assert_eq!(status["available"], false);
    let args = wish(ACCESS, CODES[0]);
    let refused = running.send(&guest, "start_match_loading", args).await;
    let refused: Value = refused.json().await.unwrap();
    assert_eq!(refused["code"], "unsupported");
}
