use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Deserialize;
use serde_json::Value;
use skinwatch_client::{Client, ClientEvent};
use skinwatch_core::message::Message;
use skinwatch_core::types::{AlertEvent, Notice, WidgetSnapshot};
use tauri::{AppHandle, Emitter, Manager, async_runtime};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::mpsc::UnboundedReceiver;

use crate::session::{self, Shell};
use crate::{autostart, links, test_data_dir, tray, widget, windows};

const ITEM: &str = "item";
const VIEW: &str = "view";
const ALERT: &str = "alert";
const NOTICE: &str = "notice";
const WIDGET: &str = "widget";
const STATE: &str = "state-changed";

pub fn open_notifications_in_the_app(app: &AppHandle) -> tauri_plugin_notification::Result<()> {
    let handle = app.clone();
    app.notification().on_action(move |action| {
        let wanted = |key| action.notification()?.extra().get(key)?.as_str();
        if let Some(name) = wanted(ITEM) {
            links::open_item(&handle, name.into());
        } else if let Some(path) = wanted(VIEW) {
            links::open_view(&handle, path.into());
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
            Ok(alert) => notify(app, &Message::from(&alert)),
            Err(_) => return,
        },
        NOTICE => match Notice::deserialize(&payload) {
            Ok(notice) => notify(app, &Message::from(&notice)),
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
        STATE => {
            autostart::fill_in(app, payload.get_mut("settings"));
            windows::show_unseen(app, &payload);
        }
        "prices-updated" | "inventory-updated" | "entries-updated" | "loadouts-updated"
        | "profile-updated" | "trade-ups-updated" | "looks-updated" => {}
        _ => return,
    }
    let _ = app.emit(name, &payload);
}

fn notify(app: &AppHandle, message: &Message) {
    let shown = app
        .notification()
        .builder()
        .title(&message.title)
        .body(&message.body)
        .extra(ITEM, &message.item)
        .extra(VIEW, message.view);
    if let Err(error) = shown.show() {
        eprintln!("notification: {error}");
    }
}
