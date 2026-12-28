use std::fs;
use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde_json::{Value, json};
use skinwatch_client::ClientError;
use tauri::{AppHandle, Emitter, Manager, async_runtime};
use tauri_plugin_updater::UpdaterExt;
use tokio::time::sleep;

use crate::session::Shell;

const ENABLED: bool = option_env!("SKINWATCH_UPDATES").is_some();
const SHOW_AGAIN: &str = "show-again";
const FIRST_CHECK: Duration = Duration::from_secs(20);
const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);

#[derive(Default)]
struct State {
    checking: bool,
    failed: bool,
    ready: Option<String>,
    refused: Option<String>,
}

#[derive(Default)]
pub struct Updates(Mutex<State>);

impl Updates {
    fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn begin(&self) -> bool {
        let mut state = self.state();
        let may_begin = !state.checking && state.ready.is_none();
        state.checking |= may_begin;
        may_begin
    }

    fn end(&self, result: Result<Option<String>, ()>) {
        let mut state = self.state();
        state.checking = false;
        state.failed = result.is_err();
        state.ready = result.unwrap_or_default();
    }

    fn may_install(&self, version: &str, asked: bool) -> bool {
        asked || self.state().refused.as_deref() != Some(version)
    }

    pub fn status(&self) -> Value {
        if !ENABLED {
            return Value::Null;
        }
        self.describe()
    }

    fn describe(&self) -> Value {
        let state = self.state();
        json!({ "checking": state.checking, "failed": state.failed, "ready": state.ready })
    }
}

pub fn watch(app: &AppHandle) {
    if !ENABLED {
        return;
    }
    let app = app.clone();
    async_runtime::spawn(async move {
        sleep(FIRST_CHECK).await;
        loop {
            check(&app, false).await;
            sleep(CHECK_EVERY).await;
        }
    });
}

pub async fn check(app: &AppHandle, asked: bool) -> Value {
    let updates = app.state::<Updates>();
    if ENABLED && updates.begin() {
        let _ = app.emit("update-changed", ());
        let result = fetch(app, &updates, asked).await;
        let result = result.map_err(|error| eprintln!("update: {error}"));
        updates.end(result);
        let _ = app.emit("update-changed", ());
    }
    updates.status()
}

async fn fetch(
    app: &AppHandle,
    updates: &Updates,
    asked: bool,
) -> tauri_plugin_updater::Result<Option<String>> {
    let Some(update) = app.updater()?.check().await? else {
        return Ok(None);
    };
    if !updates.may_install(&update.version, asked) {
        return Ok(None);
    }
    let bytes = update.download(|_, _| {}, || {}).await?;
    if let Err(error) = update.install(bytes) {
        updates.state().refused = Some(update.version);
        return Err(error);
    }
    Ok(Some(update.version))
}

pub fn shows_again(data_dir: &Path) -> bool {
    fs::remove_file(data_dir.join(SHOW_AGAIN)).is_ok()
}

pub fn restart(app: &AppHandle) -> Result<Value, ClientError> {
    if app.state::<Updates>().state().ready.is_none() {
        return Err(ClientError::new(
            "no_update",
            "Es liegt kein Update bereit.",
        ));
    }
    let _ = fs::write(app.state::<Shell>().data_dir.join(SHOW_AGAIN), "");
    app.request_restart();
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_ready_update_stays_ready_and_a_failure_can_be_repeated() {
        let updates = Updates::default();
        assert!(updates.begin());
        assert!(!updates.begin());
        updates.end(Err(()));
        assert_eq!(updates.describe()["failed"], true);
        assert!(updates.begin());
        updates.end(Ok(None));
        assert_eq!(updates.describe()["failed"], false);
        assert!(updates.begin());
        updates.end(Ok(Some("1.2.3".into())));
        assert_eq!(updates.describe()["ready"], "1.2.3");
        assert!(!updates.begin());
        assert_eq!(updates.describe()["checking"], false);
    }

    #[test]
    fn a_refused_version_is_only_installed_again_when_asked() {
        let updates = Updates::default();
        assert!(updates.may_install("1.2.3", false));
        updates.state().refused = Some("1.2.3".into());
        assert!(!updates.may_install("1.2.3", false));
        assert!(updates.may_install("1.2.3", true));
        assert!(updates.may_install("1.2.4", false));
    }

    #[test]
    fn the_window_comes_back_once_after_an_update() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!shows_again(dir.path()));
        fs::write(dir.path().join(SHOW_AGAIN), "").unwrap();
        assert!(shows_again(dir.path()));
        assert!(!shows_again(dir.path()));
    }
}
