use serde::Serialize;

use crate::euro;
use crate::types::{AlertEvent, AlertKind, Notice, NoticeKind, Settings};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Message {
    #[serde(skip)]
    pub kind: AlertKind,
    pub title: String,
    pub body: String,
    pub tag: String,
    pub item: Option<String>,
    pub view: Option<&'static str>,
}

impl From<&AlertEvent> for Message {
    fn from(alert: &AlertEvent) -> Self {
        let price = euro(alert.total_cents);
        Self {
            kind: AlertKind::Goal,
            title: "Ziel erreicht".into(),
            body: format!("{}\n{price} bei {}", alert.item.name, alert.market_name),
            tag: format!("goal:{}", alert.id),
            item: Some(alert.item.name.clone()),
            view: None,
        }
    }
}

impl From<&Notice> for Message {
    fn from(notice: &Notice) -> Self {
        let item = notice.item.as_ref().map(|item| item.name.clone());
        Self {
            kind: match notice.kind {
                NoticeKind::LocksOpen => AlertKind::LocksOpen,
                NoticeKind::Bargain => AlertKind::Bargain,
            },
            title: notice.title.clone(),
            body: notice.text.clone(),
            tag: notice.key.clone(),
            view: item.is_none().then_some("inventory"),
            item,
        }
    }
}

impl Settings {
    pub fn wants(&self, kind: AlertKind) -> bool {
        self.notifications && !self.muted.contains(&kind)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_reached_goal_names_item_amount_and_market() {
        let alert: AlertEvent = serde_json::from_value(json!({
            "id": 7,
            "entryId": 1,
            "side": "buy",
            "item": { "name": "AK-47 | Redline (Field-Tested)", "imageUrl": null, "rarityColor": null },
            "marketName": "Skinport",
            "totalCents": 123_450,
            "targetCents": 125_000,
            "url": "https://skinport.com/",
            "at": 0,
            "seen": false,
        }))
        .unwrap();
        assert_eq!(
            json!(Message::from(&alert)),
            json!({
                "title": "Ziel erreicht",
                "body": "AK-47 | Redline (Field-Tested)\n1.234,50\u{a0}€ bei Skinport",
                "tag": "goal:7",
                "item": "AK-47 | Redline (Field-Tested)",
                "view": null,
            })
        );
    }

    #[test]
    fn a_notice_opens_its_skin_or_the_inventory() {
        let mut notice: Notice = serde_json::from_value(json!({
            "key": "locks:2026-12-28",
            "kind": "locksOpen",
            "title": "2 Skins sind frei",
            "text": "Die Handelssperre ist vorbei.",
            "item": null,
            "at": 0,
            "seen": false,
        }))
        .unwrap();
        let several = Message::from(&notice);
        assert_eq!(several.kind, AlertKind::LocksOpen);
        assert_eq!((several.item, several.view), (None, Some("inventory")));
        assert_eq!(several.title, "2 Skins sind frei");
        assert_eq!(several.body, "Die Handelssperre ist vorbei.");
        assert_eq!(several.tag, "locks:2026-12-28");

        let item = json!({ "name": "★ Karambit", "imageUrl": null, "rarityColor": null });
        notice.item = serde_json::from_value(item).unwrap();
        notice.kind = NoticeKind::Bargain;
        let one = Message::from(&notice);
        assert_eq!(one.kind, AlertKind::Bargain);
        assert_eq!((one.item.as_deref(), one.view), (Some("★ Karambit"), None));
    }

    #[test]
    fn muted_kinds_and_switched_off_notifications_stay_silent() {
        let mut settings = Settings {
            muted: vec![AlertKind::Bargain],
            ..Settings::default()
        };
        assert!(settings.wants(AlertKind::Goal) && settings.wants(AlertKind::LocksOpen));
        assert!(!settings.wants(AlertKind::Bargain));
        settings.notifications = false;
        assert!(!settings.wants(AlertKind::Goal));
    }
}
