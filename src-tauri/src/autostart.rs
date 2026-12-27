use serde_json::{Value, json};
use skinwatch_client::ClientError;
use tauri::AppHandle;
use tauri_plugin_autostart::ManagerExt;

use crate::service::Service;

pub fn fill_in(app: &AppHandle, settings: Option<&mut Value>) {
    if let Some(settings) = settings.and_then(Value::as_object_mut) {
        let enabled = app.autolaunch().is_enabled().unwrap_or(false);
        settings.insert("autostart".into(), json!(enabled));
    }
}

pub async fn update_settings(
    app: &AppHandle,
    service: &Service,
    mut args: Value,
) -> Result<Value, ClientError> {
    let wanted = args
        .pointer_mut("/settings/autostart")
        .and_then(|autostart| std::mem::replace(autostart, json!(false)).as_bool());
    let autostart = app.autolaunch();
    let changed = match wanted {
        Some(true) if !autostart.is_enabled().unwrap_or(false) => autostart.enable(),
        Some(false) if autostart.is_enabled().unwrap_or(true) => autostart.disable(),
        _ => Ok(()),
    };
    let mut saved = service.call("update_settings", args).await?;
    if changed.is_err() {
        return Err(ClientError::new(
            "autostart",
            "Der Autostart ließ sich nicht ändern. Alle anderen Einstellungen sind gespeichert.",
        ));
    }
    fill_in(app, Some(&mut saved));
    Ok(saved)
}
