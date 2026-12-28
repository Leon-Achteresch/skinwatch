mod devices;
mod files;
mod login;
mod routes;
#[cfg(test)]
mod tests;
mod viewer;

use std::io;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::pin::pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::{Extension, Router};
use devices::Devices;
pub use devices::{Device, random_hex};
pub use files::{create_private_dir, write_private};
use futures::future::{BoxFuture, FutureExt};
use hyper::server::conn::http1;
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::service::TowerToHyperService;
use login::Login;
pub use login::LoginConfig;
use serde_json::Value;
use skinwatch_core::now_ms;
use skinwatch_engine::{Engine, EngineError};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{broadcast, oneshot, watch};
use tokio::task::{AbortHandle, JoinHandle, JoinSet};
use url::Url;

const MAX_CONNECTIONS: usize = 128;
const MAX_STREAMS_PER_DEVICE: usize = 8;
const HEADER_TIMEOUT: Duration = Duration::from_secs(if cfg!(test) { 1 } else { 15 });
const STOP_GRACE: Duration = Duration::from_secs(3);

pub trait Backend: Send + Sync + 'static {
    fn dispatch(
        &self,
        command: String,
        args: Value,
    ) -> BoxFuture<'static, Result<Value, EngineError>>;

    fn contribute(
        &self,
        from: String,
        packed: Vec<u8>,
    ) -> BoxFuture<'static, Result<bool, EngineError>>;
}

impl Backend for Arc<Engine> {
    fn dispatch(
        &self,
        command: String,
        args: Value,
    ) -> BoxFuture<'static, Result<Value, EngineError>> {
        let engine = Arc::clone(self);
        async move { Engine::dispatch(&engine, &command, args).await }.boxed()
    }

    fn contribute(
        &self,
        from: String,
        packed: Vec<u8>,
    ) -> BoxFuture<'static, Result<bool, EngineError>> {
        let engine = Arc::clone(self);
        async move { Engine::contribute(&engine, &from, packed).await }.boxed()
    }
}

pub struct Asset {
    pub bytes: Vec<u8>,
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

#[derive(Clone)]
struct Peer {
    ip: IpAddr,
    signed_in: Arc<AtomicBool>,
}

impl Peer {
    fn set_signed_in(&self, signed_in: bool) {
        self.signed_in.store(signed_in, Ordering::Relaxed);
    }

    fn is_signed_in(&self) -> bool {
        self.signed_in.load(Ordering::Relaxed)
    }
}

struct Stream {
    device: String,
    peer: Peer,
    open: oneshot::Sender<()>,
}

struct Shared {
    address: SocketAddr,
    public_url: Option<Url>,
    assets: Assets,
    viewer_dir: Option<PathBuf>,
    backend: Box<dyn Backend>,
    events: broadcast::Sender<ServerEvent>,
    devices: Mutex<Devices>,
    login: Login,
    streams: Mutex<Vec<Stream>>,
    stopping: watch::Sender<bool>,
}

impl Shared {
    fn devices(&self) -> MutexGuard<'_, Devices> {
        self.devices.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn revoke(&self, id: &str) -> io::Result<bool> {
        let removed = self.devices().remove(id);
        self.stopping.send_modify(|_| {});
        removed
    }

    fn open_stream(&self, device: &str, peer: Peer) -> oneshot::Receiver<()> {
        let (open, closed) = oneshot::channel();
        let mut streams = self.streams.lock().unwrap_or_else(PoisonError::into_inner);
        streams.retain(|stream| !stream.open.is_closed());
        let same: Vec<usize> = (0..streams.len())
            .filter(|index| streams[*index].device == device)
            .collect();
        if same.len() >= MAX_STREAMS_PER_DEVICE {
            streams.remove(same[0]).peer.set_signed_in(false);
        }
        streams.push(Stream {
            device: device.into(),
            peer,
            open,
        });
        closed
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
    pub async fn start(
        config: ServerConfig,
        backend: impl Backend,
        events: broadcast::Sender<ServerEvent>,
    ) -> Result<Self, ServerError> {
        if config
            .public_url
            .as_ref()
            .is_some_and(|url| !is_plain_origin(url))
        {
            return Err(ServerError::PublicUrl);
        }
        let devices = Devices::open(&config.data_dir, now_ms())?;
        let unavailable = |error| ServerError::Bind(config.bind, error);
        let listener = TcpListener::bind(config.bind).await.map_err(unavailable)?;
        let shared = Arc::new(Shared {
            address: listener.local_addr().map_err(unavailable)?,
            public_url: config.public_url,
            assets: config.assets,
            viewer_dir: config.viewer_dir,
            backend: Box::new(backend),
            events,
            devices: Mutex::new(devices),
            login: Login::new(config.login),
            streams: Mutex::default(),
            stopping: watch::Sender::new(false),
        });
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
                        let Some(oldest) = open.iter().position(|(_, peer)| !peer.is_signed_in()) else {
                            continue;
                        };
                        open.remove(oldest).0.abort();
                    }
                    let peer = Peer {
                        ip: address.ip().to_canonical(),
                        signed_in: Arc::default(),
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
