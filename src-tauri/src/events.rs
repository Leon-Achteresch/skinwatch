use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Deserialize;
use serde_json::Value;
use skinwatch_client::{Client, ClientEvent};
use skinwatch_core::types::{AlertEvent, Notice, WidgetSnapshot};
use tauri::{AppHandle, Emitter, Manager, async_runtime};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::mpsc::UnboundedReceiver;

use crate::session::{self, Shell};
use crate::{autostart, links, test_data_dir, text, tray, widget};

const ITEM: &str = "item";
const ALERT: &str = "alert";
const NOTICE: &str = "notice";
const WIDGET: &str = "widget";
const STATE: &str = "state-changed";

pub fn open_items_from_notifications(app: &AppHandle) -> tauri_plugin_notification::Result<()> {
    let handle = app.clone();
    app.notification().on_action(move |action| {
        let item = action
            .notification()
            .and_then(|shown| shown.extra().get(ITEM)?.as_str());
        if let Some(name) = item {
            links::open_item(&handle, name.into());
        }
    })
}

pub async fn forward(
    app: &AppHandle,
    client: &Arc<Client>,
    online: &AtomicBool,
    mut events: UnboundedReceiver<ClientEvent>,
) {
    while let Some(event) = events.recv().await {
        match event {
            ClientEvent::Server { name, payload } => {
                if name == STATE {
                    app.state::<Shell>().collector.ask_again();
                }
                deliver(app, &name, payload);
            }
            ClientEvent::Connection(now) => {
                online.store(now, Ordering::Relaxed);
                let _ = app.emit("connection", now);
                app.state::<Shell>().collector.ask_again();
                if now {
                    async_runtime::spawn(show_widget(app.clone()));
                    async_runtime::spawn(take_over(app.clone(), Arc::clone(client)));
                }
            }
            ClientEvent::Unpaired => session::signed_out(app, client),
        }
    }
}

async fn show_widget(app: AppHandle) {
    match app.state::<Shell>().call("get_widget", Value::Null).await {
        Ok(Value::Null) => {}
        Ok(snapshot) => deliver(&app, WIDGET, snapshot),
        Err(error) => eprintln!("widget: {}", error.code),
    }
}

async fn take_over(app: AppHandle, client: Arc<Client>) {
    if app.state::<Shell>().take_over(&client).await {
        let _ = app.emit("lists-copied", ());
    }
}

fn deliver(app: &AppHandle, name: &str, mut payload: Value) {
    match name {
        ALERT => match AlertEvent::deserialize(&payload) {
            Ok(alert) => notify(
                app,
                "Ziel erreicht",
                &text::alert(&alert),
                Some(&alert.item.name),
            ),
            Err(_) => return,
        },
        NOTICE => match Notice::deserialize(&payload) {
            Ok(notice) => {
                let item = notice.item.as_ref().map(|item| item.name.as_str());
                notify(app, &notice.title, &notice.text, item);
            }
            Err(_) => return,
        },
        WIDGET => match WidgetSnapshot::deserialize(&payload) {
            Ok(snapshot) => {
                tray::show_net(app, snapshot.net_cents);
                if test_data_dir().is_none()
                    && let Err(error) = widget::publish(&snapshot)
                {
                    eprintln!("widget: {error}");
                }
            }
            Err(_) => return,
        },
        STATE => autostart::fill_in(app, payload.get_mut("settings")),
        "prices-updated" | "inventory-updated" | "entries-updated" | "loadouts-updated" => {}
        _ => return,
    }
    let _ = app.emit(name, &payload);
}

fn notify(app: &AppHandle, title: &str, body: &str, item: Option<&str>) {
    let mut shown = app.notification().builder().title(title).body(body);
    if let Some(item) = item {
        shown = shown.extra(ITEM, item);
    }
    if let Err(error) = shown.show() {
        eprintln!("notification: {error}");
    }
}
