#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod autostart;
mod collector;
mod commands;
mod events;
mod export;
mod links;
#[cfg(target_os = "macos")]
mod menu;
mod popover;
mod secrets;
mod session;
mod steam_matches;
mod steam_window;
mod text;
mod tray;
mod updates;
mod widget;
mod windows;

use std::error::Error;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use std::{env, fs, io};

use rfd::MessageLevel;
use skinwatch_engine::EngineConfig;
use tauri::async_runtime;
use tauri::{App, AppHandle, Emitter, Manager, RunEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_window_state::StateFlags;

use collector::Collector;
use links::Links;
use popover::Popover;
use secrets::Keychain;
use session::Shell;
use steam_window::SteamWindow;
use updates::Updates;

const STARTED_AT_LOGIN: &str = "--autostart";
const SHUTDOWN_LIMIT: Duration = Duration::from_secs(8);

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            windows::show_main(app);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_positioner::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![STARTED_AT_LOGIN]),
        ))
        .invoke_handler(tauri::generate_handler![commands::call])
        .on_window_event(windows::on_event)
        .setup(|app| {
            if let Err(error) = start(app) {
                message(
                    MessageLevel::Error,
                    "Skinwatch startet nicht",
                    &error.to_string(),
                );
                app.handle().cleanup_before_exit();
                std::process::exit(1);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Skinwatch could not start")
        .run(|app, event| match event {
            RunEvent::Exit => stop(app),
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => windows::show_main(app),
            _ => {}
        });
}

fn start(app: &mut App) -> Result<(), Box<dyn Error>> {
    let data_dir = match test_data_dir() {
        Some(dir) => dir,
        None => app.path().app_data_dir()?,
    };
    create_private_dir(&data_dir)
        .map_err(|error| format!("Der Datenordner ist nicht nutzbar: {error}"))?;
    let keychain = Keychain {
        service: if test_data_dir().is_some() {
            "dev.skinwatch.app.test"
        } else {
            "dev.skinwatch.app"
        },
    };
    let app_handle = app.handle().clone();
    let page = app_handle.clone();
    let collector = Collector::start(
        EngineConfig::new(data_dir.join("prices")),
        data_dir.join("service.json"),
        Arc::new(keychain),
        Box::new(move || {
            let _ = page.emit("service-changed", ());
        }),
    );
    app_handle.plugin(
        tauri_plugin_window_state::Builder::new()
            .with_state_flags(
                StateFlags::SIZE
                    | StateFlags::POSITION
                    | StateFlags::MAXIMIZED
                    | StateFlags::FULLSCREEN,
            )
            .with_filter(|label| label == windows::MAIN)
            .with_filename(data_dir.join("window-state.json").to_string_lossy())
            .build(),
    )?;
    app.manage(Links::default());
    app.manage(Popover::default());
    app.manage(SteamWindow::default());
    app.manage(Updates::default());
    app.manage(Shell::new(data_dir, keychain, collector));

    #[cfg(target_os = "macos")]
    menu::create(app)?;
    windows::create(app)?;
    tray::create(app)?;
    events::open_notifications_in_the_app(&app_handle)?;
    session::restore(&app_handle)?;
    updates::watch(&app_handle);

    let shows_again = updates::shows_again(&app.state::<Shell>().data_dir);
    if shows_again || !env::args().any(|arg| arg == STARTED_AT_LOGIN) {
        windows::show_main(&app_handle);
    }
    for url in app.deep_link().get_current()?.unwrap_or_default() {
        links::open(&app_handle, &url);
    }
    app.deep_link().on_open_url(move |event| {
        for url in event.urls() {
            links::open(&app_handle, &url);
        }
    });
    Ok(())
}

fn stop(app: &AppHandle) {
    let Some(shell) = app.try_state::<Shell>() else {
        return;
    };
    let stopped = async_runtime::block_on(async {
        tokio::time::timeout(SHUTDOWN_LIMIT, shell.collector.stop()).await
    });
    if stopped.is_err() {
        eprintln!("shutdown took too long");
    }
}

fn message(level: MessageLevel, title: &str, text: &str) {
    rfd::MessageDialog::new()
        .set_level(level)
        .set_title(title)
        .set_description(text)
        .show();
}

fn test_data_dir() -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        env::var_os("SKINWATCH_DATA_DIR").map(PathBuf::from)
    } else {
        None
    }
}

fn create_private_dir(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    #[cfg(unix)]
    fs::set_permissions(dir, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    Ok(())
}
