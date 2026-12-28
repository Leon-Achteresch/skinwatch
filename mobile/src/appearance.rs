use objc2::rc::Retained;
use objc2_ui_kit::{UIUserInterfaceStyle, UIViewController};
use tauri::WebviewWindow;

pub fn show(window: &WebviewWindow, theme: &str) -> tauri::Result<()> {
    let style = match theme {
        "light" => UIUserInterfaceStyle::Light,
        "system" => UIUserInterfaceStyle::Unspecified,
        _ => UIUserInterfaceStyle::Dark,
    };
    window.with_webview(move |webview| {
        let page = webview.view_controller().cast::<UIViewController>();
        let page = unsafe { Retained::retain(page) };
        if let Some(page) = page {
            page.setOverrideUserInterfaceStyle(style);
        }
    })
}
