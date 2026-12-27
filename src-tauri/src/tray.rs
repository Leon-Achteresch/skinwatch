use serde_json::Value;
use skinwatch_core::types::Cents;
use tauri::menu::MenuBuilder;
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager};

use crate::{Shell, popover, text, windows};

const ID: &str = "main";

pub fn create(app: &App) -> tauri::Result<()> {
    let menu = MenuBuilder::new(app)
        .text("open", "Öffnen")
        .text("refresh", "Preise aktualisieren")
        .separator()
        .text("quit", "Beenden")
        .build()?;
    let tray = TrayIconBuilder::with_id(ID)
        .tooltip(text::tooltip(None))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => windows::show_main(app),
            "refresh" => refresh(app.clone()),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            tauri_plugin_positioner::on_tray_event(tray.app_handle(), &event);
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state,
                ..
            } = event
            {
                popover::on_tray_click(tray.app_handle(), button_state);
            }
        });
    #[cfg(target_os = "macos")]
    let tray = tray.icon_templated(tauri::include_image!("icons/tray@2x.png"));
    #[cfg(not(target_os = "macos"))]
    let tray = tray.icon(tauri::include_image!("icons/32x32.png"));
    tray.build(app)?;
    Ok(())
}

fn refresh(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        if let Err(error) = app
            .state::<Shell>()
            .service
            .call("refresh_prices", Value::Null)
            .await
        {
            eprintln!("refresh from the tray: {}", error.code);
        }
    });
}

pub fn show_net(app: &AppHandle, net_cents: Option<Cents>) {
    if let Some(tray) = app.tray_by_id(ID) {
        let _ = tray.set_tooltip(Some(text::tooltip(net_cents)));
    }
}
