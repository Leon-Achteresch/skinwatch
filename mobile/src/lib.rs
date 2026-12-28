#![cfg(target_vendor = "apple")]

#[cfg(target_os = "ios")]
mod appearance;
mod commands;
#[cfg(target_os = "ios")]
mod keyboard;
mod keychain;
mod links;
mod session;
#[cfg(target_os = "ios")]
mod share;

use tauri::webview::{PageLoadEvent, WebviewWindowBuilder};
use tauri::{App, Manager};
use tauri_plugin_deep_link::DeepLinkExt;

use links::Links;
use session::Shell;

const PHONE_PAGE: &str = "document.addEventListener('DOMContentLoaded', () => {
  const viewport = document.querySelector('meta[name=viewport]')
  if (viewport) viewport.content += ', maximum-scale=1, user-scalable=no'
})
window.addEventListener('resize', () => {
  if (document.activeElement?.matches('input, textarea')) {
    document.activeElement.scrollIntoView({ block: 'nearest' })
  }
})";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .manage(Links::default())
        .manage(Shell::default())
        .invoke_handler(tauri::generate_handler![commands::call])
        .on_page_load(|webview, page| {
            if page.event() == PageLoadEvent::Started {
                webview.state::<Links>().page_left();
            }
        })
        .on_web_content_process_terminate(|webview| {
            let _ = webview.reload();
        })
        .setup(|app| Ok(start(app)?))
        .build(tauri::generate_context!())
        .expect("Skinwatch could not start")
        .run(|_app, _event| {
            #[cfg(mobile)]
            if let tauri::RunEvent::WindowEvent {
                event: tauri::WindowEvent::Resumed,
                ..
            } = _event
            {
                _app.state::<Shell>().resume();
            }
        });
}

fn start(app: &App) -> tauri::Result<()> {
    session::restore(app.handle());
    for config in &app.config().app.windows {
        let handle = app.handle().clone();
        let _window = WebviewWindowBuilder::from_config(app, config)?
            .initialization_script(PHONE_PAGE)
            .on_navigation(move |url| {
                url.scheme() == "tauri" || cfg!(dev) || handle.state::<Shell>().may_show(url)
            })
            .build()?;
        #[cfg(target_os = "ios")]
        {
            appearance::show(&_window, "dark")?;
            keyboard::keep_page_above(&_window)?;
        }
    }
    let handle = app.handle().clone();
    app.deep_link().on_open_url(move |event| {
        for url in event.urls() {
            links::open(&handle, &url);
        }
    });
    Ok(())
}
