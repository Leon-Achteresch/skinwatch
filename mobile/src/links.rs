use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use percent_encoding::percent_decode_str;
use tauri::{AppHandle, Emitter, Manager};
use url::Url;

const MAX_LINK_BYTES: usize = 4_000;
const OPEN_ITEM: &str = "open-item";
const MAX_NAME_CHARS: usize = 200;
const PAGE_STARTS_LISTENING: Duration = Duration::from_millis(500);

fn parse(url: &Url) -> Option<String> {
    let plain = url.scheme() == "skinwatch"
        && url.as_str().len() <= MAX_LINK_BYTES
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.fragment().is_none();
    if !plain || url.host_str() != Some("item") || url.query().is_some() {
        return None;
    }
    let encoded = url.path().strip_prefix('/')?;
    let name = percent_decode_str(encoded).decode_utf8().ok()?;
    let valid = !encoded.contains('/')
        && !name.trim().is_empty()
        && name.chars().count() <= MAX_NAME_CHARS
        && !name.chars().any(char::is_control);
    valid.then(|| name.into_owned())
}

enum Page {
    Loading(Option<String>),
    Ready,
}

pub struct Links(Mutex<Page>);

impl Default for Links {
    fn default() -> Self {
        Self(Mutex::new(Page::Loading(None)))
    }
}

impl Links {
    fn deliverable(&self, name: String) -> Option<String> {
        match &mut *self.0.lock().unwrap_or_else(PoisonError::into_inner) {
            Page::Ready => Some(name),
            Page::Loading(waiting) => {
                *waiting = Some(name);
                None
            }
        }
    }

    fn take_waiting(&self) -> Option<String> {
        let mut page = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        match std::mem::replace(&mut *page, Page::Ready) {
            Page::Loading(waiting) => waiting,
            Page::Ready => None,
        }
    }

    pub fn page_loaded(&self, app: &AppHandle) {
        if let Some(name) = self.take_waiting() {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(PAGE_STARTS_LISTENING).await;
                let _ = app.emit(OPEN_ITEM, name);
            });
        }
    }

    pub fn page_left(&self) {
        let mut page = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if matches!(*page, Page::Ready) {
            *page = Page::Loading(None);
        }
    }
}

pub fn open(app: &AppHandle, url: &Url) {
    if let Some(name) = parse(url).and_then(|name| app.state::<Links>().deliverable(name)) {
        let _ = app.emit(OPEN_ITEM, name);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(link: &str) -> Option<String> {
        parse(&Url::parse(link).unwrap())
    }

    fn item(name: &str) -> String {
        name.into()
    }

    #[test]
    fn links_to_a_skin_are_understood() {
        assert_eq!(
            parsed("skinwatch://item/AK-47%20%7C%20Redline%20%28Field-Tested%29"),
            Some(item("AK-47 | Redline (Field-Tested)"))
        );
    }

    #[test]
    fn everything_else_is_refused() {
        for link in [
            "https://item/AK-47",
            "skinwatch://open",
            "skinwatch://plan",
            "skinwatch://item/",
            "skinwatch://item/%20",
            "skinwatch://item/a/b",
            "skinwatch://item/%FF",
            "skinwatch://item/a%0Ab",
            "skinwatch://item/a?b=c",
            "skinwatch://user@item/a",
            "skinwatch://item:80/a",
            "skinwatch://pair?link=https%3A%2F%2Fskins.example%2F",
        ] {
            assert_eq!(parsed(link), None, "{link}");
        }
        let long = "a".repeat(MAX_NAME_CHARS + 1);
        assert_eq!(parsed(&format!("skinwatch://item/{long}")), None);
    }

    #[test]
    fn a_link_waits_for_every_new_page_and_is_delivered_once() {
        let links = Links::default();
        assert_eq!(links.deliverable(item("old")), None);
        assert_eq!(links.deliverable(item("new")), None);
        links.page_left();
        assert_eq!(links.take_waiting(), Some(item("new")));
        assert_eq!(links.take_waiting(), None);
        assert_eq!(links.deliverable(item("later")), Some(item("later")));
        links.page_left();
        assert_eq!(links.deliverable(item("reloaded")), None);
        assert_eq!(links.take_waiting(), Some(item("reloaded")));
    }
}
