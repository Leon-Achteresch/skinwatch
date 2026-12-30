mod accounts;
mod devices;
mod files;
mod legal;
mod login;
mod mcp;
mod push;
mod recovery;
mod routes;
mod self_service;
#[cfg(test)]
mod tests;
mod viewer;

use std::collections::HashMap;
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::pin::pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

pub use accounts::{Accounts, Archives, MatchSource, Missed};
use axum::body::Bytes;
use axum::{Extension, Router};
use devices::Devices;
pub use devices::{Account, Device, random_hex};
pub use files::{create_private_dir, write_private};
use futures::future::BoxFuture;
use hyper::server::conn::http1;
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::service::TowerToHyperService;
use legal::LegalTexts;
use login::Login;
pub use login::LoginConfig;
use push::Push;
use recovery::Recovery;
use routes::Failure;
use serde_json::Value;
use skinwatch_core::message::Message;
use skinwatch_core::now_ms;
use skinwatch_engine::EngineError;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{
    OwnedMutexGuard, OwnedSemaphorePermit, Semaphore, TryAcquireError, broadcast, oneshot, watch,
};
use tokio::task::{AbortHandle, JoinHandle, JoinSet};
use url::Url;

const MAX_CONNECTIONS: usize = if cfg!(test) { 40 } else { 512 };
const CONNECTIONS_OF_GUESTS: usize = MAX_CONNECTIONS / 4 * 3;
const MAX_STREAMS: usize = 8;
const REQUESTS_PER_GUEST: usize = 8;
const WAITS_PER_GUEST: usize = 3;
const LARGE_UPLOADS_OF_GUESTS: usize = 4;
const HEADER_TIMEOUT: Duration = Duration::from_secs(if cfg!(test) { 1 } else { 15 });
const STOP_GRACE: Duration = Duration::from_secs(3);

pub type Answer<T> = BoxFuture<'static, Result<T, EngineError>>;
pub type Addressed = (Option<String>, Message);

pub trait Backend: Send + Sync + 'static {
    fn has_room(&self) -> bool;
    fn listen(&self, guest: Option<String>) -> Answer<broadcast::Receiver<ServerEvent>>;
    fn messages(&self) -> broadcast::Receiver<Addressed>;
    fn dispatch(&self, guest: Option<String>, command: String, args: Value) -> Answer<Value>;
    fn contribute(&self, from: String, packed: Vec<u8>) -> Answer<bool>;
    fn finish_steam_login(&self, query: String) -> Answer<()>;
    fn close(&self, guest: String) -> BoxFuture<'static, ()>;
    fn erase(&self, _guest: String) -> Answer<()> {
        let refused = EngineError::new("unsupported", "Konten löschen geht hier nicht.");
        Box::pin(async { Err(refused) })
    }
    fn reopen(&self, _guest: &str) {}
    fn picture(&self, _guest: Option<String>, _name: String) -> Answer<Vec<u8>> {
        let unknown = EngineError::new("not_found", "Dieses Bild gibt es nicht.");
        Box::pin(async { Err(unknown) })
    }
}

pub struct Asset {
    pub bytes: Bytes,
    pub mime: String,
}

pub type Assets = Arc<dyn Fn(&str) -> Option<Asset> + Send + Sync>;

pub struct ServerConfig {
    pub bind: SocketAddr,
    pub data_dir: PathBuf,
    pub public_url: Option<Url>,
    pub assets: Assets,
    pub viewer_dir: Option<PathBuf>,
    pub login: LoginConfig,
}

#[derive(Debug, Clone)]
pub struct ServerEvent {
    pub name: String,
    pub payload: Value,
}

#[derive(Debug, thiserror::Error)]
pub enum ServerError {
    #[error(
        "Die Adresse {0} ist nicht verfügbar. Vielleicht nutzt sie schon ein anderes Programm."
    )]
    Bind(SocketAddr, #[source] io::Error),
    #[error("Die Liste der angemeldeten Geräte konnte nicht gelesen oder gespeichert werden.")]
    Storage(#[from] io::Error),
    #[error("Die öffentliche Adresse braucht http:// oder https:// und darf keinen Pfad haben.")]
    PublicUrl,
}

#[derive(Clone, Default)]
enum Visitor {
    #[default]
    Stranger,
    Guest(String),
    Owner,
}

#[derive(Clone)]
struct Peer {
    ip: IpAddr,
    visitor: Arc<Mutex<Visitor>>,
}

impl Peer {
    fn lock(&self) -> MutexGuard<'_, Visitor> {
        self.visitor.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn forget(&self) {
        *self.lock() = Visitor::Stranger;
    }

    fn welcome(&self, device: &Device) {
        *self.lock() = match device.guest() {
            Some(guest) => Visitor::Guest(guest.into()),
            None => Visitor::Owner,
        };
    }
}

#[derive(Clone)]
struct Turns {
    requests: Arc<Semaphore>,
    waits: Arc<Semaphore>,
    uploads: Arc<Semaphore>,
}

struct Stream {
    listener: String,
    peer: Peer,
    open: oneshot::Sender<()>,
}

struct Shared {
    address: SocketAddr,
    public_url: Option<Url>,
    assets: Assets,
    viewer_dir: Option<PathBuf>,
    backend: Box<dyn Backend>,
    devices: Mutex<Devices>,
    push: Push,
    login: Login,
    recovery: Mutex<Recovery>,
    legal: Mutex<LegalTexts>,
    changes: Mutex<HashMap<Option<String>, Arc<tokio::sync::Mutex<()>>>>,
    streams: Mutex<Vec<Stream>>,
    turns: Mutex<HashMap<String, Turns>>,
    uploads: Arc<Semaphore>,
    unpacking: Arc<Semaphore>,
    stopping: watch::Sender<bool>,
}

impl Shared {
    fn devices(&self) -> MutexGuard<'_, Devices> {
        self.devices.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn device(&self, id: &str) -> Result<Device, Failure> {
        let known = self.devices().get(id).cloned();
        known.ok_or_else(Failure::signed_out)
    }

    fn recovery(&self) -> MutexGuard<'_, Recovery> {
        self.recovery.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn legal(&self) -> MutexGuard<'_, LegalTexts> {
        self.legal.lock().unwrap_or_else(PoisonError::into_inner)
    }

    async fn change(&self, guest: Option<&str>) -> OwnedMutexGuard<()> {
        let own = {
            let changes = self.changes.lock();
            let mut changes = changes.unwrap_or_else(PoisonError::into_inner);
            Arc::clone(changes.entry(guest.map(str::to_owned)).or_default())
        };
        own.lock_owned().await
    }

    fn sign_out(&self, guest: Option<&str>, except: Option<&str>) -> io::Result<()> {
        let signed_out = self.devices().sign_out(guest, except);
        self.stopping.send_modify(|_| {});
        signed_out
    }

    fn email(&self, device: &Device) -> String {
        let known = device.account.as_ref();
        known
            .map_or(self.login.owner(), |account| &account.email)
            .into()
    }

    fn revoke(&self, by: &Device, id: &str) -> io::Result<()> {
        let (removed, is_gone) = {
            let mut devices = self.devices();
            let is_own = devices
                .get(id)
                .is_some_and(|device| device.guest() == by.guest());
            if !is_own {
                return Ok(());
            }
            (devices.remove(id), !devices.has(by.guest()))
        };
        self.stopping.send_modify(|_| {});
        if let Some(guest) = by.guest().filter(|_| is_gone) {
            tokio::spawn(self.backend.close(guest.into()));
        }
        removed
    }

    fn turns(&self, device: &Device) -> Option<Turns> {
        let guest = device.guest()?;
        let mut turns = self.turns.lock().unwrap_or_else(PoisonError::into_inner);
        let known = turns.entry(guest.into()).or_insert_with(|| Turns {
            requests: Arc::new(Semaphore::new(REQUESTS_PER_GUEST)),
            waits: Arc::new(Semaphore::new(WAITS_PER_GUEST)),
            uploads: Arc::new(Semaphore::new(1)),
        });
        Some(known.clone())
    }

    async fn turn(&self, device: &Device) -> Option<OwnedSemaphorePermit> {
        self.turns(device)?.requests.acquire_owned().await.ok()
    }

    fn wait_turn(&self, device: &Device) -> Result<Option<OwnedSemaphorePermit>, TryAcquireError> {
        let turns = self.turns(device);
        turns
            .map(|turns| turns.waits.try_acquire_owned())
            .transpose()
    }

    async fn upload(&self, device: &Device) -> Option<[OwnedSemaphorePermit; 2]> {
        let own = self.turns(device)?.uploads.acquire_owned().await.ok()?;
        let shared = Arc::clone(&self.uploads).acquire_owned().await.ok()?;
        Some([own, shared])
    }

    async fn unpack(&self) -> Option<OwnedSemaphorePermit> {
        Arc::clone(&self.unpacking).acquire_owned().await.ok()
    }

    fn open_stream(&self, device: &Device, peer: Peer) -> oneshot::Receiver<()> {
        let listener = device.guest().unwrap_or(&device.id);
        let (open, closed) = oneshot::channel();
        let mut streams = self.streams.lock().unwrap_or_else(PoisonError::into_inner);
        streams.retain(|stream| !stream.open.is_closed());
        let same: Vec<usize> = (0..streams.len())
            .filter(|index| streams[*index].listener == listener)
            .collect();
        if same.len() >= MAX_STREAMS {
            streams.remove(same[0]).peer.forget();
        }
        streams.push(Stream {
            listener: listener.into(),
            peer,
            open,
        });
        closed
    }

    fn is_watched(&self, guest: Option<&str>) -> bool {
        let listeners: Vec<String> = {
            let streams = self.streams.lock().unwrap_or_else(PoisonError::into_inner);
            let open = streams.iter().filter(|stream| !stream.open.is_closed());
            open.map(|stream| stream.listener.clone()).collect()
        };
        let devices = self.devices();
        listeners.iter().any(|listener| match guest {
            Some(guest) => listener == guest,
            None => devices
                .get(listener)
                .is_some_and(|device| device.guest().is_none()),
        })
    }

    fn is_encrypted(&self) -> bool {
        self.public_url
            .as_ref()
            .is_some_and(|url| url.scheme() == "https")
    }

    fn url(&self) -> String {
        match &self.public_url {
            Some(url) => url.origin().ascii_serialization(),
            None => format!("http://localhost:{}", self.address.port()),
        }
    }
}

pub struct Server {
    shared: Arc<Shared>,
    task: JoinHandle<()>,
}

impl Server {
    pub async fn start(config: ServerConfig, backend: impl Backend) -> Result<Self, ServerError> {
        if config
            .public_url
            .as_ref()
            .is_some_and(|url| !is_plain_origin(url))
        {
            return Err(ServerError::PublicUrl);
        }
        let mut devices = Devices::open(&config.data_dir, now_ms())?;
        let (push, is_new) = Push::open(&config.data_dir)?;
        if is_new {
            devices.forget_targets(|_| true)?;
        }
        let recovery = Recovery::open(&config.data_dir)?;
        let legal = LegalTexts::open(&config.data_dir)?;
        let unavailable = |error| ServerError::Bind(config.bind, error);
        let listener = TcpListener::bind(config.bind).await.map_err(unavailable)?;
        let shared = Arc::new(Shared {
            address: listener.local_addr().map_err(unavailable)?,
            public_url: config.public_url,
            assets: config.assets,
            viewer_dir: config.viewer_dir,
            backend: Box::new(backend),
            devices: Mutex::new(devices),
            push,
            login: Login::new(config.login),
            recovery: Mutex::new(recovery),
            legal: Mutex::new(legal),
            changes: Mutex::default(),
            streams: Mutex::default(),
            turns: Mutex::default(),
            uploads: Arc::new(Semaphore::new(LARGE_UPLOADS_OF_GUESTS)),
            unpacking: Arc::new(Semaphore::new(1)),
            stopping: watch::Sender::new(false),
        });
        let messages = shared.backend.messages();
        tokio::spawn(push::deliver(Arc::clone(&shared), messages));
        let task = tokio::spawn(accept(
            listener,
            routes::router(Arc::clone(&shared)),
            shared.stopping.subscribe(),
        ));
        Ok(Self { shared, task })
    }

    pub fn address(&self) -> SocketAddr {
        self.shared.address
    }

    pub fn devices(&self) -> Vec<Device> {
        self.shared.devices().list(now_ms())
    }

    pub async fn stop(mut self) {
        self.shared.stopping.send_replace(true);
        let _ = (&mut self.task).await;
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.shared.stopping.send_replace(true);
    }
}

fn is_plain_origin(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.path() == "/"
        && url.query().is_none()
        && url.fragment().is_none()
        && url.username().is_empty()
        && url.password().is_none()
}

async fn stopped(mut stopping: watch::Receiver<bool>) {
    let _ = stopping.wait_for(|stopping| *stopping).await;
}

fn weakest(visitors: &[Visitor]) -> Option<usize> {
    let mut guests: HashMap<&str, usize> = HashMap::new();
    for visitor in visitors {
        if let Visitor::Guest(guest) = visitor {
            *guests.entry(guest).or_default() += 1;
        }
    }
    let stranger = visitors
        .iter()
        .position(|visitor| matches!(visitor, Visitor::Stranger));
    if stranger.is_some() && guests.values().sum::<usize>() <= CONNECTIONS_OF_GUESTS {
        return stranger;
    }
    let (busiest, _) = guests.into_iter().max_by_key(|(_, open)| *open)?;
    visitors
        .iter()
        .position(|visitor| matches!(visitor, Visitor::Guest(guest) if guest == busiest))
}

async fn accept(listener: TcpListener, app: Router, stopping: watch::Receiver<bool>) {
    let mut stop = pin!(stopped(stopping.clone()));
    let mut connections = JoinSet::new();
    let mut open: Vec<(AbortHandle, Peer)> = Vec::new();
    loop {
        tokio::select! {
            () = &mut stop => break,
            Some(_) = connections.join_next() => {}
            accepted = listener.accept() => match accepted {
                Ok((stream, address)) => {
                    open.retain(|(task, _)| !task.is_finished());
                    if open.len() >= MAX_CONNECTIONS {
                        let visitors: Vec<_> = open.iter().map(|(_, peer)| peer.lock().clone()).collect();
                        let Some(weakest) = weakest(&visitors) else {
                            continue;
                        };
                        open.remove(weakest).0.abort();
                    }
                    let peer = Peer {
                        ip: address.ip().to_canonical(),
                        visitor: Arc::default(),
                    };
                    let app = app.clone().layer(Extension(peer.clone()));
                    open.push((connections.spawn(serve(stream, app, stopping.clone())), peer));
                }
                Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
            },
        }
    }
    drop(listener);
    let _ = tokio::time::timeout(STOP_GRACE, async {
        while connections.join_next().await.is_some() {}
    })
    .await;
}

async fn serve(stream: TcpStream, app: Router, stopping: watch::Receiver<bool>) {
    let mut connection = pin!(
        http1::Builder::new()
            .timer(TokioTimer::new())
            .header_read_timeout(HEADER_TIMEOUT)
            .max_buf_size(64 * 1024)
            .serve_connection(TokioIo::new(stream), TowerToHyperService::new(app))
    );
    tokio::select! {
        _ = connection.as_mut() => return,
        () = stopped(stopping) => connection.as_mut().graceful_shutdown(),
    }
    let _ = connection.await;
}
