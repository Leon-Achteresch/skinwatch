use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use skinwatch_client::{Client, ClientError};
use skinwatch_core::now_ms;
use skinwatch_core::types::{PricePoint, UnixMs};
use skinwatch_engine::{
    ARCHIVE_REFUSED, ArchivedPrices, Contribution, Engine, EngineConfig, EngineError, PriceArchive,
    Secrets,
};
use tauri::async_runtime::{self, JoinHandle};
use tokio::sync::Notify;
use tokio::sync::mpsc::unbounded_channel;
use tokio::time::sleep;

const ASK_EVERY: Duration = Duration::from_secs(60);
const SHORT_BREAK: Duration = Duration::from_secs(if cfg!(test) { 0 } else { 5 });
const COUNTED: i64 = 24 * 60 * 60 * 1000;

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Record {
    paused: bool,
    delivered: BTreeMap<String, UnixMs>,
}

type Changed = Box<dyn Fn() + Send + Sync>;

struct Delivery {
    file: PathBuf,
    record: Mutex<Record>,
    client: Mutex<Option<Arc<Client>>>,
    changed: Changed,
}

impl Delivery {
    fn record(&self) -> MutexGuard<'_, Record> {
        self.record.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn client(&self) -> MutexGuard<'_, Option<Arc<Client>>> {
        self.client.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn change(&self, change: impl FnOnce(&mut Record)) -> Result<(), ClientError> {
        let mut record = self.record();
        change(&mut record);
        let temporary = self.file.with_extension("tmp");
        let saved = fs::write(&temporary, json!(*record).to_string())
            .and_then(|()| fs::rename(temporary, &self.file));
        drop(record);
        (self.changed)();
        saved.map_err(|_| {
            ClientError::new(
                "storage",
                "Das konnte nicht gespeichert werden. Ist noch Platz auf der Festplatte?",
            )
        })
    }
}

fn is_refusal(code: &str) -> bool {
    matches!(code, "implausible" | "invalid_input" | "too_large")
}

#[async_trait]
impl PriceArchive for Delivery {
    async fn store(&self, prices: &ArchivedPrices) -> Result<(), EngineError> {
        let client = self.client().clone();
        let client =
            client.ok_or_else(|| EngineError::new("offline", "Gerade keine Lieferung."))?;
        match client.contribute(Contribution::pack(prices)?).await {
            Ok(taken) => {
                if taken {
                    let market = prices.market_id.clone();
                    let _ = self.change(|record| {
                        record.delivered.insert(market, now_ms());
                    });
                }
                Ok(())
            }
            Err(error) if is_refusal(&error.code) => {
                Err(EngineError::new(ARCHIVE_REFUSED, error.message))
            }
            Err(error) => Err(EngineError::new("offline", error.message)),
        }
    }

    async fn latest(&self, _market_id: &str) -> Result<Option<ArchivedPrices>, EngineError> {
        Ok(None)
    }

    async fn history(&self, _name: &str, _since: UnixMs) -> Result<Vec<PricePoint>, EngineError> {
        Ok(Vec::new())
    }
}

pub struct Collector {
    delivery: Arc<Delivery>,
    engine: Option<Arc<Engine>>,
    running: Mutex<Option<JoinHandle<()>>>,
    asked: Notify,
}

impl Collector {
    pub fn start(
        config: EngineConfig,
        file: PathBuf,
        secrets: Arc<dyn Secrets>,
        changed: Changed,
    ) -> Self {
        let record = fs::read(&file).ok();
        let record = record.and_then(|bytes| serde_json::from_slice(&bytes).ok());
        let delivery = Arc::new(Delivery {
            file,
            record: Mutex::new(record.unwrap_or_default()),
            client: Mutex::default(),
            changed,
        });
        let config = EngineConfig {
            archive: Some(Arc::clone(&delivery) as Arc<dyn PriceArchive>),
            ..config
        };
        let engine = Engine::open(config, secrets, unbounded_channel().0)
            .inspect_err(|error| eprintln!("this computer collects no prices: {error}"))
            .ok();
        let running = engine
            .clone()
            .map(|engine| async_runtime::spawn(async move { engine.collect().await }));
        Self {
            delivery,
            engine,
            running: Mutex::new(running),
            asked: Notify::new(),
        }
    }

    pub fn status(&self) -> Value {
        let record = self.delivery.record();
        let since = now_ms() - COUNTED;
        let recent = record.delivered.values().filter(|at| **at > since);
        json!({
            "available": self.engine.is_some(),
            "active": !record.paused,
            "deliveredAt": record.delivered.values().max(),
            "markets": recent.count(),
        })
    }

    pub fn set_active(&self, active: bool) -> Result<Value, ClientError> {
        let changed = self.delivery.change(|record| record.paused = !active);
        if !active {
            self.rest();
        }
        self.ask_again();
        changed.map(|()| self.status())
    }

    pub fn ask_again(&self) {
        self.asked.notify_one();
    }

    pub fn rest(&self) {
        *self.delivery.client() = None;
        if let Some(engine) = &self.engine {
            engine.follow(None);
        }
    }

    pub async fn supply(&self, client: &Arc<Client>) {
        let Some(engine) = &self.engine else {
            return std::future::pending().await;
        };
        loop {
            let active = !self.delivery.record().paused;
            let demand = if active {
                client.call("price_demand", Value::Null).await.ok()
            } else {
                None
            };
            let demand = demand.and_then(|demand| serde_json::from_value(demand).ok());
            if demand.is_some() && !self.delivery.record().paused {
                *self.delivery.client() = Some(Arc::clone(client));
                engine.follow(demand);
            } else {
                self.rest();
            }
            tokio::select! {
                () = sleep(ASK_EVERY) => {}
                () = self.asked.notified() => sleep(SHORT_BREAK).await,
            }
        }
    }

    pub async fn stop(&self) {
        let Some(engine) = &self.engine else {
            return;
        };
        engine.shutdown();
        let running = self.running.lock();
        let running = running.unwrap_or_else(PoisonError::into_inner).take();
        if let Some(running) = running {
            let _ = running.await;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::net::{Ipv4Addr, SocketAddr};
    use std::path::Path;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use skinwatch_client::Connection;
    use skinwatch_core::types::{FeeProfile, MarketAccess, MarketInfo, MarketKind};
    use skinwatch_engine::EngineEvent;
    use skinwatch_markets::{
        FetchContext, Fetched, Market, MarketError, MarketQuote, market_info, unknown_fees,
    };
    use skinwatch_server::{Accounts, LoginConfig, Server, ServerConfig};
    use tempfile::TempDir;
    use tokio::sync::mpsc::UnboundedReceiver;
    use tokio::time::timeout;
    use url::Url;
    use wiremock::matchers::path;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const REDLINE: &str = "AK-47 | Redline (Field-Tested)";
    const EMAIL: &str = "ich@example.org";

    struct NoKeys;

    impl Secrets for NoKeys {
        fn get(&self, _id: &str) -> Result<Option<String>, EngineError> {
            Ok(None)
        }

        fn set(&self, _id: &str, _value: &str) -> Result<(), EngineError> {
            Ok(())
        }

        fn delete(&self, _id: &str) -> Result<(), EngineError> {
            Ok(())
        }
    }

    #[derive(Default)]
    struct Shop {
        visits: AtomicUsize,
    }

    #[async_trait]
    impl Market for Shop {
        fn info(&self) -> MarketInfo {
            market_info(
                "shop",
                "Shop",
                "https://shop.example",
                MarketKind::PeerToPeer,
                MarketAccess::Public,
            )
        }

        fn fees(&self) -> FeeProfile {
            unknown_fees()
        }

        fn item_url(&self, _name: &str) -> String {
            "https://shop.example/item".into()
        }

        fn min_interval(&self) -> Duration {
            Duration::ZERO
        }

        async fn fetch(&self, _context: &FetchContext<'_>) -> Result<Fetched, MarketError> {
            let visits = self.visits.fetch_add(1, Ordering::Relaxed) as i64;
            Ok(vec![MarketQuote::ask(REDLINE, 2_000 + visits, Some(3))].into())
        }
    }

    fn config(data_dir: PathBuf, shop: &Arc<Shop>) -> EngineConfig {
        EngineConfig {
            rates_url: "http://127.0.0.1:9/".into(),
            steam_url: "http://127.0.0.1:9".into(),
            markets: vec![Arc::clone(shop) as Arc<dyn Market>],
            ..EngineConfig::new(data_dir)
        }
    }

    fn collector(dir: &Path, shop: &Arc<Shop>) -> Collector {
        Collector::start(
            config(dir.join("prices"), shop),
            dir.join("service.json"),
            Arc::new(NoKeys),
            Box::new(|| {}),
        )
    }

    async fn serve(
        dir: &Path,
        engine: &Arc<Engine>,
        events: UnboundedReceiver<EngineEvent>,
    ) -> (Server, Arc<Client>) {
        let supabase = MockServer::start().await;
        let user = json!({ "user": { "email": EMAIL } });
        Mock::given(path("/auth/v1/token"))
            .respond_with(ResponseTemplate::new(200).set_body_json(user))
            .mount(&supabase)
            .await;
        let config = ServerConfig {
            bind: SocketAddr::from((Ipv4Addr::LOCALHOST, 0)),
            data_dir: dir.into(),
            public_url: None,
            assets: Arc::new(|_| None),
            viewer_dir: None,
            login: LoginConfig {
                supabase_url: Url::parse(&supabase.uri()).unwrap(),
                supabase_key: "anon".into(),
                admin_key: None,
                owner: EMAIL.into(),
            },
        };
        let accounts = Accounts::new(Arc::clone(engine), events, dir, None, None);
        let server = Server::start(config, Arc::new(accounts)).await.unwrap();
        let address = format!("http://{}", server.address());
        let login = skinwatch_client::login(&address, EMAIL, "geheim", "Mac");
        let client = Client::new(login.await.unwrap()).unwrap();
        (server, Arc::new(client))
    }

    fn client_of(server: &MockServer) -> Arc<Client> {
        let connection = Connection {
            server: Url::parse(&server.uri()).unwrap(),
            token: "abc".into(),
        };
        Arc::new(Client::new(connection).unwrap())
    }

    async fn until(ready: impl AsyncFn() -> bool) {
        let waiting = async {
            while !ready().await {
                sleep(Duration::from_millis(20)).await;
            }
        };
        timeout(Duration::from_secs(10), waiting)
            .await
            .expect("this should have happened by now");
    }

    fn supplying(collector: &Arc<Collector>, client: Arc<Client>) -> tokio::task::JoinHandle<()> {
        let collector = Arc::clone(collector);
        tokio::spawn(async move { collector.supply(&client).await })
    }

    #[tokio::test]
    async fn collected_prices_arrive_at_a_real_server() {
        let dir = TempDir::new().unwrap();
        let shop = Arc::new(Shop::default());
        let home = dir.path().join("server");
        let (sender, events) = unbounded_channel();
        let engine = Engine::open(config(home.clone(), &shop), Arc::new(NoKeys), sender).unwrap();
        let (server, client) = serve(&home, &engine, events).await;
        let collector = Arc::new(collector(dir.path(), &shop));
        assert_eq!(collector.status()["deliveredAt"], Value::Null);

        let supplying = supplying(&collector, client);
        until(async || collector.status()["markets"] == 1).await;
        assert!(collector.status()["deliveredAt"].is_i64());
        let comparison = engine.compare_item(REDLINE, 1).await.unwrap();
        assert_eq!(comparison.buy[0].price_cents, 2_000);

        supplying.abort();
        collector.stop().await;
        server.stop().await;
    }

    #[test]
    fn a_pause_during_a_delivery_is_saved() {
        let dir = TempDir::new().unwrap();
        let delivery = Delivery {
            file: dir.path().join("service.json"),
            record: Mutex::default(),
            client: Mutex::default(),
            changed: Box::new(|| {}),
        };
        std::thread::scope(|scope| {
            for at in 0..8 {
                let delivery = &delivery;
                scope.spawn(move || {
                    for _ in 0..50 {
                        let deliver = |record: &mut Record| {
                            record.delivered.insert(format!("shop{at}"), at);
                        };
                        delivery.change(deliver).unwrap();
                    }
                });
            }
        });
        let saved: Record = serde_json::from_slice(&fs::read(&delivery.file).unwrap()).unwrap();
        assert_eq!(saved.delivered.len(), 8);
    }

    #[tokio::test]
    async fn a_pause_stops_every_request_and_a_wish_is_met_at_once() {
        let dir = TempDir::new().unwrap();
        let shop = Arc::new(Shop::default());
        let server = MockServer::start().await;
        Mock::given(path("/api/price_demand"))
            .respond_with(|_: &wiremock::Request| {
                let need =
                    json!({ "checkedAt": 0, "wishedAt": now_ms(), "asked": {}, "opened": [] });
                ResponseTemplate::new(200).set_body_json(
                    json!({ "refreshMinutes": 60, "wanted": [], "markets": { "shop": need } }),
                )
            })
            .mount(&server)
            .await;
        Mock::given(path("/api/contribute"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "taken": true })))
            .mount(&server)
            .await;
        let count = async |command: &str| {
            let requests = server.received_requests().await.unwrap();
            let asked = requests.iter();
            asked
                .filter(|request| request.url.path().ends_with(command))
                .count()
        };
        let collector = Arc::new(collector(dir.path(), &shop));
        let supplying = supplying(&collector, client_of(&server));
        until(async || count("contribute").await == 1).await;

        assert_eq!(collector.set_active(false).unwrap()["active"], false);
        collector.ask_again();
        sleep(Duration::from_millis(300)).await;
        assert_eq!(count("price_demand").await, 1);
        assert_eq!(shop.visits.load(Ordering::Relaxed), 1);

        assert_eq!(collector.set_active(true).unwrap()["active"], true);
        until(async || count("contribute").await == 2).await;
        assert_eq!(shop.visits.load(Ordering::Relaxed), 2);

        supplying.abort();
        collector.stop().await;
    }

    #[tokio::test]
    async fn only_refused_prices_are_given_up() {
        let dir = TempDir::new().unwrap();
        let shop = Arc::new(Shop::default());
        let collector = collector(dir.path(), &shop);
        let prices = ArchivedPrices::default();
        let code = async || collector.delivery.store(&prices).await.unwrap_err().code;
        assert_eq!(code().await, "offline");
        for (status, answer, expected) in [
            (422, "implausible", ARCHIVE_REFUSED),
            (400, "invalid_input", ARCHIVE_REFUSED),
            (500, "internal", "offline"),
        ] {
            let server = MockServer::start().await;
            let body = json!({ "code": answer, "message": "Nein." });
            Mock::given(path("/api/contribute"))
                .respond_with(ResponseTemplate::new(status).set_body_json(body))
                .mount(&server)
                .await;
            *collector.delivery.client() = Some(client_of(&server));
            assert_eq!(code().await, expected, "{answer}");
        }
        assert_eq!(collector.status()["markets"], 0);
        collector.stop().await;
    }

    #[tokio::test]
    async fn the_pause_outlives_a_restart_and_a_broken_folder_is_no_drama() {
        let dir = TempDir::new().unwrap();
        let shop = Arc::new(Shop::default());
        fs::write(dir.path().join("prices"), "kein Ordner").unwrap();
        let broken = collector(dir.path(), &shop);
        assert_eq!(broken.status()["available"], false);
        broken.set_active(false).unwrap();
        broken.stop().await;

        fs::remove_file(dir.path().join("prices")).unwrap();
        let again = collector(dir.path(), &shop);
        let status = again.status();
        assert_eq!(
            (&status["available"], &status["active"]),
            (&json!(true), &json!(false))
        );
        again.stop().await;
    }
}
