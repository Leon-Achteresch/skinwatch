use std::sync::atomic::Ordering;

use serde::Deserialize;
use serde_json::Value;
use skinwatch_client::ClientEvent;
use skinwatch_core::types::{AlertEvent, WidgetSnapshot};
use skinwatch_engine::EngineEvent;
use skinwatch_server::ServerEvent;
use tauri::{AppHandle, Emitter, Manager, async_runtime};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::mpsc::UnboundedReceiver;

use crate::service::Service;
use crate::{Shell, autostart, connection, links, test_data_dir, text, tray, widget};

const ITEM: &str = "item";
const ALERT: &str = "alert";
const WIDGET: &str = "widget";
const PRICES: &str = "prices-updated";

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

pub enum Events {
    Engine(UnboundedReceiver<EngineEvent>),
    Server(UnboundedReceiver<ClientEvent>),
}

pub async fn forward(app: AppHandle, events: Events) {
    match events {
        Events::Engine(events) => from_engine(app, events).await,
        Events::Server(events) => from_server(app, events).await,
    }
}

async fn from_engine(app: AppHandle, mut events: UnboundedReceiver<EngineEvent>) {
    while let Some(event) = events.recv().await {
        if let Some(name) = event.name() {
            deliver(&app, name, event.payload());
        }
    }
}

async fn from_server(app: AppHandle, mut events: UnboundedReceiver<ClientEvent>) {
    while let Some(event) = events.recv().await {
        if app.state::<Shell>().leaving.load(Ordering::Relaxed) {
            continue;
        }
        match event {
            ClientEvent::Server { name, payload } => {
                if name == PRICES {
                    async_runtime::spawn(catch_up(app.clone()));
                }
                deliver(&app, &name, payload);
            }
            ClientEvent::Connection(online) => {
                app.state::<Shell>().service.set_online(online);
                let _ = app.emit("connection", online);
                if online {
                    async_runtime::spawn(show_widget(app.clone()));
                    async_runtime::spawn(catch_up(app.clone()));
                }
            }
            ClientEvent::Unpaired => {
                tray::show_net(&app, None);
                let _ = app.emit("unpaired", ());
            }
        }
    }
}

async fn show_widget(app: AppHandle) {
    let service = &app.state::<Shell>().service;
    match service.call("get_widget", Value::Null).await {
        Ok(Value::Null) => {}
        Ok(snapshot) => deliver(&app, WIDGET, snapshot),
        Err(error) => eprintln!("widget: {}", error.code),
    }
}

async fn catch_up(app: AppHandle) {
    let shell = app.state::<Shell>();
    let Service::Remote { client, .. } = &shell.service else {
        return;
    };
    let Ok(_changing) = shell.changing.try_lock() else {
        return;
    };
    if shell.leaving.load(Ordering::Relaxed) {
        return;
    }
    match connection::copy_lists(&shell.data_dir, client).await {
        Ok(true) => {
            let _ = app.emit("lists-copied", ());
        }
        Ok(false) => {}
        Err(error) => eprintln!("the lists are copied later: {}", error.code),
    }
}

fn deliver(app: &AppHandle, name: &str, mut payload: Value) {
    match name {
        ALERT => match AlertEvent::deserialize(&payload) {
            Ok(alert) => notify(app, &alert),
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
        "state-changed" => autostart::fill_in(app, payload.get_mut("settings")),
        PRICES | "inventory-updated" | "entries-updated" | "loadouts-updated" => {}
        _ => return,
    }
    let _ = app.emit(name, &payload);
    if let Service::Local { phone, .. } = &app.state::<Shell>().service {
        let _ = phone.events.send(ServerEvent {
            name: name.into(),
            payload,
        });
    }
}

fn notify(app: &AppHandle, alert: &AlertEvent) {
    let shown = app
        .notification()
        .builder()
        .title("Ziel erreicht")
        .body(text::alert(alert))
        .extra(ITEM, &alert.item.name)
        .show();
    if let Err(error) = shown {
        eprintln!("notification: {error}");
    }
}
