use std::sync::atomic::AtomicBool;

use skinwatch_core::types::{LoadoutDraft, LoadoutSlot, NewPurchase, SlotGroup, Team};
use skinwatch_steam::inventory::OwnedItem;

use super::commands::code;
use super::insight::owned;
use super::*;
use crate::{AccountArchive, AccountData, Adopted, read_account};

#[derive(Default)]
pub struct Cabinet {
    pub kept: Mutex<Option<AccountData>>,
    saved: AtomicI64,
    pub lost: AtomicBool,
}

impl Cabinet {
    fn answer(&self) -> Result<(), EngineError> {
        if self.lost.load(Ordering::Relaxed) {
            return Err(EngineError::new("archive", "Weg."));
        }
        Ok(())
    }

    fn names(&self) -> Vec<String> {
        let kept = self.kept.lock().unwrap();
        let entries = kept.iter().flat_map(|kept| &kept.entries);
        entries.map(|entry| entry.name.clone()).collect()
    }
}

#[async_trait]
impl AccountArchive for Cabinet {
    async fn load(&self) -> Result<Option<AccountData>, EngineError> {
        self.answer()?;
        Ok(self.kept.lock().unwrap().clone())
    }

    async fn save(&self, data: &AccountData) -> Result<(), EngineError> {
        self.answer()?;
        self.saved.fetch_add(1, Ordering::Relaxed);
        *self.kept.lock().unwrap() = Some(data.clone());
        Ok(())
    }
}

pub fn kept_in(dir: &Path, markets: &[&Arc<Fake>], cabinet: &Arc<Cabinet>) -> App {
    let config = EngineConfig {
        accounts: Some(cabinet.clone()),
        ..config(dir, markets)
    };
    let app = open_at(config, Arc::default(), START).unwrap();
    app.run();
    app
}

fn draft(name: &str) -> LoadoutDraft {
    let places = [
        (SlotGroup::Knife, 1),
        (SlotGroup::Gloves, 1),
        (SlotGroup::Agent, 1),
        (SlotGroup::Zeus, 1),
        (SlotGroup::MusicKit, 1),
        (SlotGroup::StartPistol, 1),
        (SlotGroup::Pistol, 4),
        (SlotGroup::MidTier, 5),
        (SlotGroup::Rifle, 5),
    ];
    let slots = [Team::T, Team::Ct].into_iter().flat_map(|team| {
        let groups = places.iter();
        groups.flat_map(move |(group, count)| {
            (0..*count).map(move |_| LoadoutSlot {
                team,
                group: *group,
                weapon: None,
                skin: None,
            })
        })
    });
    LoadoutDraft {
        id: None,
        name: name.into(),
        budget_cents: Some(50_000),
        slots: slots.collect(),
    }
}

async fn names(app: &App) -> Vec<String> {
    let entries = app.engine.list_entries().await.unwrap();
    let mut names: Vec<_> = entries.into_iter().map(|entry| entry.item.name).collect();
    names.sort();
    names
}

fn seller() -> Arc<Fake> {
    Arc::new(fake("good", &[(REDLINE, 2_000), (ASIIMOV, 9_000)]))
}

#[tokio::test(start_paused = true)]
async fn guests_save_one_after_the_other_and_the_owner_at_once() {
    let (home, away) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (own, other) = (Arc::new(Cabinet::default()), Arc::new(Cabinet::default()));
    let market = Arc::new(fake("good", &[(REDLINE, 2_000)]));
    let main = kept_in(home.path(), &[&market], &own);
    main.settle().await;
    let busy = main.engine.visits.saves.acquire().await.unwrap();
    let config = EngineConfig::guest(away.path().into(), main.engine.clone(), Some(other.clone()));
    let guest = open_at(config, Arc::default(), main.engine.now()).unwrap();
    guest.run();
    main.add(Side::Buy, REDLINE, None).await;
    guest.add(Side::Sell, REDLINE, None).await;
    main.advance(120).await;
    assert_eq!(own.names(), [REDLINE]);
    assert!(other.names().is_empty());
    drop(busy);
    main.advance(5).await;
    assert_eq!(other.names(), [REDLINE]);
}

#[tokio::test(start_paused = true)]
async fn an_erased_account_stays_empty_whatever_happens_next() {
    let (home, away) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (own, cabinet) = (Arc::new(Cabinet::default()), Arc::new(Cabinet::default()));
    let market = seller();
    let main = kept_in(home.path(), &[&market], &own);
    main.settle().await;
    main.add(Side::Buy, REDLINE, None).await;
    let archive = Some(cabinet.clone() as Arc<dyn AccountArchive>);
    let config = EngineConfig::guest(away.path().into(), main.engine.clone(), archive);
    let guest = open_at(config, Arc::default(), main.engine.now()).unwrap();
    guest.run();
    guest.add(Side::Buy, REDLINE, None).await;
    guest.engine.save_account().await.unwrap();
    assert_eq!(cabinet.names(), [REDLINE]);
    let whole = guest.engine.export_account().await.unwrap();
    assert_eq!(*cabinet.kept.lock().unwrap(), Some(whole));

    cabinet.lost.store(true, Ordering::Relaxed);
    assert!(guest.engine.erase_account().await.is_err());
    assert_eq!(names(&guest).await, [REDLINE]);
    cabinet.lost.store(false, Ordering::Relaxed);
    guest.engine.erase_account().await.unwrap();
    assert!(cabinet.names().is_empty());
    guest.add(Side::Sell, ASIIMOV, None).await;
    guest.engine.save_account().await.unwrap();
    main.advance(200).await;
    assert!(cabinet.names().is_empty());
    guest.stop().await;
    assert!(cabinet.names().is_empty());

    assert_eq!(code(main.engine.erase_account().await), "internal");
    main.advance(200).await;
    assert_eq!(own.names(), [REDLINE]);
}

#[tokio::test(start_paused = true)]
async fn an_empty_cache_gets_the_whole_account_back() {
    let (first, second) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let cabinet = Arc::new(Cabinet::default());
    let market = seller();
    let app = kept_in(first.path(), &[&market], &cabinet);
    app.settle().await;
    app.add(Side::Buy, REDLINE, Some(2_500)).await;
    app.add(Side::Sell, ASIIMOV, None).await;
    app.engine.save_loadout(draft("Rot")).await.unwrap();
    app.engine.set_market_enabled("good", true).await.unwrap();
    let mut settings = app.engine.get_state().await.unwrap().settings;
    settings.refresh_minutes = 30;
    settings.onboarding_done = true;
    app.engine.update_settings(settings.clone()).await.unwrap();
    app.advance(5).await;
    let entries = app.engine.list_entries().await.unwrap();
    let alerts = app.engine.list_alerts().await.unwrap();
    let loadouts = app.engine.list_loadouts().await.unwrap();
    assert_eq!((alerts.len(), loadouts.len()), (1, 1));

    let mut fresh = kept_in(second.path(), &[&market], &cabinet);
    fresh.advance(1).await;
    assert!(fresh.drain().contains(&EngineEvent::EntriesUpdated));
    assert_eq!(fresh.engine.list_entries().await.unwrap(), entries);
    assert_eq!(fresh.engine.list_alerts().await.unwrap(), alerts);
    assert_eq!(fresh.engine.list_loadouts().await.unwrap(), loadouts);
    let state = fresh.engine.get_state().await.unwrap();
    assert_eq!(state.settings, settings);

    let saved = cabinet.saved.load(Ordering::Relaxed);
    fresh.advance(3_600).await;
    assert!(cabinet.saved.load(Ordering::Relaxed) <= saved + 1);
}

#[tokio::test(start_paused = true)]
async fn purchases_daily_values_and_notices_belong_to_the_account() {
    let (first, second) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let cabinet = Arc::new(Cabinet::default());
    let market = seller();
    let app = kept_in(first.path(), &[&market], &cabinet);
    app.settle().await;
    let items = vec![OwnedItem {
        tradable_after: Some(START - 60_000),
        ..owned("1", REDLINE, 1)
    }];
    app.owns(items.clone());
    let purchase = NewPurchase {
        price_cents: 1_500,
        bought_at: Some(START),
    };
    let set = app.engine.set_purchase("1".into(), Some(purchase));
    set.await.unwrap();
    app.advance(60).await;
    let depot = app.engine.get_depot().await.unwrap();
    let notices = app.engine.list_notices().await.unwrap();
    assert_eq!((depot.days.len(), notices.len()), (1, 1));

    let fresh = kept_in(second.path(), &[&market], &cabinet);
    fresh.advance(1).await;
    fresh.owns(items);
    assert_eq!(fresh.engine.get_depot().await.unwrap().days, depot.days);
    assert_eq!(fresh.engine.list_notices().await.unwrap(), notices);
    let state = fresh.engine.get_state().await.unwrap();
    assert_eq!(state.unseen_alerts, 1);
    let inventory = fresh.engine.get_inventory().await.unwrap();
    let known = inventory.items[0].purchase.as_ref().unwrap();
    assert_eq!((known.price_cents, known.bought_at), (1_500, Some(START)));
}

#[tokio::test(start_paused = true)]
async fn every_change_is_kept_at_once() {
    let dir = tempfile::tempdir().unwrap();
    let cabinet = Arc::new(Cabinet::default());
    let app = kept_in(dir.path(), &[&seller()], &cabinet);
    app.settle().await;
    let entry = app.add(Side::Buy, REDLINE, None).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(cabinet.names(), [REDLINE]);
    app.engine.remove_entry(entry.id).await.unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(cabinet.names().is_empty());
}

#[tokio::test(start_paused = true)]
async fn changes_during_an_outage_arrive_later_even_after_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let cabinet = Arc::new(Cabinet::default());
    let market = seller();
    let app = kept_in(dir.path(), &[&market], &cabinet);
    app.settle().await;
    app.add(Side::Buy, REDLINE, None).await;
    app.advance(1).await;
    cabinet.lost.store(true, Ordering::Relaxed);
    app.add(Side::Buy, ASIIMOV, None).await;
    app.advance(120).await;
    assert_eq!(cabinet.names(), [REDLINE]);
    app.stop().await;

    let app = kept_in(dir.path(), &[&market], &cabinet);
    app.advance(1).await;
    cabinet.lost.store(false, Ordering::Relaxed);
    app.advance(61).await;
    assert_eq!(names(&app).await, [REDLINE, ASIIMOV]);
    assert_eq!(cabinet.names().len(), 2);
}

#[tokio::test(start_paused = true)]
async fn a_changed_database_wins_over_an_unchanged_cache() {
    let dir = tempfile::tempdir().unwrap();
    let cabinet = Arc::new(Cabinet::default());
    let market = seller();
    let app = kept_in(dir.path(), &[&market], &cabinet);
    app.settle().await;
    app.add(Side::Buy, REDLINE, None).await;
    app.add(Side::Buy, ASIIMOV, None).await;
    app.advance(1).await;
    app.stop().await;
    if let Some(kept) = &mut *cabinet.kept.lock().unwrap() {
        kept.entries.retain(|entry| entry.name == ASIIMOV);
    }
    let app = kept_in(dir.path(), &[&market], &cabinet);
    app.advance(1).await;
    assert_eq!(names(&app).await, [ASIIMOV]);
}

#[tokio::test(start_paused = true)]
async fn a_cache_that_was_never_kept_adds_what_is_missing() {
    let (first, second) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let cabinet = Arc::new(Cabinet::default());
    let market = seller();
    let app = kept_in(first.path(), &[&market], &cabinet);
    app.settle().await;
    app.add(Side::Buy, REDLINE, Some(1_000)).await;
    app.advance(1).await;

    let alone = running(second.path(), &[&market]);
    alone.settle().await;
    alone.add(Side::Buy, REDLINE, Some(1_500)).await;
    alone.add(Side::Buy, ASIIMOV, None).await;
    alone.stop().await;
    let app = kept_in(second.path(), &[&market], &cabinet);
    app.advance(1).await;
    assert_eq!(names(&app).await, [REDLINE, ASIIMOV]);
    let entries = app.engine.list_entries().await.unwrap();
    let redline = entries.iter().find(|entry| entry.item.name == REDLINE);
    assert_eq!(redline.unwrap().target_cents, Some(1_000));
    assert_eq!(cabinet.names().len(), 2);
}

#[tokio::test(start_paused = true)]
async fn what_was_paid_before_the_account_came_back_stays() {
    let (first, second) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let cabinet = Arc::new(Cabinet::default());
    let market = seller();
    let price = |price_cents| {
        Some(NewPurchase {
            price_cents,
            bought_at: None,
        })
    };
    let app = kept_in(first.path(), &[&market], &cabinet);
    app.settle().await;
    app.owns(vec![owned("1", REDLINE, 1)]);
    app.engine
        .set_purchase("1".into(), price(1_500))
        .await
        .unwrap();
    app.advance(60).await;
    app.stop().await;

    cabinet.lost.store(true, Ordering::Relaxed);
    let app = kept_in(second.path(), &[&market], &cabinet);
    app.settle().await;
    app.owns(vec![owned("1", REDLINE, 1), owned("2", ASIIMOV, 1)]);
    for (asset, cents) in [("1", 9_999), ("2", 8_000)] {
        app.engine
            .set_purchase(asset.into(), price(cents))
            .await
            .unwrap();
    }
    cabinet.lost.store(false, Ordering::Relaxed);
    app.advance(61).await;
    let kept = cabinet.kept.lock().unwrap().clone().unwrap();
    let mut paid: Vec<_> = kept
        .purchases
        .iter()
        .map(|purchase| (purchase.name.as_str(), purchase.price_cents))
        .collect();
    paid.sort();
    assert_eq!(paid, [(REDLINE, 1_500), (ASIIMOV, 8_000)]);
    assert_eq!(kept.depot_days.len(), 1);
}

#[tokio::test(start_paused = true)]
async fn an_emptied_database_gets_the_account_again() {
    let dir = tempfile::tempdir().unwrap();
    let cabinet = Arc::new(Cabinet::default());
    let market = seller();
    let app = kept_in(dir.path(), &[&market], &cabinet);
    app.settle().await;
    app.add(Side::Buy, REDLINE, None).await;
    app.advance(1).await;
    app.stop().await;
    *cabinet.kept.lock().unwrap() = None;
    let app = kept_in(dir.path(), &[&market], &cabinet);
    app.advance(1).await;
    assert_eq!(cabinet.names(), [REDLINE]);
    assert_eq!(names(&app).await, [REDLINE]);
}

#[tokio::test(start_paused = true)]
async fn local_data_is_added_to_the_account_without_doubles() {
    let (home, away) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    assert!(read_account(home.path()).unwrap().is_none());
    let market = seller();
    let local = running(home.path(), &[&market]);
    local.settle().await;
    local.add(Side::Buy, REDLINE, Some(2_500)).await;
    local.add(Side::Sell, ASIIMOV, None).await;
    local.engine.save_loadout(draft("Rot")).await.unwrap();
    local.engine.save_loadout(draft("Blau")).await.unwrap();
    local.advance(700).await;
    let alerts = local.engine.list_alerts().await.unwrap();
    assert_eq!(alerts.len(), 1);
    local.stop().await;
    let data = read_account(home.path()).unwrap().unwrap();
    let data: AccountData = serde_json::from_str(&serde_json::to_string(&data).unwrap()).unwrap();

    let later = config(away.path(), &[&market]);
    let app = open_at(later, Arc::default(), START + 3_600_000).unwrap();
    app.run();
    app.settle().await;
    app.add(Side::Sell, ASIIMOV, Some(12_000)).await;
    app.engine.save_loadout(draft("Blau")).await.unwrap();
    let expected = Adopted {
        entries: 1,
        loadouts: 1,
        ..Adopted::default()
    };
    let adopted = app.engine.import_account(data.clone()).await.unwrap();
    assert_eq!(adopted, expected);
    let again = app.engine.import_account(data).await.unwrap();
    assert_eq!(again, Adopted::default());

    let entries = app.engine.list_entries().await.unwrap();
    let mut targets: Vec<_> = entries
        .iter()
        .map(|entry| (&*entry.item.name, entry.target_cents))
        .collect();
    targets.sort();
    assert_eq!(targets, [(REDLINE, Some(2_500)), (ASIIMOV, Some(12_000))]);
    let kept = app.engine.list_alerts().await.unwrap();
    assert_eq!((kept.len(), kept[0].at), (1, alerts[0].at));
    assert_eq!(app.engine.list_loadouts().await.unwrap().len(), 2);
}

#[tokio::test(start_paused = true)]
async fn unusable_parts_of_local_data_are_counted_and_left_out() {
    let dir = tempfile::tempdir().unwrap();
    let app = running(dir.path(), &[&seller()]);
    app.settle().await;
    app.add(Side::Buy, REDLINE, Some(1_000)).await;
    app.settle().await;
    let mut data = read_account(dir.path()).unwrap().unwrap();
    let mut odd = data.entries[0].clone();
    odd.name = "a\nb".into();
    data.entries.push(odd);
    data.loadouts.push(LoadoutDraft {
        slots: Vec::new(),
        ..draft("Leer")
    });
    data.enabled.insert("unbekannt".into(), false);
    let adopted = app.engine.import_account(data).await.unwrap();
    let expected = Adopted {
        missed: 2,
        ..Adopted::default()
    };
    assert_eq!(adopted, expected);
    assert_eq!(names(&app).await, [REDLINE]);
    let data = read_account(dir.path()).unwrap().unwrap();
    assert!(!data.enabled.contains_key("unbekannt"));
}
