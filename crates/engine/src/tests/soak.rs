use std::collections::BTreeMap;

use skinwatch_core::types::{PriceWarning, Settings};

use super::*;
use crate::db;
use crate::schedule::{HOUR, MINUTE};

const BUYS: usize = 6;
const SALES: usize = 3;
const WATCHED: usize = 30;
const OF_GUEST: usize = 10;
const TARGET: i64 = 2_000;
const REQUESTS: usize = 40;
const CHANGE_PAUSE: i64 = 36 * HOUR;

struct Rules {
    id: &'static str,
    max_items: Option<usize>,
    interval: i64,
    limit: i64,
    user_only: bool,
    file_delay: i64,
}

const fn rules(id: &'static str, interval: i64, limit: i64) -> Rules {
    Rules {
        id,
        max_items: None,
        interval,
        limit,
        user_only: false,
        file_delay: 0,
    }
}

const MARKETS: [Rules; 6] = [
    rules("quick", 5 * MINUTE, 75 * MINUTE),
    rules("calm", 15 * MINUTE, 75 * MINUTE),
    Rules {
        file_delay: 20 * MINUTE,
        ..rules("file", 5 * MINUTE, 75 * MINUTE)
    },
    Rules {
        max_items: Some(12),
        ..rules("single", 30 * MINUTE, 150 * MINUTE)
    },
    Rules {
        max_items: Some(25),
        ..rules("slow", 6 * HOUR, 13 * HOUR)
    },
    Rules {
        max_items: Some(5),
        user_only: true,
        ..rules("steam", 10 * MINUTE, 2 * HOUR + 10 * MINUTE)
    },
];

struct Random(u64);

impl Random {
    fn below(&mut self, limit: i64) -> i64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        i64::try_from(self.0 >> 2).unwrap() % limit
    }

    fn percent(&mut self, chance: i64) -> bool {
        self.below(100) < chance
    }
}

#[derive(Default)]
struct Record {
    asked_at: Option<i64>,
    names: Vec<(i64, usize)>,
    blocked_until: i64,
    outage_until: i64,
    given: HashMap<String, (i64, i64)>,
    calls: usize,
}

struct World {
    started: Instant,
    clock_error: i64,
    random: Random,
    known: usize,
    low: Vec<Vec<bool>>,
    records: Vec<Record>,
    violations: Vec<String>,
}

impl World {
    fn real(&self) -> i64 {
        i64::try_from(self.started.elapsed().as_millis()).unwrap()
    }

    fn clock(&self) -> UnixMs {
        START + self.real() + self.clock_error
    }

    fn price(&mut self, market: usize, item: usize) -> i64 {
        if self.low[market][item] {
            1_700 + self.random.below(270)
        } else {
            2_050 + self.random.below(450)
        }
    }

    fn is_low(&self, item: usize) -> bool {
        self.low.iter().any(|market| market[item])
    }

    fn error(&mut self, market: usize) -> MarketError {
        let now = self.real();
        match self.random.below(4) {
            0 => offline(),
            1 => MarketError::Http(HttpError::Timeout),
            2 => broken(),
            _ => {
                let seconds = 60 * (1 + self.random.below(120));
                self.records[market].blocked_until = now + seconds * 1_000;
                MarketError::Http(HttpError::RateLimited {
                    retry_after: Some(Duration::from_secs(seconds.unsigned_abs())),
                })
            }
        }
    }

    fn check_request(&mut self, market: usize, names: usize) {
        let now = self.real();
        let rules = &MARKETS[market];
        let record = &mut self.records[market];
        record.calls += 1;
        let pause = now - record.asked_at.replace(now).unwrap_or(-DAY);
        let least = if rules.max_items.is_some() {
            3_000
        } else {
            rules.interval
        };
        record.names.retain(|(at, _)| now - at < rules.interval);
        let used: usize = record.names.iter().map(|(_, count)| count).sum();
        let problem = if now < record.blocked_until {
            Some("fragt trotz Sperre")
        } else if pause < least {
            Some("fragt zu bald")
        } else if rules.max_items.is_some_and(|limit| used + names > limit) {
            Some("fragt zu viele Skins")
        } else {
            None
        };
        if let Some(problem) = problem {
            self.violations
                .push(format!("{} {problem} nach {pause} ms", rules.id));
        }
    }

    fn forget_limits(&mut self) {
        for record in &mut self.records {
            record.asked_at = None;
            record.names.clear();
            record.blocked_until = 0;
        }
    }
}

struct Simulated {
    index: usize,
    world: Arc<Mutex<World>>,
}

fn item(index: usize) -> String {
    format!("Kiste {index}")
}

#[async_trait]
impl Market for Simulated {
    fn info(&self) -> MarketInfo {
        fake(MARKETS[self.index].id, &[]).info
    }

    fn fees(&self) -> FeeProfile {
        unknown_fees()
    }

    fn item_url(&self, _name: &str) -> String {
        self.info().homepage
    }

    fn coverage(&self) -> Coverage {
        MARKETS[self.index]
            .max_items
            .map_or(Coverage::Everything, |max_items| Coverage::WantedOnly {
                max_items,
            })
    }

    fn min_interval(&self) -> Duration {
        Duration::from_millis(MARKETS[self.index].interval.unsigned_abs())
    }

    fn trigger(&self) -> Trigger {
        if MARKETS[self.index].user_only {
            Trigger::UserOnly
        } else {
            Trigger::Automatic
        }
    }

    async fn fetch(&self, context: &FetchContext<'_>) -> Answer {
        let delay = {
            let mut world = self.world.lock().unwrap();
            world.check_request(self.index, context.wanted.len());
            world.random.below(4_000).unsigned_abs()
        };
        tokio::time::sleep(Duration::from_millis(delay)).await;
        let world = &mut *self.world.lock().unwrap();
        let now = world.real();
        let is_down = now < world.records[self.index].outage_until;
        if is_down || world.random.percent(4) && now > MINUTE {
            return Err(world.error(self.index));
        }
        let mut fetched = Fetched::default();
        let mut names: Vec<_> = context.wanted.to_vec();
        if names.is_empty() {
            names = (0..world.known).map(item).collect();
        } else if names.len() > 1 && world.random.percent(10) {
            let answered = 1 + world.random.below(names.len() as i64 - 1).unsigned_abs() as usize;
            fetched.not_asked = names.split_off(answered);
            fetched.failure = Some(world.error(self.index));
        } else {
            let mut requests = 0;
            let fits = names.iter().take_while(|name| {
                requests += if name.len() == "Kiste 0".len() { 5 } else { 1 };
                requests <= REQUESTS
            });
            fetched.not_asked = names.split_off(fits.count());
        }
        world.records[self.index].names.push((now, names.len()));
        if !context.wanted.is_empty() && names.len() > 1 && world.random.percent(10) {
            fetched.failed.extend(names.pop());
        }
        let age = MARKETS[self.index].file_delay;
        let age = if age > 0 { world.random.below(age) } else { 0 };
        fetched.priced_at = (age > 0).then(|| world.clock() - age);
        for name in names {
            let index: usize = name["Kiste ".len()..].parse().unwrap();
            let cents = world.price(self.index, index);
            let given = &mut world.records[self.index].given;
            given.insert(name.clone(), (cents, now - age));
            fetched.quotes.push(MarketQuote::ask(name, cents, Some(20)));
        }
        Ok(fetched)
    }
}

struct Service {
    app: App,
    running: tokio::task::JoinHandle<()>,
}

impl Service {
    fn start(app: App) -> Self {
        let engine = app.engine.clone();
        let running = tokio::spawn(async move { engine.run().await });
        Self { app, running }
    }

    async fn end(&mut self, crashes: bool) {
        if crashes {
            self.running.abort();
        } else {
            self.app.engine.shutdown();
        }
        assert_eq!((&mut self.running).await.is_err(), crashes);
    }
}

fn visit(dir: &Path, number: usize, main: &App) -> Service {
    let dir = dir.join(format!("gast-{number}"));
    std::fs::create_dir_all(&dir).unwrap();
    let config = EngineConfig::guest(dir, main.engine.clone(), None);
    Service::start(open_at(config, Arc::default(), main.engine.now()).unwrap())
}

fn start(dir: &Path, world: &Arc<Mutex<World>>) -> Service {
    let markets = (0..MARKETS.len()).map(|index| {
        let world = world.clone();
        Arc::new(Simulated { index, world }) as SharedMarket
    });
    let config = EngineConfig {
        markets: markets.collect(),
        ..config(dir, &[])
    };
    let clock = world.lock().unwrap().clock();
    Service::start(open_at(config, Arc::default(), clock).unwrap())
}

#[derive(Default)]
struct Counts {
    fired: BTreeMap<i64, usize>,
    fired_for_guests: Vec<BTreeMap<i64, usize>>,
    expected: BTreeMap<i64, usize>,
    fresh: usize,
    stale: usize,
    restarts: usize,
    jumps: usize,
    points: Vec<i64>,
}

async fn soak(days: i64, seed: u64, visitors: usize) -> Counts {
    let dir = tempfile::tempdir().unwrap();
    let mut random = Random(seed);
    let known = WATCHED + visitors * OF_GUEST;
    let mut low = vec![vec![false; known]; MARKETS.len()];
    low[0][BUYS..BUYS + SALES].fill(true);
    let world = Arc::new(Mutex::new(World {
        started: Instant::now(),
        clock_error: 0,
        random: Random(seed + 1),
        known,
        low,
        records: MARKETS.iter().map(|_| Record::default()).collect(),
        violations: Vec::new(),
    }));
    let mut service = start(dir.path(), &world);
    service.app.settle().await;
    let settings = Settings {
        refresh_minutes: 15,
        ..Settings::default()
    };
    service.app.engine.update_settings(settings).await.unwrap();
    let mut entries = Vec::new();
    for index in 0..WATCHED {
        let side = if (BUYS..BUYS + SALES).contains(&index) {
            Side::Sell
        } else {
            Side::Buy
        };
        let target = (index < BUYS + SALES).then_some(TARGET);
        let entry = service.app.add(side, &item(index), target).await;
        service
            .app
            .engine
            .update_entry(WatchEntry {
                in_plan: false,
                ..entry.clone()
            })
            .await
            .unwrap();
        entries.push(entry.id);
    }
    let invite = |main: &App| -> Vec<Service> {
        let numbers = 0..visitors;
        numbers
            .map(|number| visit(dir.path(), number, main))
            .collect()
    };
    let mut guests = invite(&service.app);
    for (number, guest) in guests.iter().enumerate() {
        for (index, id) in entries[..BUYS + SALES].iter().enumerate() {
            let side = if index < BUYS { Side::Buy } else { Side::Sell };
            let entry = guest.app.add(side, &item(index), Some(TARGET)).await;
            assert_eq!(entry.id, *id);
        }
        for index in 0..OF_GUEST {
            let name = item(WATCHED + number * OF_GUEST + index);
            guest.app.add(Side::Buy, &name, None).await;
        }
    }
    let mut counts = Counts {
        fired_for_guests: vec![BTreeMap::new(); visitors],
        ..Counts::default()
    };
    let mut next_change = [CHANGE_PAUSE; BUYS + SALES];
    let mut jumped_at = -DAY;
    let mut next_day = DAY;
    loop {
        service.app.advance(600 + random.below(1_800) as u64).await;
        let now = world.lock().unwrap().real();
        let is_over = now > days * DAY;
        if !is_over {
            for (index, at) in next_change.iter_mut().enumerate() {
                if now < *at || now > days * DAY - CHANGE_PAUSE {
                    continue;
                }
                *at = now + CHANGE_PAUSE + random.below(12 * HOUR);
                let mut world = world.lock().unwrap();
                let was_low = world.is_low(index);
                let market = random.below(5) as usize;
                let toggled = (0..5).find(|market| world.low[*market][index]);
                let market = toggled.filter(|_| random.percent(70)).unwrap_or(market);
                world.low[market][index] = !world.low[market][index];
                let reaches_target = world.is_low(index) == (index < BUYS);
                if was_low != world.is_low(index) && reaches_target {
                    *counts.expected.entry(entries[index]).or_default() += 1;
                }
            }
        }
        if random.percent(3) {
            let until = now + MINUTE * random.below(240);
            let market = random.below(MARKETS.len() as i64) as usize;
            world.lock().unwrap().records[market].outage_until = until;
        }
        if random.percent(30) {
            let name = item(random.below(WATCHED as i64) as usize);
            service.app.engine.open_item(&name).await.unwrap();
            service.app.advance(20).await;
        }
        if visitors > 0 && random.percent(20) {
            service.app.engine.refresh_prices().await.unwrap();
            service.app.advance(random.below(5) as u64).await;
        }
        for guest in &guests {
            let name = item(random.below(known as i64) as usize);
            match random.below(4) {
                0 => guest.app.engine.refresh_prices().await.unwrap(),
                1 => guest.app.engine.open_item(&name).await.unwrap(),
                _ => {}
            }
            service.app.advance(random.below(5) as u64).await;
        }
        if random.percent(2) {
            let size = match random.below(3) {
                0 => random.below(10_000),
                1 => random.below(HOUR),
                _ => random.below(10 * HOUR),
            };
            let mut world = world.lock().unwrap();
            let jump = match world.clock_error {
                0 if random.percent(50) => size,
                0 => -size,
                error => -error,
            };
            if jump > 0 {
                world.forget_limits();
            }
            world.clock_error += jump;
            for app in guests.iter().map(|guest| &guest.app).chain([&service.app]) {
                app.clock_error.fetch_add(jump, Ordering::Relaxed);
            }
            jumped_at = world.real();
            counts.jumps += 1;
        }
        check_ages(&service.app, &world, &mut random, jumped_at, &mut counts).await;
        count_alerts(&mut service.app, &mut counts.fired);
        for (guest, fired) in guests.iter_mut().zip(&mut counts.fired_for_guests) {
            count_alerts(&mut guest.app, fired);
        }
        if random.percent(2) {
            service.app.settle().await;
            counts.restarts += 1;
            let crashes = !random.percent(50);
            for (guest, fired) in guests.iter_mut().zip(&mut counts.fired_for_guests) {
                guest.end(crashes).await;
                count_alerts(&mut guest.app, fired);
            }
            guests.clear();
            service.end(crashes).await;
            count_alerts(&mut service.app, &mut counts.fired);
            drop(service.app);
            tokio::time::sleep(Duration::from_secs(random.below(10_800) as u64)).await;
            service = start(dir.path(), &world);
            guests = invite(&service.app);
        }
        if now > next_day {
            next_day += DAY;
            counts
                .points
                .push(check_size(&service.app, dir.path(), known));
        }
        if is_over {
            break;
        }
    }
    let world = world.lock().unwrap();
    assert_eq!(service.app.engine.now(), world.clock());
    assert_eq!(world.violations, Vec::<String>::new());
    for (rules, record) in MARKETS.iter().zip(&world.records) {
        println!("{}: {} Anfragen", rules.id, record.calls);
    }
    counts
}

fn count_alerts(app: &mut App, fired: &mut BTreeMap<i64, usize>) {
    for event in app.drain() {
        if let EngineEvent::Alert(alert) = event {
            *fired.entry(alert.entry_id).or_default() += 1;
        }
    }
}

async fn check_ages(
    app: &App,
    world: &Mutex<World>,
    random: &mut Random,
    jumped_at: i64,
    counts: &mut Counts,
) {
    for _ in 0..3 {
        let name = item(random.below(WATCHED as i64) as usize);
        let comparison = app.engine.compare_item(&name, 1).await.unwrap();
        let world = world.lock().unwrap();
        for offer in comparison.buy {
            let market = MARKETS.iter().position(|rules| rules.id == offer.market_id);
            let market = market.unwrap();
            if offer.warnings.contains(&PriceWarning::Stale) {
                counts.stale += usize::from(!MARKETS[market].user_only);
                continue;
            }
            counts.fresh += 1;
            let limit = MARKETS[market].limit;
            let (cents, given_at) = world.records[market].given[&name];
            let shown_age = world.clock() - offer.fetched_at;
            assert_eq!(offer.price_cents, cents, "{} {name}", offer.market_id);
            assert!(
                (-MINUTE..=limit).contains(&shown_age),
                "{} {name}: {shown_age}",
                offer.market_id
            );
            let age = world.real() - given_at;
            assert!(
                given_at < jumped_at || age <= limit,
                "{} {name}: {age}",
                offer.market_id
            );
        }
    }
}

fn check_size(app: &App, dir: &Path, known: usize) -> i64 {
    let state = app.engine.state();
    assert_eq!(state.names.len(), known);
    for market in &state.markets {
        assert!(market.prices.len() <= known && market.asked.len() <= known);
        assert!(market.queue.len() <= known && market.late.len() <= WATCHED);
        assert!(market.by_guests.len() <= market.queue.len());
    }
    let journal = dir.join(format!("{}-wal", db::FILE));
    let journal = std::fs::metadata(journal).map_or(0, |file| file.len());
    assert!(journal < 20 * 1024 * 1024, "{journal}");
    let count = |connection: &mut rusqlite::Connection| {
        connection.query_row("SELECT count(*) FROM price_points", [], |row| row.get(0))
    };
    app.engine.db.now(count).unwrap()
}

fn check(days: i64, counts: &Counts) {
    println!(
        "{} Alarme, {} frische und {} veraltete Preise, {} Neustarts, {} Zeitsprünge, Verlauf {:?}",
        counts.fired.values().sum::<usize>(),
        counts.fresh,
        counts.stale,
        counts.restarts,
        counts.jumps,
        counts.points
    );
    for fired in counts.fired_for_guests.iter().chain([&counts.fired]) {
        assert_eq!(*fired, counts.expected);
    }
    assert!(counts.fired.values().sum::<usize>() >= days as usize);
    assert!(counts.fresh > 4 * counts.stale);
    assert!(counts.restarts > 0 && counts.jumps > 0);
    let series = (WATCHED * MARKETS.len()) as i64;
    for (day, points) in counts.points.iter().enumerate() {
        assert!(
            *points <= series * (4 * 48 + day as i64),
            "Tag {day}: {points}"
        );
    }
}

#[tokio::test(start_paused = true)]
async fn five_days_of_faults_keep_prices_limits_and_alerts_right() {
    check(5, &soak(5, 4_711, 0).await);
}

#[tokio::test(start_paused = true)]
async fn guests_change_nothing_about_prices_limits_and_alerts() {
    check(5, &soak(5, 4_712, 3).await);
}

#[tokio::test(start_paused = true)]
#[ignore = "dauert länger als eine halbe Minute"]
async fn sixty_days_of_faults_keep_prices_limits_and_alerts_right() {
    check(60, &soak(60, 815, 0).await);
}
