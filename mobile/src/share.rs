use std::path::Path;

use objc2::rc::Retained;
use objc2::{MainThreadMarker, MainThreadOnly};
use objc2_foundation::{NSArray, NSString, NSURL};
use objc2_ui_kit::{UIActivityViewController, UIViewController};
use tauri::WebviewWindow;

pub fn offer(window: &WebviewWindow, file: &Path) -> tauri::Result<()> {
    let file = file.to_string_lossy().into_owned();
    window.with_webview(move |webview| {
        let page = webview.view_controller().cast::<UIViewController>();
        let page = unsafe { Retained::retain(page) };
        if let (Some(page), Some(main)) = (page, MainThreadMarker::new()) {
            show(&page, &file, main);
        }
    })
}

fn show(page: &UIViewController, file: &str, main: MainThreadMarker) {
    let file = NSURL::fileURLWithPath(&NSString::from_str(file));
    let files = NSArray::from_retained_slice(&[file]);
    let sheet = unsafe {
        UIActivityViewController::initWithActivityItems_applicationActivities(
            UIActivityViewController::alloc(main),
            files.cast_unchecked(),
            None,
        )
    };
    if let Some(popover) = sheet.popoverPresentationController() {
        popover.setSourceView(page.view().as_deref());
    }
    page.presentViewController_animated_completion(&sheet, true, None);
}
