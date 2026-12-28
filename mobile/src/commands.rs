use serde_json::{Value, json};
use skinwatch_client::ClientError;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use crate::links::Links;
use crate::session::{self, Shell};

fn arg<'a>(args: &'a Value, name: &str) -> Result<&'a str, ClientError> {
    args.get(name).and_then(Value::as_str).ok_or_else(|| {
        ClientError::new(
            "invalid_input",
            "Die Angaben passen nicht zu diesem Befehl.",
        )
    })
}

fn open_browser(app: &AppHandle, url: &str) -> Result<(), ClientError> {
    if !Url::parse(url).is_ok_and(|url| url.scheme() == "https") {
        return Err(ClientError::new(
            "invalid_url",
            "Diese Adresse ist nicht sicher.",
        ));
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| ClientError::new("browser", "Der Browser ließ sich nicht öffnen."))
}

#[tauri::command]
pub async fn call(
    app: AppHandle,
    shell: State<'_, Shell>,
    links: State<'_, Links>,
    name: String,
    args: Option<Value>,
) -> Result<Value, ClientError> {
    let args = args.unwrap_or_else(|| json!({}));
    match name.as_str() {
        "connection_status" => {
            if shell.client().is_err() {
                links.page_loaded(&app);
            }
            Ok(shell.status())
        }
        "connection_open" => {
            let pair = skinwatch_client::pair(arg(&args, "link")?, arg(&args, "deviceName")?);
            session::open(&app, pair).await?;
            Ok(shell.status())
        }
        "connection_login" => {
            let login = skinwatch_client::login(
                arg(&args, "server")?,
                arg(&args, "email")?,
                arg(&args, "password")?,
                arg(&args, "deviceName")?,
            );
            session::open(&app, login).await?;
            Ok(shell.status())
        }
        "connection_close" => {
            session::close(&app).await?;
            Ok(shell.status())
        }
        "open_url" => {
            let checked = shell.client()?.call("check_url", args).await?;
            open_browser(&app, checked.as_str().unwrap_or_default())?;
            Ok(Value::Null)
        }
        "open_inventory_page" => {
            let page = shell.client()?.call("inventory_page_url", args).await?;
            open_browser(&app, page.as_str().unwrap_or_default())?;
            Ok(Value::Null)
        }
        "steam_login" => {
            let client = shell.client()?;
            tokio::select! {
                account = client.steam_login(|url| open_browser(&app, url)) => account,
                () = shell.cancel_login.notified() => Err(ClientError::new(
                    "login_cancelled",
                    "Die Anmeldung wurde abgebrochen.",
                )),
            }
        }
        "steam_cancel_login" => {
            shell.cancel_login.notify_waiters();
            shell.client()?.call(&name, args).await
        }
        _ => {
            let client = shell.client()?;
            if name == "get_state" {
                links.page_loaded(&app);
            }
            client.call(&name, args).await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_and_wrong_arguments_are_refused() {
        let args = json!({ "link": "a", "deviceName": 1 });
        assert_eq!(arg(&args, "link").unwrap(), "a");
        for (args, name) in [(&args, "deviceName"), (&args, "url"), (&Value::Null, "url")] {
            assert_eq!(arg(args, name).unwrap_err().code, "invalid_input");
        }
    }
}
