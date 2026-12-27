use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use tauri::tray::MouseButtonState;
use tauri::{AppHandle, Manager};
use tauri_plugin_positioner::{Position, WindowExt};

use crate::windows::POPOVER;

const SAME_CLICK: Duration = Duration::from_millis(250);
const POSITION: Position = if cfg!(target_os = "macos") {
    Position::TrayBottomCenter
} else {
    Position::TrayCenter
};

#[derive(Default)]
struct Clicks {
    hidden_at: Option<Instant>,
    open_when_pressed: bool,
}

#[derive(Default)]
pub struct Popover(Mutex<Clicks>);

impl Popover {
    fn with<T>(&self, work: impl FnOnce(&mut Clicks) -> T) -> T {
        work(&mut self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

impl Clicks {
    fn pressed(&mut self, visible: bool) {
        self.open_when_pressed = visible
            || self
                .hidden_at
                .is_some_and(|hidden| hidden.elapsed() < SAME_CLICK);
    }

    fn released_opens(&mut self) -> bool {
        !std::mem::take(&mut self.open_when_pressed)
    }
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(POPOVER) {
        let _ = window.hide();
        app.state::<Popover>()
            .with(|clicks| clicks.hidden_at = Some(Instant::now()));
    }
}

pub fn on_tray_click(app: &AppHandle, button: MouseButtonState) {
    let Some(window) = app.get_webview_window(POPOVER) else {
        return;
    };
    let popover = app.state::<Popover>();
    match button {
        MouseButtonState::Down => {
            let visible = window.is_visible().unwrap_or(false);
            popover.with(|clicks| clicks.pressed(visible));
        }
        MouseButtonState::Up if popover.with(Clicks::released_opens) => {
            let _ = window.move_window_constrained(POSITION);
            let _ = window.show();
            let _ = window.set_focus();
        }
        MouseButtonState::Up => hide(app),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn second_click_closes_even_when_the_lost_focus_already_hid_the_popover() {
        let mut clicks = Clicks::default();
        clicks.pressed(false);
        assert!(clicks.released_opens());
        clicks.pressed(true);
        assert!(!clicks.released_opens());
        clicks.hidden_at = Some(Instant::now());
        clicks.pressed(false);
        assert!(!clicks.released_opens());
        clicks.hidden_at = Instant::now().checked_sub(2 * SAME_CLICK);
        clicks.pressed(false);
        assert!(clicks.released_opens());
    }
}
