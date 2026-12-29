use std::collections::{HashMap, HashSet};
use std::iter::repeat_n;

use skinwatch_core::names::{split_name, wear_name};
use skinwatch_core::types::{
    Bargain, BuildPlan, CaseReturn, CaseTier, CaseValue, CatalogItem, Cents, Contract,
    ContractOutcome, ContractPick, ContractSkin, Edition, PriceSource, Side, SkinInsight, Swap,
    SwapSkin, UnixMs,
};
use skinwatch_planner::cases::{CaseSkin, TIER_CHANCES, contents_value, skin_value, tier_value};
use skinwatch_planner::contracts::{
    ContractChance, ContractInput, FloatRange, chances, cost_per_hit, is_near_border, result,
    wear_at,
};
use skinwatch_planner::{
    MarketTerms, Tradable, alternatives, bargain, bid_tip, cheapest_swap, market_trend_bps,
    sale_signal, sells_often, trustworthy_offers,
};
use skinwatch_steam::catalog::{CASE_COLORS, Family};

use crate::pricing::Book;
use crate::schedule::MINUTE;
use crate::state::{Entry, TradeOffer, View, best_offer};
use crate::{Engine, EngineError};

const MOST_NAMES: usize = 300;
const MOST_BARGAINS: usize = 300;
const MOST_CONTRACT_SKINS: usize = 10;
const MOST_SWAP_SKINS: usize = 200;
const BARGAINS_AGE: i64 = 2 * MINUTE;
const LOCK_FREE_SURCHARGE_BPS: Cents = 300;
const LARGEST_TRADE_VALUE: Cents = 2;

pub(crate) struct TradeCredit {
    pub value: Cents,
    pub credit: Cents,
    pub loss: Cents,
    pub accepts: u32,
    pub offer: TradeOffer,
}

pub(crate) struct TradePrice {
    pub price: Cents,
    pub need: Cents,
    pub buy: Cents,
    pub offer: TradeOffer,
}
const KEY_PRICE_USD_CENTS: f64 = 249.0;

#[derive(Default)]
pub struct BargainCache {
    revision: u64,
    at: UnixMs,
    found: Vec<Bargain>,
}

struct Market {
    usd: Option<f64>,
    trend_bps: Option<i32>,
    owned: HashSet<String>,
    limits: HashMap<String, Cents>,
}

struct Outcomes {
    families: Vec<Family>,
    inputs: Vec<ContractInput>,
    stattrak: bool,
}

fn range_of(family: &Family) -> FloatRange {
    let (min, max) = family.floats.unwrap_or((0.0, 1.0));
    FloatRange { min, max }
}

fn wrong_contract(message: &str) -> EngineError {
    EngineError::invalid(message)
}

impl View {
    fn insight(&self, name: &str, market: &Market, now: UnixMs) -> SkinInsight {
        let comparison = self.compare(name, 1, now);
        let (prices, times) = self.prices_now(name, now);
        let limit = market.limits.get(name).copied();
        let bid = |has_balance: bool| {
            let mut tip = bid_tip(&prices, &self.terms, market.usd, has_balance, limit, now)?;
            tip.fetched_at = times.get(&tip.market_id).copied().unwrap_or(now);
            Some(tip)
        };
        let mut variants = self.skin(name, now).variants;
        variants.retain(|variant| {
            variant.item.name == name || !market.owned.contains(&variant.item.name)
        });
        SkinInsight {
            signal: sale_signal(&comparison, self.sales_of(name), market.trend_bps),
            bid: bid(false),
            bid_with_balance: bid(true),
            alternatives: alternatives(name, &variants),
            item: comparison.item,
        }
    }

    fn market_trend(&self) -> Option<i32> {
        market_trend_bps(self.sales.values().map(Vec::as_slice))
    }

    fn bargains(&self, now: UnixMs) -> Vec<Bargain> {
        let sold = self.sales.iter().filter(|(_, sales)| sells_often(sales));
        let mut found: Vec<Bargain> = sold
            .filter_map(|(name, sales)| bargain(&self.compare(name, 1, now), sales, now))
            .collect();
        found.sort_by(|a, b| {
            let saving = |found: &Bargain| found.reference_cents - found.offer.total_cents;
            let key = |found: &Bargain| (found.check_first, -saving(found));
            key(a)
                .cmp(&key(b))
                .then_with(|| a.item.name.cmp(&b.item.name))
        });
        found
    }

    pub(crate) fn cash_for(&self, name: &str, now: UnixMs) -> Option<Cents> {
        let comparison = self.compare(name, 1, now);
        Some(best_offer(Side::Sell, &comparison, 1)?.total_cents)
    }

    pub(crate) fn cost_of(&self, name: &str, now: UnixMs) -> Option<Cents> {
        let comparison = self.compare(name, 1, now);
        Some(best_offer(Side::Buy, &comparison, 1)?.total_cents)
    }

    pub(crate) fn costs_of(&self, name: &str, pieces: u32, now: UnixMs) -> Vec<Cents> {
        let comparison = self.compare(name, pieces, now);
        let offers = trustworthy_offers(Side::Buy, &comparison, pieces).into_iter();
        let each = offers.flat_map(|offer| {
            let available = offer.count.unwrap_or(1).min(pieces);
            repeat_n(offer.total_cents, available as usize)
        });
        each.take(pieces as usize).collect()
    }

    pub(crate) fn trade_credit(
        &self,
        name: &str,
        terms: &MarketTerms,
        now: UnixMs,
    ) -> Option<TradeCredit> {
        let offer = self.trade_offer(name, &terms.id, now)?;
        let (value, loss) = (offer.accepted?, self.cash_for(name, now)?);
        (value <= loss * LARGEST_TRADE_VALUE).then(|| TradeCredit {
            value,
            credit: value - value * Cents::from(terms.fees.sell_bps) / 10_000,
            loss,
            accepts: offer.accepts,
            offer,
        })
    }

    pub(crate) fn trade_price(
        &self,
        name: &str,
        terms: &MarketTerms,
        now: UnixMs,
    ) -> Option<TradePrice> {
        let offer = self.trade_offer(name, &terms.id, now)?;
        let (price, buy) = (offer.price?, self.cost_of(name, now)?);
        let is_plausible = price <= buy * LARGEST_TRADE_VALUE && buy <= price * LARGEST_TRADE_VALUE;
        is_plausible.then(|| TradePrice {
            price,
            need: price + (price * LOCK_FREE_SURCHARGE_BPS + 9_999) / 10_000,
            buy,
            offer,
        })
    }

    fn swaps(&self, given: &[(String, u32)], wishes: &[String], now: UnixMs) -> Vec<Swap> {
        let mut found: Vec<Swap> = Vec::new();
        for terms in self.terms.iter().filter(|terms| terms.trade_value) {
            let mut skins = Vec::new();
            for (name, quantity) in given {
                let Some(TradeCredit {
                    credit,
                    loss,
                    accepts,
                    ..
                }) = self.trade_credit(name, terms, now)
                else {
                    continue;
                };
                let units = (*quantity).min(accepts);
                skins.extend((0..units).map(|_| (name, Tradable { credit, loss })));
            }
            skins.truncate(MOST_SWAP_SKINS);
            let tradable: Vec<Tradable> = skins.iter().map(|(_, skin)| *skin).collect();
            for wish in wishes {
                let Some(TradePrice {
                    need: need_cents,
                    buy: buy_cents,
                    offer,
                    ..
                }) = self.trade_price(wish, terms, now)
                else {
                    continue;
                };
                let Some(chosen) = cheapest_swap(&tradable, need_cents) else {
                    continue;
                };
                let mut given: Vec<SwapSkin> = Vec::new();
                for index in &chosen {
                    let (name, skin) = &skins[*index];
                    match given.iter_mut().find(|known| known.item.name == **name) {
                        Some(known) => known.quantity += 1,
                        None => given.push(SwapSkin {
                            item: self.item(name),
                            quantity: 1,
                            credit_cents: skin.credit,
                            loss_cents: skin.loss,
                        }),
                    }
                }
                let total = |value: fn(&Tradable) -> Cents| {
                    chosen.iter().map(|index| value(&tradable[*index])).sum()
                };
                found.push(Swap {
                    market_id: terms.id.clone(),
                    market_name: terms.name.clone(),
                    url: offer.url,
                    wanted: self.item(wish),
                    given,
                    need_cents,
                    credit_cents: total(|skin| skin.credit),
                    loss_cents: total(|skin| skin.loss),
                    buy_cents,
                });
            }
        }
        found.sort_by_key(|swap| swap.loss_cents - swap.buy_cents);
        let mut seen = HashSet::new();
        found.retain(|swap| seen.insert(swap.wanted.name.clone()));
        found
    }

    fn outcomes(&self, picks: &[ContractPick]) -> Result<Outcomes, EngineError> {
        let size = picks
            .first()
            .and_then(|pick| self.catalog.contract_size(&pick.name));
        let mut families: Vec<Family> = Vec::new();
        let mut inputs = Vec::new();
        let stattrak = picks
            .iter()
            .filter(|pick| split_name(&pick.name).edition == Edition::StatTrak)
            .count();
        if stattrak != 0 && stattrak != picks.len() {
            return Err(wrong_contract(
                "StatTrak und normale Skins gehen nicht zusammen.",
            ));
        }
        let first_tier = picks
            .first()
            .and_then(|pick| self.catalog.tier_of(&pick.name));
        let mut looked_up = HashMap::new();
        for pick in picks {
            let look_up = || {
                let family = self.catalog.known_family(&pick.name);
                (family, self.catalog.contract_outcomes(&pick.name))
            };
            let known = looked_up.entry(&pick.name).or_insert_with(look_up);
            let (family, outcomes) = known.clone();
            let Some(family) = family.filter(|_| !outcomes.is_empty()) else {
                return Err(wrong_contract("Dieser Skin geht nicht in einen Vertrag."));
            };
            if self.catalog.tier_of(&pick.name) != first_tier {
                return Err(wrong_contract("Alle Skins brauchen dieselbe Seltenheit."));
            }
            let range = range_of(&family);
            let wear = split_name(&pick.name).wear.unwrap_or_default();
            let known = pick.float_value;
            let known = known
                .filter(|float| (range.min..=range.max).contains(float) && wear_at(*float) == wear);
            let indices = outcomes.into_iter().map(|outcome| {
                let known = families.iter().position(|known| known.name == outcome.name);
                known.unwrap_or_else(|| {
                    families.push(outcome);
                    families.len() - 1
                })
            });
            inputs.push(ContractInput {
                outcomes: indices.collect(),
                float_value: known.unwrap_or_else(|| range.middle_of(wear)),
                range,
            });
        }
        if size.is_none_or(|size| picks.len() > size) {
            return Err(wrong_contract(
                "So viele Skins gehen nicht in einen Vertrag.",
            ));
        }
        Ok(Outcomes {
            families,
            inputs,
            stattrak: stattrak > 0,
        })
    }

    pub(crate) fn contract_with(
        &self,
        picks: &[ContractPick],
        book: &mut Book<'_>,
    ) -> Result<Contract, EngineError> {
        let found = self.outcomes(picks)?;
        let ranges: Vec<_> = found.families.iter().map(range_of).collect();
        let mut outcomes: Vec<ContractOutcome> = chances(&found.inputs, &ranges)
            .into_iter()
            .map(|chance: ContractChance| {
                let family = &found.families[chance.outcome];
                let name = family.variant(found.stattrak, Some(wear_at(chance.float_value)));
                ContractOutcome {
                    net_cents: book.earned(&name),
                    item: self.item(&name),
                    float_value: chance.float_value,
                    near_border: !family.is_bare() && is_near_border(chance.float_value),
                    chance: chance.chance,
                }
            })
            .collect();
        outcomes.sort_by(|a, b| {
            let by_value = b.net_cents.cmp(&a.net_cents);
            by_value.then_with(|| a.item.name.cmp(&b.item.name))
        });
        let mut bought: HashMap<&str, std::vec::IntoIter<Cents>> = HashMap::new();
        let inputs: Vec<ContractSkin> = picks
            .iter()
            .zip(&found.inputs)
            .map(|(pick, input)| ContractSkin {
                item: self.item(&pick.name),
                float_value: input.float_value,
                float_known: pick.float_value == Some(input.float_value),
                cost_cents: if pick.owned {
                    book.earned(&pick.name)
                } else {
                    let costs = bought.entry(&pick.name).or_insert_with(|| {
                        let same = |other: &&ContractPick| !other.owned && other.name == pick.name;
                        let pieces = picks.iter().filter(same).count();
                        let pieces = pieces.try_into().unwrap_or(u32::MAX);
                        book.costs(&pick.name, pieces).into_iter()
                    });
                    costs.next()
                },
            })
            .collect();
        let size = picks
            .first()
            .and_then(|pick| self.catalog.contract_size(&pick.name));
        let size = size.unwrap_or(MOST_CONTRACT_SKINS);
        let cost_cents = inputs.iter().map(|input| input.cost_cents).sum();
        let weighed: Vec<_> = outcomes
            .iter()
            .map(|outcome| (outcome.chance, outcome.net_cents))
            .collect();
        let result = Option::<Cents>::filter(cost_cents, |_| picks.len() == size)
            .and_then(|cost| result(&weighed, cost));
        let names: HashSet<&str> = inputs
            .iter()
            .map(|input| &*input.item.name)
            .chain(outcomes.iter().map(|outcome| &*outcome.item.name))
            .collect();
        Ok(Contract {
            other_prices: book.others(names),
            size: size.try_into().unwrap_or(u32::MAX),
            inputs,
            outcomes,
            cost_cents,
            expected_cents: result.map(|result| result.expected),
            win_chance: result.map(|result| result.win_chance),
        })
    }

    fn build_plan(&self, name: &str, now: UnixMs) -> Option<BuildPlan> {
        let buy_cents = self.cost_of(name, now)?;
        let mut book = Book::new(self, PriceSource::Markets, now);
        let wished = split_name(name);
        let is_stattrak = wished.edition == Edition::StatTrak;
        let mut best: Option<BuildPlan> = None;
        for family in self.catalog.contract_inputs(name) {
            for wear in (0..5).filter_map(wear_name) {
                let input = family.variant(is_stattrak, Some(wear));
                if self.catalog.get(&input).is_none() || self.cost_of(&input, now).is_none() {
                    continue;
                }
                let Some(size) = self.catalog.contract_size(&input) else {
                    continue;
                };
                let pick = ContractPick {
                    name: input,
                    float_value: None,
                    owned: false,
                };
                let Ok(contract) = self.contract_with(&vec![pick; size], &mut book) else {
                    continue;
                };
                let outcomes = contract.outcomes.iter();
                let weighed: Vec<_> = outcomes
                    .map(|outcome| (outcome.chance, outcome.net_cents))
                    .collect();
                let place = contract
                    .outcomes
                    .iter()
                    .position(|outcome| outcome.item.name == name);
                let cost = place.zip(contract.cost_cents).and_then(|(place, cost)| {
                    Some((weighed[place].0, cost_per_hit(&weighed, place, cost)?))
                });
                let Some((chance, cost_per_hit_cents)) = cost else {
                    continue;
                };
                let is_better = best
                    .as_ref()
                    .is_none_or(|best| cost_per_hit_cents < best.cost_per_hit_cents);
                if is_better {
                    best = Some(BuildPlan {
                        contract,
                        chance,
                        cost_per_hit_cents,
                        buy_cents,
                    });
                }
            }
        }
        best
    }

    fn case_return(
        &self,
        case: CatalogItem,
        quantity: u32,
        key_cents: Cents,
        book: &mut Book<'_>,
    ) -> Option<CaseReturn> {
        let tiers = self.catalog.case_tiers(&case.name)?;
        let sell_cents = book.earned(&case.name)?;
        let case_cents = book.costs(&case.name, 1).first().copied()?;
        let mut names = HashSet::from([case.name.clone()]);
        let mut values = Vec::with_capacity(tiers.len());
        for tier in &tiers {
            let skins = tier.iter().map(|family| {
                let skin = CaseSkin {
                    range: family.floats.map(|(min, max)| FloatRange { min, max }),
                    has_stattrak: family.has_stattrak,
                };
                let price = |stattrak: bool, wear: Option<&'static str>| {
                    let name = family.variant(stattrak, wear);
                    let cents = book.earned(&name);
                    names.extend(cents.map(|_| name));
                    cents
                };
                skin_value(&skin, price, case_cents + key_cents)
            });
            values.push(tier_value(&skins.collect::<Vec<_>>())?);
        }
        let contents = contents_value(&values.clone().try_into().ok()?);
        let tiers = CASE_COLORS.iter().zip(TIER_CHANCES).zip(&values);
        Some(CaseReturn {
            trend_bps: self.steam_average(&case.name).and_then(|it| it.trend_bps),
            item: case,
            quantity,
            case_cents,
            key_cents,
            sell_cents,
            contents_cents: contents.cents.round() as Cents,
            win_chance: contents.win_chance,
            tiers: tiers
                .map(|((color, chance), value)| CaseTier {
                    color: (*color).to_owned(),
                    chance,
                    average_cents: value.cents.round() as Cents,
                })
                .collect(),
            other_prices: book.others(names.iter().map(String::as_str)),
        })
    }
}

impl Engine {
    fn usd_rate(&self) -> Option<f64> {
        self.state()
            .rates
            .as_ref()
            .and_then(|stored| stored.rates.rate("USD"))
    }

    fn names_on(&self, side: Side) -> Vec<Entry> {
        let state = self.state();
        let entries = state.entries.iter().filter(|entry| entry.side == side);
        entries.cloned().collect()
    }

    pub(crate) fn owned_items(&self) -> Vec<(String, u32)> {
        let state = self.state();
        let owned = state
            .inventory
            .iter()
            .flat_map(|stored| &stored.owned.items);
        owned
            .map(|item| (item.name.clone(), item.quantity))
            .collect()
    }

    pub async fn skin_insights(&self, names: Vec<String>) -> Result<Vec<SkinInsight>, EngineError> {
        if names.len() > MOST_NAMES {
            return Err(EngineError::invalid("Zu viele Skins auf einmal."));
        }
        let now = self.now();
        let usd = self.usd_rate();
        let owned = self.owned_items().into_iter().map(|(name, _)| name);
        let owned = owned.collect();
        let (view, limits) = {
            let state = self.state();
            let wishes = state.entries.iter().filter(|entry| entry.side == Side::Buy);
            let limits = wishes.filter_map(|wish| Some((wish.name.clone(), wish.target_cents?)));
            (state.view(), limits.collect())
        };
        self.compute(move || {
            let market = Market {
                usd,
                trend_bps: view.market_trend(),
                owned,
                limits,
            };
            names
                .iter()
                .map(|name| view.insight(name, &market, now))
                .collect()
        })
        .await
    }

    pub async fn list_bargains(&self) -> Result<Vec<Bargain>, EngineError> {
        let mut cache = self.bargains.lock().await;
        let now = self.now();
        let (view, revision) = {
            let state = self.state();
            (state.view(), state.revision)
        };
        let is_recent = (0..BARGAINS_AGE).contains(&(now - cache.at));
        if !is_recent || cache.revision != revision && cache.found.is_empty() {
            *cache = BargainCache {
                revision,
                at: now,
                found: self.compute(move || view.bargains(now)).await?,
            };
        }
        let wanted: HashSet<_> = self
            .names_on(Side::Buy)
            .into_iter()
            .map(|entry| entry.name)
            .collect();
        let mut found = cache.found.clone();
        for bargain in &mut found {
            bargain.wanted = wanted.contains(&bargain.item.name);
        }
        found.sort_by_key(|bargain| (bargain.check_first, !bargain.wanted));
        found.truncate(MOST_BARGAINS);
        Ok(found)
    }

    pub async fn swap_options(&self) -> Result<Vec<Swap>, EngineError> {
        let now = self.now();
        let given = self.names_on(Side::Sell).into_iter();
        let given: Vec<_> = given.map(|entry| (entry.name, entry.quantity)).collect();
        let wishes = self.names_on(Side::Buy).into_iter();
        let wishes: Vec<_> = wishes.map(|entry| entry.name).collect();
        let view = self.state().view();
        self.compute(move || view.swaps(&given, &wishes, now)).await
    }

    pub async fn check_contract(
        &self,
        picks: Vec<ContractPick>,
        source: PriceSource,
    ) -> Result<Contract, EngineError> {
        if picks.is_empty() || picks.len() > MOST_CONTRACT_SKINS {
            return Err(wrong_contract("Ein Vertrag braucht 1 bis 10 Skins."));
        }
        let now = self.now();
        let view = self.state().view();
        self.compute(move || view.contract_with(&picks, &mut Book::new(&view, source, now)))
            .await?
    }

    pub async fn build_plan(&self, name: String) -> Result<Option<BuildPlan>, EngineError> {
        let now = self.now();
        let view = self.state().view();
        self.compute(move || view.build_plan(&name, now)).await
    }

    pub async fn list_cases(&self, source: PriceSource) -> Result<Vec<CaseReturn>, EngineError> {
        self.cases(source, false).await
    }

    pub async fn case_values(&self) -> Result<Vec<CaseValue>, EngineError> {
        let owned = self.cases(PriceSource::Markets, true).await?.into_iter();
        let mut found: Vec<_> = owned
            .map(|case| CaseValue {
                item: case.item,
                quantity: case.quantity,
                sell_cents: case.sell_cents,
                key_cents: case.key_cents,
                contents_cents: case.contents_cents,
            })
            .collect();
        found.sort_by(|a, b| a.item.name.cmp(&b.item.name));
        Ok(found)
    }

    async fn cases(
        &self,
        source: PriceSource,
        only_owned: bool,
    ) -> Result<Vec<CaseReturn>, EngineError> {
        let Some(usd) = self.usd_rate() else {
            return Ok(Vec::new());
        };
        let key = (KEY_PRICE_USD_CENTS / usd).round() as Cents;
        let now = self.now();
        let mut owned: HashMap<String, u32> = HashMap::new();
        for (name, quantity) in self.owned_items() {
            *owned.entry(name).or_default() += quantity;
        }
        let view = self.state().view();
        self.compute(move || {
            let mut book = Book::new(&view, source, now);
            let names = view.catalog.cases();
            let mut found: Vec<CaseReturn> = names
                .into_iter()
                .map(|name| (view.item(name), owned.get(name).copied().unwrap_or(0)))
                .filter(|(_, quantity)| !only_owned || *quantity > 0)
                .filter_map(|(case, quantity)| view.case_return(case, quantity, key, &mut book))
                .collect();
            let share = |case: &CaseReturn| {
                case.contents_cents as f64 / (case.case_cents + case.key_cents).max(1) as f64
            };
            found.sort_by(|a, b| share(b).total_cmp(&share(a)));
            found
        })
        .await
    }
}
