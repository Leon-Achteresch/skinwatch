use chrono::Local;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use skinwatch_client::ClientError;
use tauri::{AppHandle, Manager, Theme, WebviewWindow};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use crate::session::{self, Shell};
use crate::{autostart, export, links, popover, steam_matches, steam_window, updates, windows};

const POPOVER_COMMANDS: [&str; 17] = [
    "get_state",
    "search_items",
    "search_skins",
    "get_skin",
    "compare_item",
    "item_history",
    "list_entries",
    "compute_plan",
    "get_inventory",
    "list_alerts",
    "list_notices",
    "refresh_prices",
    "mark_alerts_seen",
    "open_url",
    "connection_status",
    "show_main_window",
    "hide_popover",
];

fn permitted(window: &str, command: &str) -> bool {
    match window {
        windows::MAIN => true,
        windows::POPOVER => POPOVER_COMMANDS.contains(&command),
        _ => false,
    }
}

pub fn arg<T: DeserializeOwned>(args: &Value, name: &str) -> Result<T, ClientError> {
    args.get(name)
        .and_then(|value| T::deserialize(value).ok())
        .ok_or_else(|| {
            ClientError::new(
                "invalid_input",
                "Die Angaben passen nicht zu diesem Befehl.",
            )
        })
}

#[tauri::command]
pub async fn call(
    window: WebviewWindow,
    name: String,
    args: Option<Value>,
) -> Result<Value, ClientError> {
    if !permitted(window.label(), &name) {
        return Err(ClientError::new(
            "unsupported",
            "Das geht nur im Hauptfenster von Skinwatch.",
        ));
    }
    let app = window.app_handle();
    let result = run(app, &name, args.unwrap_or_default()).await;
    if window.label() == windows::MAIN && ["get_state", "connection_status"].contains(&&*name) {
        links::page_loaded(app);
    }
    result
}

async fn run(app: &AppHandle, name: &str, args: Value) -> Result<Value, ClientError> {
    let shell = app.state::<Shell>();
    match name {
        "connection_status" => Ok(shell.status()),
        "connection_login" | "connection_register" | "connection_recover" => {
            let server: String = arg(&args, "server")?;
            let email: String = arg(&args, "email")?;
            let password: String = arg(&args, "password")?;
            let device_name: String = arg(&args, "deviceName")?;
            let entering = async {
                match name {
                    "connection_register" => {
                        skinwatch_client::register(&server, &email, &password, &device_name).await
                    }
                    "connection_recover" => {
                        let code: String = arg(&args, "code")?;
                        skinwatch_client::recover(&server, &email, &password, &code, &device_name)
                            .await
                    }
                    _ => skinwatch_client::login(&server, &email, &password, &device_name).await,
                }
            };
            session::open(app, entering).await
        }
        "connection_copied" => Ok(json!(shell.take_copied().await?)),
        "connection_close" => session::close(app).await,
        "delete_account" => {
            shell.call(name, args).await?;
            session::close(app).await
        }
        "export_account" => {
            let data = shell.call(name, args).await?;
            let downloads = app.path().download_dir().ok();
            let day = Local::now().date_naive();
            let saved = downloads.and_then(|dir| export::save(&dir, day, &data).ok());
            let saved = saved.ok_or_else(|| {
                ClientError::new(
                    "storage",
                    "Die Datei ließ sich nicht im Ordner Downloads speichern.",
                )
            })?;
            if let Err(error) = app.opener().reveal_item_in_dir(saved) {
                eprintln!("the export is not shown: {error}");
            }
            Ok(Value::Null)
        }
        "service_status" => Ok(shell.collector.status()),
        "update_status" => Ok(app.state::<updates::Updates>().status()),
        "update_check" => Ok(updates::check(app, true).await),
        "update_restart" => updates::restart(app),
        "service_set_active" => shell.collector.set_active(arg(&args, "active")?),
        "get_state" => {
            let mut state = shell.call(name, args).await?;
            autostart::fill_in(app, state.get_mut("settings"));
            windows::show_unseen(app, &state);
            if state["account"].is_null() {
                steam_window::forget_soon(app);
            }
            Ok(state)
        }
        "update_settings" => autostart::update_settings(app, &shell, args).await,
        "steam_login" => {
            let client = shell.client()?;
            let account = client.steam_login(|url| open_browser(app, url)).await?;
            windows::show_main(app);
            Ok(account)
        }
        "steam_logout" => {
            let result = shell.call(name, args).await?;
            if !steam_window::forget(app).await {
                return Err(ClientError::new(
                    "storage",
                    "Die Steam-Anmeldung auf diesem Gerät ließ sich nicht löschen. Starte Skinwatch neu.",
                ));
            }
            Ok(result)
        }
        "load_own_inventory" => steam_window::load(app, true).await,
        "load_steam_matches" => steam_matches::load(app, arg(&args, "ask")?).await,
        "refresh_inventory" => {
            if steam_window::knows_login(app) {
                match steam_window::load(app, false).await {
                    Ok(inventory) => return Ok(inventory),
                    Err(error) => eprintln!("the public inventory has to do: {}", error.code),
                }
            }
            shell.call(name, args).await
        }
        "set_theme" => {
            let theme: String = arg(&args, "theme")?;
            app.set_theme(match &*theme {
                "dark" => Some(Theme::Dark),
                "light" => Some(Theme::Light),
                _ => None,
            });
            Ok(Value::Null)
        }
        "open_url" => open_page(app, &shell.call("check_url", args).await?),
        "open_inventory_page" => {
            open_page(app, &shell.call("inventory_page_url", Value::Null).await?)
        }
        "open_page" => {
            let client = shell.client();
            let server = match &client {
                Ok(client) => client.server().as_str(),
                Err(_) => args["server"].as_str().unwrap_or_default(),
            };
            let page: String = arg(&args, "page")?;
            open_page(app, &json!(skinwatch_client::page(server, &page)?))
        }
        "show_main_window" => {
            windows::show_main(app);
            Ok(Value::Null)
        }
        "hide_popover" => {
            popover::hide(app);
            Ok(Value::Null)
        }
        _ => shell.call(name, args).await,
    }
}

fn open_page(app: &AppHandle, url: &Value) -> Result<Value, ClientError> {
    open_browser(app, url.as_str().unwrap_or_default()).map(|()| Value::Null)
}

fn may_leave_the_app(url: &str) -> bool {
    Url::parse(url).is_ok_and(|url| url.scheme() == "https")
}

fn open_browser(app: &AppHandle, url: &str) -> Result<(), ClientError> {
    let failed = || ClientError::new("browser", "Der Browser ließ sich nicht öffnen.");
    if !may_leave_the_app(url) {
        return Err(failed());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| failed())
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use skinwatch_engine::COMMANDS;

    use super::*;

    #[test]
    fn popover_reads_but_changes_nothing() {
        let writing = [
            "add_entry",
            "update_entry",
            "remove_entry",
            "list_loadouts",
            "list_matches",
            "save_match",
            "get_match",
            "get_replay",
            "remove_match",
            "set_match_player",
            "get_training",
            "save_match_review",
            "study_map",
            "pro_values",
            "match_knowledge",
            "loadout_options",
            "save_loadout",
            "build_loadout",
            "remove_loadout",
            "refresh_inventory",
            "import_inventory",
            "load_own_inventory",
            "load_steam_matches",
            "match_loading",
            "start_match_loading",
            "stop_match_loading",
            "open_item",
            "steam_login",
            "steam_cancel_login",
            "steam_set_profile",
            "steam_logout",
            "set_market_enabled",
            "set_market_registered",
            "set_market_key",
            "set_market_fees",
            "update_settings",
            "open_inventory_page",
            "get_account",
            "remove_device",
            "sign_out_others",
            "change_password",
            "change_email",
            "create_recovery_code",
            "delete_account",
            "create_ai_key",
            "export_account",
            "get_legal",
            "save_legal",
            "open_page",
            "set_theme",
            "push_key",
            "push_subscribe",
            "push_unsubscribe",
            "push_test",
            "get_profile",
            "save_profile",
            "earn_badges",
            "service_status",
            "service_set_active",
            "update_status",
            "update_check",
            "update_restart",
            "connection_login",
            "connection_register",
            "connection_recover",
            "connection_copied",
            "connection_close",
            "steam_begin_login",
            "steam_await_login",
            "check_url",
            "inventory_page_url",
            "get_widget",
            "price_demand",
            "import_account",
            "skin_insights",
            "list_bargains",
            "swap_options",
            "check_contract",
            "build_plan",
            "list_trade_ups",
            "save_trade_up",
            "remove_trade_up",
            "find_trade_ups",
            "list_looks",
            "save_look",
            "answer_look",
            "remove_look",
            "save_look_picture",
            "look_picture",
            "match_skins",
            "one_site_deals",
            "case_values",
            "list_cases",
            "specimen",
            "float_offers",
            "float_sales",
            "get_depot",
            "set_purchase",
            "settle_purchase",
            "worn_skins",
        ];
        for command in writing {
            assert!(!permitted(windows::POPOVER, command), "{command}");
            assert!(permitted(windows::MAIN, command), "{command}");
        }
        for command in COMMANDS {
            assert_ne!(
                writing.contains(command),
                permitted(windows::POPOVER, command),
                "{command}"
            );
        }
    }

    #[test]
    fn unknown_windows_may_do_nothing() {
        for command in COMMANDS.iter().chain(&POPOVER_COMMANDS) {
            assert!(!permitted("other", command), "{command}");
        }
    }

    #[test]
    fn only_secure_pages_leave_the_app() {
        for (url, allowed) in [
            ("https://steamcommunity.com/id/x", true),
            ("steam://run/730", false),
            ("http://steamcommunity.com/", false),
            ("file:///etc/passwd", false),
            ("", false),
        ] {
            assert_eq!(may_leave_the_app(url), allowed, "{url}");
        }
    }

    #[test]
    fn missing_and_wrong_arguments_are_refused() {
        let args = json!({ "enabled": "yes", "id": "a" });
        assert_eq!(arg::<String>(&args, "id").unwrap(), "a");
        assert_eq!(
            arg::<bool>(&args, "enabled").unwrap_err().code,
            "invalid_input"
        );
        assert!(arg::<String>(&args, "url").is_err());
        assert!(arg::<String>(&Value::Null, "url").is_err());
    }
}
