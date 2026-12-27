use std::ptr::NonNull;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_foundation::{NSNotification, NSNotificationCenter, NSValue};
use objc2_ui_kit::{
    NSValueUIGeometryExtensions, UIKeyboardDidChangeFrameNotification,
    UIKeyboardFrameEndUserInfoKey, UIKeyboardWillChangeFrameNotification,
    UIKeyboardWillHideNotification, UIKeyboardWillShowNotification, UIView,
};
use tauri::WebviewWindow;

pub fn keep_page_above(window: &WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| {
        let page = unsafe { Retained::retain(webview.inner().cast::<UIView>()) };
        if let Some(page) = page {
            unsafe { observe(page) };
        }
    })
}

unsafe fn observe(page: Retained<UIView>) {
    let center = NSNotificationCenter::defaultCenter();
    unsafe {
        for name in [
            UIKeyboardWillShowNotification,
            UIKeyboardWillHideNotification,
            UIKeyboardWillChangeFrameNotification,
            UIKeyboardDidChangeFrameNotification,
        ] {
            center.removeObserver_name_object(&page, Some(name), None);
        }
        let moved = RcBlock::new(move |notification: NonNull<NSNotification>| {
            resize(&page, notification.as_ref());
        });
        center.addObserverForName_object_queue_usingBlock(
            Some(UIKeyboardWillChangeFrameNotification),
            None,
            None,
            &moved,
        );
    }
}

fn resize(page: &UIView, notification: &NSNotification) {
    let key: &AnyObject = unsafe { UIKeyboardFrameEndUserInfoKey };
    let end = notification
        .userInfo()
        .and_then(|info| info.objectForKey(key))
        .and_then(|value| value.downcast::<NSValue>().ok());
    let (Some(end), Some(container)) = (end, page.superview()) else {
        return;
    };
    let keyboard = container.convertRect_fromView(unsafe { end.CGRectValue() }, None);
    let mut frame = container.bounds();
    let height = frame.size.height;
    if keyboard.size.height > 0.0 && keyboard.origin.y + keyboard.size.height >= height {
        frame.size.height = keyboard.origin.y.clamp(0.0, height);
    }
    page.setFrame(frame);
}
