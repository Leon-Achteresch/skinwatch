use std::time::Duration;

use serde_json::Value;
use tauri::webview::WebviewWindowBuilder;
use tauri::{App, AppHandle, Manager, Window, WindowEvent};

use crate::popover;
use crate::session::Shell;

pub const MAIN: &str = "main";
pub const POPOVER: &str = "popover";
pub const STEAM: &str = "steam";
const LEAVE_FULLSCREEN: Duration = Duration::from_secs(1);
const ESCAPE_HIDES: &str = "window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !event.defaultPrevented) {
    window.__TAURI_INTERNALS__.invoke('call', { name: 'hide_popover' })
  }
})";

pub fn create(app: &App) -> tauri::Result<()> {
    for config in &app.config().app.windows {
        let mut window = WebviewWindowBuilder::from_config(app, config)?;
        if config.label == POPOVER {
            window = window.initialization_script(ESCAPE_HIDES);
            #[cfg(target_os = "macos")]
            {
                window = window.transparent(true).visible_on_all_workspaces(true);
            }
            #[cfg(not(target_os = "macos"))]
            {
                window = window.background_color(tauri::window::Color(16, 16, 18, 255));
            }
        }
        window.build()?;
    }
    Ok(())
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn show_unseen(app: &AppHandle, state: &Value) {
    let unseen = state["unseenAlerts"].as_i64().filter(|count| *count > 0);
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.set_badge_count(unseen);
    }
}

pub fn on_event(window: &Window, event: &WindowEvent) {
    match event {
        WindowEvent::CloseRequested { api, .. } if window.label() != STEAM => {
            api.prevent_close();
            hide(window);
        }
        WindowEvent::Focused(true) => {
            if let Some(shell) = window.try_state::<Shell>() {
                shell.wake();
            }
        }
        WindowEvent::Focused(false) if window.label() == POPOVER => {
            popover::hide(window.app_handle());
        }
        _ => {}
    }
}

fn hide(window: &Window) {
    if !window.is_fullscreen().unwrap_or(false) {
        let _ = window.hide();
        return;
    }
    let _ = window.set_fullscreen(false);
    let window = window.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(LEAVE_FULLSCREEN).await;
        let _ = window.hide();
    });
}
