use std::io;

#[derive(Debug, thiserror::Error)]
#[error("Das Widget konnte nicht aktualisiert werden.")]
pub struct WidgetError(#[from] io::Error);

#[cfg(target_os = "macos")]
pub use macos::publish;

#[cfg(not(target_os = "macos"))]
pub fn publish(_: &skinwatch_core::types::WidgetSnapshot) -> Result<(), WidgetError> {
    Ok(())
}

#[cfg(target_os = "macos")]
mod macos {
    use std::{
        ffi::{CStr, OsStr, c_char},
        fs, io,
        os::unix::ffi::OsStrExt,
        path::Path,
        sync::{Mutex, PoisonError},
    };

    use skinwatch_core::types::{UnixMs, WidgetSnapshot};

    use super::WidgetError;

    const RELOAD_AT_LEAST_EVERY_MS: UnixMs = 50 * 60 * 1000;

    static SHOWN: Mutex<Option<WidgetSnapshot>> = Mutex::new(None);

    unsafe extern "C" {
        fn skinwatch_widget_snapshot_path() -> *const c_char;
        safe fn skinwatch_reload_widgets();
    }

    pub fn publish(snapshot: &WidgetSnapshot) -> Result<(), WidgetError> {
        if tauri::is_dev() {
            return Ok(());
        }
        let Some(file) = embedded_widget_file() else {
            return Ok(());
        };
        let mut shown = SHOWN.lock().unwrap_or_else(PoisonError::into_inner);
        write(file, snapshot)?;
        if needs_reload(shown.as_ref(), snapshot) {
            skinwatch_reload_widgets();
            *shown = Some(snapshot.clone());
        }
        Ok(())
    }

    fn embedded_widget_file() -> Option<&'static Path> {
        let path = unsafe { skinwatch_widget_snapshot_path() };
        if path.is_null() {
            return None;
        }
        let path = unsafe { CStr::from_ptr(path) };
        Some(Path::new(OsStr::from_bytes(path.to_bytes())))
    }

    fn write(file: &Path, snapshot: &WidgetSnapshot) -> io::Result<()> {
        if let Some(directory) = file.parent() {
            fs::create_dir_all(directory)?;
        }
        let temporary = file.with_extension("tmp");
        fs::write(&temporary, serde_json::to_vec(snapshot)?)?;
        fs::rename(temporary, file)
    }

    fn needs_reload(shown: Option<&WidgetSnapshot>, next: &WidgetSnapshot) -> bool {
        shown.is_none_or(|shown| {
            next.updated_at - shown.updated_at >= RELOAD_AT_LEAST_EVERY_MS
                || WidgetSnapshot {
                    updated_at: shown.updated_at,
                    ..next.clone()
                } != *shown
        })
    }

    #[cfg(test)]
    mod tests {
        use skinwatch_core::types::WidgetRow;

        use super::*;

        fn snapshot(updated_at: UnixMs, total_cents: i64) -> WidgetSnapshot {
            WidgetSnapshot {
                version: 1,
                updated_at,
                net_cents: Some(-total_cents),
                sell: vec![],
                buy: vec![WidgetRow {
                    name: "AK-47 | Redline (Field-Tested)".to_owned(),
                    image_url: Some(
                        "https://community.akamai.steamstatic.com/economy/image/a".to_owned(),
                    ),
                    market_id: "skinport".to_owned(),
                    market: "Skinport".to_owned(),
                    total_cents,
                    target_reached: false,
                }],
            }
        }

        #[test]
        fn reloads_for_new_content_or_old_age_but_not_for_a_new_time_stamp() {
            let shown = snapshot(1_000, 4_200);
            assert!(needs_reload(None, &shown));
            assert!(!needs_reload(Some(&shown), &snapshot(601_000, 4_200)));
            assert!(needs_reload(Some(&shown), &snapshot(601_000, 4_199)));
            assert!(needs_reload(
                Some(&shown),
                &snapshot(1_000 + RELOAD_AT_LEAST_EVERY_MS, 4_200)
            ));
        }

        #[test]
        fn write_replaces_the_file_and_leaves_no_temporary_file() {
            let directory =
                std::env::temp_dir().join(format!("skinwatch-widget-{}", std::process::id()));
            let file = directory.join("widget.json");
            write(&file, &snapshot(1, 100)).unwrap();
            write(&file, &snapshot(2, 200)).unwrap();
            let read: WidgetSnapshot = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
            assert_eq!(read, snapshot(2, 200));
            assert_eq!(fs::read_dir(&directory).unwrap().count(), 1);
            fs::remove_dir_all(directory).unwrap();
        }
    }
}
