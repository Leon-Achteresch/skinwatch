use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use percent_encoding::percent_decode_str;
use tauri::{AppHandle, Emitter, Manager};
use url::Url;

const MAX_LINK_BYTES: usize = 4_000;
const MAX_PAIRING_BYTES: usize = 1_000;
const MAX_NAME_CHARS: usize = 200;
const PAGE_STARTS_LISTENING: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, PartialEq, Eq)]
enum Link {
    Item(String),
    Pairing(String),
}

impl Link {
    fn deliver(self, app: &AppHandle) {
        let _ = match self {
            Self::Item(name) => app.emit("open-item", name),
            Self::Pairing(link) => app.emit("open-pairing", link),
        };
    }
}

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
        ("pair", "" | "/", Some(_)) => {
            let link = url.query_pairs().find(|(name, _)| name == "link")?.1;
            let web =
                Url::parse(&link).is_ok_and(|inner| matches!(inner.scheme(), "https" | "http"));
            (web && link.len() <= MAX_PAIRING_BYTES).then(|| Link::Pairing(link.into_owned()))
        }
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
    Loading(Option<Link>),
    Ready,
}

pub struct Links(Mutex<Page>);

impl Default for Links {
    fn default() -> Self {
        Self(Mutex::new(Page::Loading(None)))
    }
}

impl Links {
    fn deliverable(&self, link: Link) -> Option<Link> {
        match &mut *self.0.lock().unwrap_or_else(PoisonError::into_inner) {
            Page::Ready => Some(link),
            Page::Loading(waiting) => {
                *waiting = Some(link);
                None
            }
        }
    }

    fn take_waiting(&self) -> Option<Link> {
        let mut page = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        match std::mem::replace(&mut *page, Page::Ready) {
            Page::Loading(waiting) => waiting,
            Page::Ready => None,
        }
    }

    pub fn page_loaded(&self, app: &AppHandle) {
        if let Some(link) = self.take_waiting() {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(PAGE_STARTS_LISTENING).await;
                link.deliver(&app);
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
    if let Some(link) = parse(url).and_then(|link| app.state::<Links>().deliverable(link)) {
        link.deliver(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(link: &str) -> Option<Link> {
        parse(&Url::parse(link).unwrap())
    }

    fn item(name: &str) -> Link {
        Link::Item(name.into())
    }

    #[test]
    fn item_and_pairing_links_are_understood() {
        assert_eq!(
            parsed("skinwatch://item/AK-47%20%7C%20Redline%20%28Field-Tested%29"),
            Some(item("AK-47 | Redline (Field-Tested)"))
        );
        assert_eq!(
            parsed("skinwatch://pair?link=https%3A%2F%2Fskins.example%2F%23pair%3DABCD"),
            Some(Link::Pairing("https://skins.example/#pair=ABCD".into()))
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
            "skinwatch://pair",
            "skinwatch://pair?other=1",
            "skinwatch://pair?link=ABCD",
            "skinwatch://pair?link=javascript%3Aalert(1)",
            "skinwatch://pair/x?link=https%3A%2F%2Fskins.example%2F",
        ] {
            assert_eq!(parsed(link), None, "{link}");
        }
        let long = "a".repeat(MAX_PAIRING_BYTES);
        assert_eq!(
            parsed(&format!("skinwatch://pair?link=https%3A%2F%2F{long}")),
            None
        );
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
