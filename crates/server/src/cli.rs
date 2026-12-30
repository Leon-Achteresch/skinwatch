use std::collections::HashMap;
use std::error::Error;
use std::ffi::OsString;
use std::fs::{self, File};
use std::net::SocketAddr;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;
use std::{fmt, io};

use axum::body::Bytes;
use skinwatch_engine::{Engine, EngineConfig, EngineError, Secrets};
use skinwatch_server::{
    Accounts, Archives, Asset, Assets, LoginConfig, MatchSource, Server, ServerConfig,
    create_private_dir, random_hex, write_private,
};
use tokio::signal::unix::{SignalKind, signal};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;
use tokio_postgres::config::{Config as Database, SslMode};
use url::Url;

use crate::database::{AccountDatabase, OWNER, PriceDatabase};
use crate::read_demo;
use crate::steam_bot::{self, SteamBot};

const USAGE: &str = "\
skinwatch-server [OPTIONEN]   startet den Server
skinwatch-server steam-login  meldet das Steam-Konto an, das neue Matches holt

  --data-dir ORDNER     SKINWATCH_DATA_DIR    Datenordner (Pflicht)
  --bind ADRESSE        SKINWATCH_BIND        Standard: 127.0.0.1:47800
  --public-url URL      SKINWATCH_PUBLIC_URL  Adresse hinter dem TLS-Proxy
  --assets ORDNER       SKINWATCH_ASSETS      gebaute Oberfläche, Standard: dist

Anmelden mit E-Mail und Passwort (Pflicht, nur als Umgebungsvariablen):
  SKINWATCH_SUPABASE_URL    Adresse von Supabase
  SKINWATCH_SUPABASE_KEY    der anon-Schlüssel von Supabase
  SKINWATCH_OWNER           deine E-Mail, dieses Konto verwaltet den Server

Passwort vergessen, E-Mail ändern und Konto löschen anbieten (nur als Umgebungsvariable):
  SKINWATCH_SUPABASE_ADMIN_KEY  der service_role-Schlüssel von Supabase

Skins drehbar in 3D zeigen (nur als Umgebungsvariable):
  SKINWATCH_VIEWER_DIR      Ordner aus viewer3d/README.md, ohne ihn gibt es nur Bilder

Neue Matches von selbst laden (nur als Umgebungsvariable, dazu einmal steam-login):
  SKINWATCH_STEAM_KEY       Schlüssel von https://steamcommunity.com/dev/apikey

Konto und Preise in Postgres speichern (nur als Umgebungsvariable):
  DATABASE_URL              postgres://benutzer:passwort@db:5432/postgres

API-Schlüssel stehen in ORDNER/keys.json: {\"markt\": \"schlüssel\"}, nur für dich lesbar (chmod 600).
Am einfachsten trägst du sie in den Einstellungen von Skinwatch ein.";
const LOCK: &str = "server.lock";
const INSTANCE: &str = "instance";
const KEYS: &str = "keys.json";
const PREVIEW: &str = "/og.png";
const ENGINE_GRACE: Duration = Duration::from_secs(5);

type Failure = Box<dyn Error + Send + Sync>;

pub fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1).peekable();
    if args.next_if(|arg| arg == "--help" || arg == "-h").is_some() {
        println!("{USAGE}");
        return ExitCode::SUCCESS;
    }
    if args.next_if(|arg| arg == read_demo::COMMAND).is_some() {
        let url = args.next().unwrap_or_default();
        return read_demo::main(&url.to_string_lossy());
    }
    let wants_login = args.next_if(|arg| arg == steam_bot::COMMAND).is_some();
    let done = Options::read(args, |name| std::env::var_os(name)).and_then(|options| {
        let runtime = tokio::runtime::Runtime::new()?;
        match wants_login {
            true => runtime.block_on(steam_bot::log_in(&options.data_dir)),
            false => runtime.block_on(run(options)),
        }
    });
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

#[derive(PartialEq)]
struct SteamKey(String);

impl fmt::Debug for SteamKey {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("SteamKey")
    }
}

#[derive(Debug, PartialEq)]
struct Options {
    data_dir: PathBuf,
    bind: SocketAddr,
    public_url: Option<Url>,
    assets: PathBuf,
    viewer: Option<PathBuf>,
    steam_key: Option<SteamKey>,
    login: LoginConfig,
    database: Option<Database>,
}

fn read_login(environment: impl Fn(&str) -> Option<String>) -> Result<LoginConfig, Failure> {
    let admin_key = environment("SKINWATCH_SUPABASE_ADMIN_KEY");
    let variables = [
        "SKINWATCH_SUPABASE_URL",
        "SKINWATCH_SUPABASE_KEY",
        "SKINWATCH_OWNER",
    ];
    match variables.map(environment) {
        [Some(url), Some(supabase_key), Some(owner)] => Ok(LoginConfig {
            supabase_url: Url::parse(&url)
                .ok()
                .filter(|url| matches!(url.scheme(), "http" | "https"))
                .ok_or("SKINWATCH_SUPABASE_URL ist keine gültige Adresse.")?,
            supabase_key,
            admin_key,
            owner,
        }),
        _ => Err(format!(
            "Für die Anmeldung braucht es alle drei: {}.",
            variables.join(", ")
        )
        .into()),
    }
}

fn read_database(url: &str) -> Result<Database, Failure> {
    let database: Database = url.parse().map_err(
        |_| "DATABASE_URL ist nicht lesbar. So sieht sie aus: postgres://benutzer:passwort@db:5432/postgres",
    )?;
    if database.get_ssl_mode() == SslMode::Require {
        return Err("DATABASE_URL verlangt mit sslmode=require eine verschlüsselte Verbindung, die kann Skinwatch nicht. Erreichst du die Datenbank über ein privates Netz, nimm sslmode=disable.".into());
    }
    Ok(database)
}

impl Options {
    fn read(
        mut args: impl Iterator<Item = OsString>,
        environment: impl Fn(&str) -> Option<OsString>,
    ) -> Result<Self, Failure> {
        let mut flags = HashMap::new();
        while let Some(flag) = args.next() {
            let name = match flag.to_str() {
                Some("--data-dir") => "SKINWATCH_DATA_DIR",
                Some("--bind") => "SKINWATCH_BIND",
                Some("--public-url") => "SKINWATCH_PUBLIC_URL",
                Some("--assets") => "SKINWATCH_ASSETS",
                _ => return Err(USAGE.into()),
            };
            flags.insert(name, args.next().ok_or(USAGE)?);
        }
        let mut value = |name| {
            flags
                .remove(name)
                .or_else(|| environment(name))
                .filter(|value| !value.is_empty())
        };
        let text = |name: &str| {
            let value = environment(name)?.to_string_lossy().trim().to_owned();
            Some(value).filter(|value| !value.is_empty())
        };
        let data_dir = value("SKINWATCH_DATA_DIR").ok_or("Der Datenordner fehlt (--data-dir).")?;
        let bind = value("SKINWATCH_BIND").unwrap_or("127.0.0.1:47800".into());
        let public_url =
            value("SKINWATCH_PUBLIC_URL").map(|url| Url::parse(&url.to_string_lossy()));
        Ok(Self {
            data_dir: data_dir.into(),
            bind: bind
                .to_string_lossy()
                .parse()
                .map_err(|_| "--bind braucht die Form 127.0.0.1:47800.")?,
            public_url: public_url
                .transpose()
                .map_err(|_| "--public-url ist keine gültige Adresse.")?,
            assets: value("SKINWATCH_ASSETS").unwrap_or("dist".into()).into(),
            viewer: text("SKINWATCH_VIEWER_DIR").map(PathBuf::from),
            steam_key: text("SKINWATCH_STEAM_KEY").map(SteamKey),
            login: read_login(text)?,
            database: text("DATABASE_URL")
                .map(|url| read_database(&url))
                .transpose()?,
        })
    }
}

async fn run(options: Options) -> Result<(), Failure> {
    let assets = load_assets(&options.assets, options.public_url.as_ref())?;
    create_private_dir(&options.data_dir)?;
    let _lock = lock(&options.data_dir)?;
    let keys = Keys::load(&options.data_dir)?;
    let mut interrupted = signal(SignalKind::interrupt())?;
    let mut terminated = signal(SignalKind::terminate())?;

    let (engine_events, received) = mpsc::unbounded_channel();
    let mut config = EngineConfig::new(options.data_dir.clone());
    let mut archives: Option<Archives> = None;
    if let Some(database) = options.database {
        let database = PriceDatabase::new(database, instance(&options.data_dir)?);
        let database = Arc::new(database);
        config.archive = Some(database.clone());
        config.accounts = Some(Arc::new(AccountDatabase::new(&database, OWNER)));
        archives = Some(Box::new(move |account| {
            Arc::new(AccountDatabase::new(&database, account))
        }));
    }
    let engine = Engine::open(config, Arc::new(keys), engine_events)?;
    if let Some(notice) = engine.startup_notice() {
        eprintln!("{notice}");
    }
    let source = options.steam_key.and_then(|SteamKey(key)| {
        let bot = SteamBot::load(&options.data_dir, key, options.viewer.clone());
        if bot.is_none() {
            eprintln!("Neue Matches lädt der Server erst nach: skinwatch-server steam-login");
        }
        Some(Arc::new(bot?) as Arc<dyn MatchSource>)
    });
    let accounts = Accounts::new(
        Arc::clone(&engine),
        received,
        &options.data_dir,
        archives,
        source,
    );
    let accounts = Arc::new(accounts);
    let encrypted = options
        .public_url
        .as_ref()
        .is_some_and(|url| url.scheme() == "https");
    let config = ServerConfig {
        bind: options.bind,
        data_dir: options.data_dir,
        public_url: options.public_url,
        assets,
        viewer_dir: options.viewer,
        login: options.login,
    };
    let server = Server::start(config, Arc::clone(&accounts)).await?;
    println!("Skinwatch läuft auf {}.", server.address());
    if !encrypted && !server.address().ip().is_loopback() {
        eprintln!(
            "Achtung: Ohne https in --public-url klappt die Anmeldung nur auf diesem Computer."
        );
    }
    let mut running = {
        let engine = Arc::clone(&engine);
        tokio::spawn(async move { engine.run().await })
    };
    let devices = server.devices();
    let woken = Arc::clone(&accounts);
    tokio::spawn(async move { woken.wake(&devices).await });
    tokio::spawn(Arc::clone(&accounts).load_matches());
    let stop = async {
        tokio::select! {
            _ = interrupted.recv() => {}
            _ = terminated.recv() => {}
        }
    };
    let ended = until_stopped(&mut running, stop).await;
    server.stop().await;
    let stopped = async {
        accounts.stop().await;
        engine.shutdown();
        if ended.is_ok() {
            let _ = running.await;
        }
    };
    let _ = tokio::time::timeout(ENGINE_GRACE, stopped).await;
    ended
}

async fn until_stopped(
    engine: &mut JoinHandle<()>,
    stop: impl Future<Output = ()>,
) -> Result<(), Failure> {
    tokio::select! {
        () = stop => Ok(()),
        ended = engine => Err(match ended {
            Ok(()) => "Fehler: Der Preisdienst hat sich von selbst beendet.",
            Err(_) => "Fehler: Der Preisdienst ist abgestürzt.",
        }
        .into()),
    }
}

fn lock(data_dir: &Path) -> Result<File, Failure> {
    let file = File::create(data_dir.join(LOCK))?;
    file.try_lock()
        .map_err(|_| "Für diesen Datenordner läuft Skinwatch schon.")?;
    Ok(file)
}

fn instance(data_dir: &Path) -> io::Result<String> {
    let path = data_dir.join(INSTANCE);
    match fs::read_to_string(&path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            let id = random_hex::<8>()?;
            write_private(&path, id.as_bytes())?;
            Ok(id)
        }
        known => known,
    }
}

fn load_assets(root: &Path, public_url: Option<&Url>) -> Result<Assets, Failure> {
    let mut files = HashMap::new();
    collect(root, "", &mut files)
        .map_err(|error| format!("Die Oberfläche in {} fehlt: {error}", root.display()))?;
    let Some(page) = files.get_mut("index.html") else {
        return Err(format!("In {} fehlt index.html.", root.display()).into());
    };
    if let Some(picture) = public_url.and_then(|url| url.join(PREVIEW).ok()) {
        let [short, full] = [PREVIEW, picture.as_str()].map(|link| format!("\"{link}\""));
        *page = String::from_utf8_lossy(page).replace(&short, &full).into();
    }
    Ok(Arc::new(move |path| {
        let bytes = files.get(path)?.clone();
        Some(Asset {
            bytes,
            mime: mime(path).into(),
        })
    }))
}

fn collect(folder: &Path, prefix: &str, files: &mut HashMap<String, Bytes>) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let name = format!("{prefix}{}", entry.file_name().to_string_lossy());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            collect(&entry.path(), &format!("{name}/"), files)?;
        } else if kind.is_file() {
            files.insert(name, fs::read(entry.path())?.into());
        }
    }
    Ok(())
}

fn mime(path: &str) -> &'static str {
    match path.rsplit('.').next() {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript",
        Some("css") => "text/css",
        Some("woff2") => "font/woff2",
        Some("png") => "image/png",
        Some("svg") => "image/svg+xml",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

struct Keys {
    path: PathBuf,
    known: Mutex<HashMap<String, String>>,
}

impl Keys {
    fn load(data_dir: &Path) -> Result<Self, Failure> {
        let path = data_dir.join(KEYS);
        let known = Mutex::new(Self::read(&path)?);
        Ok(Self { path, known })
    }

    fn read(path: &Path) -> Result<HashMap<String, String>, Failure> {
        let mode = match fs::metadata(path) {
            Ok(metadata) => metadata.permissions().mode(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(HashMap::new()),
            Err(error) => return Err(error.into()),
        };
        if mode & 0o077 != 0 {
            return Err(format!(
                "{KEYS} ist für andere lesbar. Bitte: chmod 600 {}",
                path.display()
            )
            .into());
        }
        serde_json::from_slice(&fs::read(path)?)
            .map_err(|_| format!("{KEYS} braucht die Form {{\"markt\": \"schlüssel\"}}.").into())
    }

    fn change(&self, change: impl FnOnce(&mut HashMap<String, String>)) -> Result<(), EngineError> {
        let mut known = self.known.lock().unwrap_or_else(PoisonError::into_inner);
        let mut next = Self::read(&self.path)
            .map_err(|error| EngineError::new("storage", error.to_string()))?;
        change(&mut next);
        serde_json::to_vec_pretty(&next)
            .map_err(io::Error::from)
            .and_then(|bytes| write_private(&self.path, &bytes))
            .map_err(|_| {
                EngineError::new(
                    "storage",
                    "Der Schlüssel konnte auf dem Server nicht gespeichert werden.",
                )
            })?;
        *known = next;
        Ok(())
    }
}

impl Secrets for Keys {
    fn get(&self, id: &str) -> Result<Option<String>, EngineError> {
        let known = self.known.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(known.get(id).cloned())
    }

    fn set(&self, id: &str, value: &str) -> Result<(), EngineError> {
        self.change(|keys| {
            keys.insert(id.into(), value.into());
        })
    }

    fn delete(&self, id: &str) -> Result<(), EngineError> {
        self.change(|keys| {
            keys.remove(id);
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOGIN: [(&str, &str); 3] = [
        ("SKINWATCH_SUPABASE_URL", "https://supabase.example"),
        ("SKINWATCH_SUPABASE_KEY", " anon-geheim\n"),
        ("SKINWATCH_OWNER", "ich@example.org"),
    ];

    fn options(args: &[&str], environment: &[(&str, &str)]) -> Result<Options, String> {
        let environment: HashMap<_, _> = environment.iter().copied().collect();
        Options::read(args.iter().map(OsString::from), |name| {
            environment.get(name).map(OsString::from)
        })
        .map_err(|error| error.to_string())
    }

    #[test]
    fn flags_win_over_the_environment_and_defaults_stay_local() {
        let folder = ("SKINWATCH_DATA_DIR", "/b");
        let read = options(
            &["--data-dir", "/a"],
            &[&LOGIN[..], &[folder, ("SKINWATCH_PUBLIC_URL", "")]].concat(),
        );
        let expected = Options {
            data_dir: "/a".into(),
            bind: "127.0.0.1:47800".parse().unwrap(),
            public_url: None,
            assets: "dist".into(),
            viewer: None,
            steam_key: None,
            login: LoginConfig {
                supabase_url: Url::parse("https://supabase.example").unwrap(),
                supabase_key: "anon-geheim".into(),
                admin_key: None,
                owner: "ich@example.org".into(),
            },
            database: None,
        };
        assert_eq!(read, Ok(expected));
        let read = options(
            &["--public-url", "https://a.example"],
            &[&LOGIN[..], &[folder]].concat(),
        )
        .unwrap();
        assert_eq!(
            read.public_url,
            Some(Url::parse("https://a.example").unwrap())
        );
    }

    #[test]
    fn wrong_options_are_explained() {
        assert!(options(&[], &[]).unwrap_err().contains("--data-dir"));
        assert!(
            options(&["--data-dir", "/a", "--bind", "überall"], &[])
                .unwrap_err()
                .contains("--bind")
        );
        assert_eq!(options(&["--data-dir"], &[]).unwrap_err(), USAGE);
        assert_eq!(options(&["--verbose", "1"], &[]).unwrap_err(), USAGE);
    }

    #[test]
    fn login_and_database_come_from_the_environment_and_stay_hidden() {
        let database = ("DATABASE_URL", "postgres://sw:pg-geheim@db:5432/postgres");
        let admin = ("SKINWATCH_SUPABASE_ADMIN_KEY", " admin-geheim\n");
        let steam = ("SKINWATCH_STEAM_KEY", "steam-geheim");
        let args = ["--data-dir", "/a"];
        let read = options(&args, &[&LOGIN[..], &[database, admin, steam]].concat()).unwrap();
        assert_eq!(read.login.supabase_key, "anon-geheim");
        assert_eq!(read.login.admin_key.as_deref(), Some("admin-geheim"));
        assert!(read.database.is_some());
        assert_eq!(read.steam_key, Some(SteamKey("steam-geheim".into())));
        assert!(!format!("{read:?}").contains("geheim"));

        let empty = LOGIN.map(|(name, _)| (name, ""));
        for missing in [&LOGIN[..2], &empty, &[]] {
            let refused = options(&args, missing).unwrap_err();
            assert!(refused.contains("SKINWATCH_OWNER") && !refused.contains("geheim"));
        }
        let wrong = [("SKINWATCH_SUPABASE_URL", "supabase"), LOGIN[1], LOGIN[2]];
        assert!(options(&args, &wrong).is_err());
    }

    #[test]
    fn a_database_that_wants_encryption_is_refused() {
        for (url, hint) in [
            (
                "postgres://sw:geheim@db/postgres?sslmode=require",
                "sslmode",
            ),
            ("postgres://sw:geheim@db:port/postgres", "nicht lesbar"),
        ] {
            let environment = [&LOGIN[..], &[("DATABASE_URL", url)]].concat();
            let refused = options(&["--data-dir", "/a"], &environment).unwrap_err();
            assert!(refused.contains(hint), "{refused}");
            assert!(!refused.contains("geheim"));
        }
    }

    #[test]
    fn keys_stay_in_a_private_file() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Keys::load(dir.path()).unwrap().get("csfloat"), Ok(None));
        let path = dir.path().join(KEYS);
        fs::write(&path, r#"{"csfloat": "geheim"}"#).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        let refused = Keys::load(dir.path()).err().unwrap().to_string();
        assert!(refused.contains("chmod 600") && !refused.contains("geheim"));
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        let keys = Keys::load(dir.path()).unwrap();
        assert_eq!(keys.get("csfloat"), Ok(Some("geheim".into())));
        assert_eq!(keys.get("dmarket"), Ok(None));

        fs::write(&path, r#"{"csfloat": "geheim", "waxpeer": "von Hand"}"#).unwrap();
        keys.set("dmarket", "neu").unwrap();
        keys.delete("csfloat").unwrap();
        let mode = fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        for keys in [keys, Keys::load(dir.path()).unwrap()] {
            assert_eq!(keys.get("csfloat"), Ok(None));
            assert_eq!(keys.get("dmarket"), Ok(Some("neu".into())));
            assert_eq!(keys.get("waxpeer"), Ok(Some("von Hand".into())));
        }

        fs::write(&path, "geheim-kaputt").unwrap();
        let refused = Keys::load(dir.path()).err().unwrap().to_string();
        assert!(!refused.contains("geheim"));
    }

    #[test]
    fn a_data_folder_belongs_to_one_server_and_keeps_its_instance() {
        let dir = tempfile::tempdir().unwrap();
        let first = lock(dir.path()).unwrap();
        assert!(lock(dir.path()).is_err());
        drop(first);
        assert!(lock(dir.path()).is_ok());
        let id = instance(dir.path()).unwrap();
        assert_eq!(id.len(), 16);
        assert_eq!(instance(dir.path()).unwrap(), id);
    }

    #[test]
    fn assets_come_only_from_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("dist");
        fs::create_dir_all(root.join("assets")).unwrap();
        assert!(load_assets(&root, None).is_err());
        fs::write(dir.path().join("geheim.txt"), "x").unwrap();
        fs::write(root.join("index.html"), "seite").unwrap();
        fs::write(root.join("assets/a.js"), "skript").unwrap();
        std::os::unix::fs::symlink(dir.path().join("geheim.txt"), root.join("link.txt")).unwrap();
        let assets = load_assets(&root, None).unwrap();
        let script = assets("assets/a.js").unwrap();
        assert_eq!(
            (&*script.bytes, script.mime.as_str()),
            (b"skript".as_slice(), "text/javascript")
        );
        assert_eq!(
            assets("index.html").unwrap().mime,
            "text/html; charset=utf-8"
        );
        for path in ["link.txt", "../geheim.txt", "assets", ""] {
            assert!(assets(path).is_none());
        }
        for (path, expected) in [
            ("landing/start.webp", "image/webp"),
            ("robots.txt", "text/plain; charset=utf-8"),
            ("og.png", "image/png"),
            ("sw.js", "text/javascript"),
            ("unbekannt.xyz", "application/octet-stream"),
        ] {
            assert_eq!(mime(path), expected);
        }
    }

    #[test]
    fn the_preview_of_a_link_names_its_picture_with_the_full_address() {
        let root = tempfile::tempdir().unwrap();
        let page = r#"<meta property="og:image" content="/og.png" /><p>ä</p>"#;
        fs::write(root.path().join("index.html"), page).unwrap();
        let shown = |url: Option<&str>| {
            let url = url.map(|url| Url::parse(url).unwrap());
            let assets = load_assets(root.path(), url.as_ref()).unwrap();
            String::from_utf8(assets("index.html").unwrap().bytes.to_vec()).unwrap()
        };
        assert_eq!(shown(None), page);
        assert_eq!(
            shown(Some("https://skins.example.org")),
            r#"<meta property="og:image" content="https://skins.example.org/og.png" /><p>ä</p>"#
        );
    }

    #[tokio::test]
    async fn an_engine_that_ends_or_crashes_ends_the_server_with_an_error() {
        let mut crashed = tokio::spawn(async { panic!("kaputt") });
        let error = until_stopped(&mut crashed, std::future::pending()).await;
        assert!(error.unwrap_err().to_string().contains("abgestürzt"));
        let mut ended = tokio::spawn(async {});
        let error = until_stopped(&mut ended, std::future::pending()).await;
        assert!(error.unwrap_err().to_string().contains("beendet"));
        let mut running = tokio::spawn(std::future::pending());
        assert!(until_stopped(&mut running, async {}).await.is_ok());
    }
}
