use std::fs;
use std::path::{Path, PathBuf};

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::Bool;
use objc2::{MainThreadMarker, MainThreadOnly};
use objc2_foundation::{NSArray, NSError, NSString, NSURL};
use objc2_ui_kit::{UIActivityType, UIActivityViewController, UIViewController};
use tauri::WebviewWindow;

pub fn offer(window: &WebviewWindow, file: &Path) -> tauri::Result<()> {
    let file = file.to_owned();
    window.with_webview(move |webview| {
        let page = webview.view_controller().cast::<UIViewController>();
        let page = unsafe { Retained::retain(page) };
        if let (Some(page), Some(main)) = (page, MainThreadMarker::new()) {
            show(&page, file, main);
        }
    })
}

fn show(page: &UIViewController, file: PathBuf, main: MainThreadMarker) {
    let url = NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy()));
    let files = NSArray::from_retained_slice(&[url]);
    let sheet = unsafe {
        UIActivityViewController::initWithActivityItems_applicationActivities(
            UIActivityViewController::alloc(main),
            files.cast_unchecked(),
            None,
        )
    };
    let closed = RcBlock::new(
        move |chosen: *mut UIActivityType, done: Bool, _: *mut NSArray, _: *mut NSError| {
            if done.as_bool() || chosen.is_null() {
                let _ = fs::remove_file(&file);
            }
        },
    );
    unsafe { sheet.setCompletionWithItemsHandler(RcBlock::as_ptr(&closed)) };
    sheet.setOverrideUserInterfaceStyle(page.overrideUserInterfaceStyle());
    if let Some(popover) = sheet.popoverPresentationController() {
        popover.setSourceView(page.view().as_deref());
    }
    page.presentViewController_animated_completion(&sheet, true, None);
}
