use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use percent_encoding::percent_decode_str;
use tauri::{AppHandle, Emitter, Manager};
use url::Url;

use crate::windows;

const MAX_LINK_BYTES: usize = 1_000;
const MAX_NAME_CHARS: usize = 200;
const PAGE_STARTS_LISTENING: Duration = Duration::from_millis(500);

#[derive(Debug, PartialEq, Eq)]
enum Link {
    App,
    Item(String),
}

type Message = (&'static str, String);

fn parse(url: &Url) -> Option<Link> {
    let plain = url.scheme() == "skinwatch"
        && url.as_str().len() <= MAX_LINK_BYTES
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.fragment().is_none();
    if !plain {
        return None;
    }
    match (url.host_str()?, url.path(), url.query()) {
        ("plan" | "open", "" | "/", None) => Some(Link::App),
        ("item", path, None) => {
            let encoded = path.strip_prefix('/')?;
            let name = percent_decode_str(encoded).decode_utf8().ok()?;
            let valid = !encoded.contains('/')
                && !name.trim().is_empty()
                && name.chars().count() <= MAX_NAME_CHARS
                && !name.chars().any(char::is_control);
            valid.then(|| Link::Item(name.into_owned()))
        }
        _ => None,
    }
}

enum Page {
    Loading(Option<Message>),
    Ready,
}

pub struct Links(Mutex<Page>);

impl Default for Links {
    fn default() -> Self {
        Self(Mutex::new(Page::Loading(None)))
    }
}

impl Links {
    fn deliverable(&self, message: Message) -> Option<Message> {
        match &mut *self.0.lock().unwrap_or_else(PoisonError::into_inner) {
            Page::Ready => Some(message),
            Page::Loading(waiting) => {
                *waiting = Some(message);
                None
            }
        }
    }

    fn page_loaded(&self) -> Option<Message> {
        let mut page = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        match std::mem::replace(&mut *page, Page::Ready) {
            Page::Loading(waiting) => waiting,
            Page::Ready => None,
        }
    }
}

pub fn open(app: &AppHandle, url: &Url) {
    match parse(url) {
        Some(Link::App) => windows::show_main(app),
        Some(Link::Item(name)) => open_item(app, name),
        None => {}
    }
}

pub fn open_item(app: &AppHandle, name: String) {
    show(app, ("open-item", name));
}

pub fn open_view(app: &AppHandle, path: String) {
    show(app, ("open-view", path));
}

fn show(app: &AppHandle, message: Message) {
    if let Some((event, text)) = app.state::<Links>().deliverable(message) {
        let _ = app.emit_to(windows::MAIN, event, text);
    }
    windows::show_main(app);
}

pub fn page_loaded(app: &AppHandle) {
    if let Some((event, text)) = app.state::<Links>().page_loaded() {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(PAGE_STARTS_LISTENING).await;
            let _ = app.emit_to(windows::MAIN, event, text);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(link: &str) -> Option<Link> {
        parse(&Url::parse(link).unwrap())
    }

    fn item(name: &str) -> Option<Link> {
        Some(Link::Item(name.into()))
    }

    #[test]
    fn links_of_the_widget_are_understood() {
        assert_eq!(parsed("skinwatch://plan"), Some(Link::App));
        assert_eq!(
            parsed("skinwatch://item/AK-47%20%7C%20Redline%20%28Field-Tested%29"),
            item("AK-47 | Redline (Field-Tested)")
        );
        assert_eq!(
            parsed("skinwatch://item/M4A4%20%7C%20%E9%BE%8D%E7%8E%8B%20%28Well%2FWorn%29"),
            item("M4A4 | 龍王 (Well/Worn)")
        );
    }

    #[test]
    fn links_of_the_server_are_understood() {
        assert_eq!(parsed("skinwatch://open"), Some(Link::App));
    }

    #[test]
    fn everything_else_is_refused() {
        for link in [
            "https://item/AK-47",
            "skinwatch://item",
            "skinwatch://item/",
            "skinwatch://item/%20",
            "skinwatch://item/a/b",
            "skinwatch://item/%FF",
            "skinwatch://item/a%0Ab",
            "skinwatch://item/a?b=c",
            "skinwatch://item/a#b",
            "skinwatch://user@item/a",
            "skinwatch://item:80/a",
            "skinwatch://plan/a",
            "skinwatch://settings",
            "skinwatch://open?a=b",
            "skinwatch://pair?link=https%3A%2F%2Fa.example",
            "skinwatch:plan",
        ] {
            assert_eq!(parsed(link), None, "{link}");
        }
    }

    #[test]
    fn long_links_and_names_are_refused() {
        let longest = "a".repeat(MAX_NAME_CHARS);
        assert_eq!(
            parsed(&format!("skinwatch://item/{longest}")),
            item(&longest)
        );
        assert_eq!(parsed(&format!("skinwatch://item/{longest}a")), None);
        let encoded = "%61".repeat(MAX_LINK_BYTES / 3);
        assert_eq!(parsed(&format!("skinwatch://item/{encoded}")), None);
    }

    #[test]
    fn a_link_waits_for_the_page_and_is_delivered_once() {
        let links = Links::default();
        let message = |text: &str| ("open-item", text.to_owned());
        assert_eq!(links.deliverable(message("old")), None);
        assert_eq!(links.deliverable(message("new")), None);
        assert_eq!(links.page_loaded(), Some(message("new")));
        assert_eq!(links.page_loaded(), None);
        assert_eq!(links.deliverable(message("later")), Some(message("later")));
    }
}
