use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub type Cents = i64;
pub type Bps = u32;
pub type UnixMs = i64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum MarketKind {
    PeerToPeer,
    Shop,
    TradeBot,
    Steam,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum MarketAccess {
    Public,
    OptionalKey,
    RequiresKey,
    Aggregated,
    LinkOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Confidence {
    Official,
    ThirdParty,
    Unknown,
    User,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SellTier {
    #[ts(type = "number")]
    pub from_cents: Cents,
    pub bps: Bps,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FeeProfile {
    pub sell_bps: Bps,
    pub sell_tiers: Vec<SellTier>,
    #[serde(default)]
    pub instant_sell_bps: Option<Bps>,
    pub payout_bps: Bps,
    #[ts(type = "number")]
    pub payout_fixed_cents: Cents,
    #[ts(type = "number")]
    pub payout_min_cents: Cents,
    pub deposit_bps: Bps,
    #[ts(type = "number")]
    pub deposit_fixed_cents: Cents,
    #[ts(type = "number")]
    #[serde(default)]
    pub purchase_min_cents: Cents,
    pub balance_reusable: bool,
    pub payout_possible: bool,
    pub confidence: Confidence,
    pub source_url: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MarketInfo {
    pub id: String,
    pub name: String,
    pub homepage: String,
    pub kind: MarketKind,
    pub access: MarketAccess,
    pub can_sell: bool,
    pub can_buy: bool,
    pub usable_in_germany: Option<bool>,
    pub trade_value: bool,
    pub key_url: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Quote {
    pub market_id: String,
    #[ts(type = "number | null")]
    pub ask_cents: Option<Cents>,
    pub ask_count: Option<u32>,
    #[ts(type = "number | null")]
    pub bid_cents: Option<Cents>,
    pub bid_count: Option<u32>,
    #[ts(type = "number")]
    pub fetched_at: UnixMs,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Side {
    Sell,
    Buy,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CatalogItem {
    pub name: String,
    pub image_url: Option<String>,
    pub category: Option<String>,
    pub rarity_color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WatchEntry {
    #[ts(type = "number")]
    pub id: i64,
    pub side: Side,
    pub item: CatalogItem,
    pub quantity: u32,
    #[ts(type = "number | null")]
    pub target_cents: Option<Cents>,
    pub alert_enabled: bool,
    pub in_plan: bool,
    #[ts(type = "number")]
    pub created_at: UnixMs,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NewWatchEntry {
    pub side: Side,
    pub name: String,
    pub quantity: u32,
    #[ts(type = "number | null")]
    pub target_cents: Option<Cents>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum PriceWarning {
    FeesUnconfirmed,
    LowSupply,
    PriceOutlier,
    Stale,
    NoPayoutToGermany,
    AskingPriceOnly,
    RarelySold,
    AnyPhase,
    TradeValue,
    BelowMinimum,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Offer {
    pub market_id: String,
    pub market_name: String,
    #[ts(type = "number")]
    pub price_cents: Cents,
    #[ts(type = "number | null")]
    pub ask_cents: Option<Cents>,
    #[ts(type = "number")]
    pub total_cents: Cents,
    #[ts(type = "number")]
    pub fee_cents: Cents,
    pub count: Option<u32>,
    pub instant: bool,
    pub url: String,
    #[ts(type = "number")]
    pub fetched_at: UnixMs,
    pub warnings: Vec<PriceWarning>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MarketLink {
    pub market_id: String,
    pub market_name: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Comparison {
    pub item: CatalogItem,
    pub sell: Vec<Offer>,
    pub sell_now: Vec<Offer>,
    pub buy: Vec<Offer>,
    pub best_sell: Option<Offer>,
    pub best_buy: Option<Offer>,
    pub links: Vec<MarketLink>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PriceRange {
    #[ts(type = "number")]
    pub low_cents: Cents,
    pub low_market_id: String,
    pub low_market_name: String,
    #[ts(type = "number")]
    pub high_cents: Cents,
    pub high_market_id: String,
    pub high_market_name: String,
    pub offers: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Edition {
    Normal,
    StatTrak,
    Souvenir,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SkinVariant {
    pub item: CatalogItem,
    pub wear: Option<String>,
    pub edition: Edition,
    pub phase: Option<String>,
    pub buy: Option<PriceRange>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SkinSource {
    pub name: String,
    pub image_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SkinDetails {
    pub min_float: f64,
    pub max_float: f64,
    pub paint_index: u32,
    pub collections: Vec<SkinSource>,
    pub crates: Vec<SkinSource>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Skin {
    pub item: CatalogItem,
    pub variants: Vec<SkinVariant>,
    pub details: Option<SkinDetails>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SkinHit {
    pub item: CatalogItem,
    pub variants: u32,
    pub any_phase: bool,
    #[ts(type = "number | null")]
    pub low_cents: Option<Cents>,
    #[ts(type = "number | null")]
    pub high_cents: Option<Cents>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PlanOptions {
    pub max_markets: Option<u32>,
    pub instant_only: bool,
    pub confirmed_fees_only: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PlanStep {
    pub side: Side,
    #[ts(type = "number")]
    pub entry_id: i64,
    pub item: CatalogItem,
    pub quantity: u32,
    #[ts(type = "number")]
    pub amount_cents: Cents,
    pub offer: Offer,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MarketCashFlow {
    pub market_id: String,
    pub market_name: String,
    #[ts(type = "number")]
    pub proceeds_cents: Cents,
    #[ts(type = "number")]
    pub purchases_cents: Cents,
    #[ts(type = "number")]
    pub deposit_cents: Cents,
    #[ts(type = "number")]
    pub payout_cents: Cents,
    #[ts(type = "number")]
    pub fees_cents: Cents,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum UnplacedReason {
    NoOffer,
    TargetNotReached,
    NotEnoughSupply,
    MarketLimit,
    BelowPayoutMinimum,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UnplacedEntry {
    #[ts(type = "number")]
    pub entry_id: i64,
    pub side: Side,
    pub item: CatalogItem,
    pub reason: UnplacedReason,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Plan {
    pub steps: Vec<PlanStep>,
    pub cash_flows: Vec<MarketCashFlow>,
    pub unplaced: Vec<UnplacedEntry>,
    #[ts(type = "number")]
    pub proceeds_cents: Cents,
    #[ts(type = "number")]
    pub purchases_cents: Cents,
    #[ts(type = "number")]
    pub fees_cents: Cents,
    #[ts(type = "number")]
    pub net_cents: Cents,
    #[ts(type = "number")]
    pub upfront_cents: Cents,
    #[ts(type = "number | null")]
    pub saved_vs_single_market_cents: Option<Cents>,
    pub proven_optimal: bool,
    #[ts(type = "number")]
    pub gap_cents: Cents,
    #[ts(type = "number")]
    pub stuck_cents: Cents,
    #[ts(type = "number")]
    pub computed_at: UnixMs,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SteamAccount {
    pub steam_id: String,
    pub name: String,
    pub avatar_url: Option<String>,
    pub verified: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct InventoryItem {
    pub asset_id: String,
    pub item: CatalogItem,
    pub quantity: u32,
    pub marketable: bool,
    pub tradable: bool,
    #[ts(type = "number | null")]
    pub tradable_after: Option<UnixMs>,
    pub float_value: Option<f64>,
    pub paint_seed: Option<u32>,
    pub inspect_url: Option<String>,
    #[ts(type = "number | null")]
    pub lowest_sell_cents: Option<Cents>,
    #[ts(type = "number | null")]
    pub best_sell_cents: Option<Cents>,
    pub best_sell_market: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Inventory {
    pub items: Vec<InventoryItem>,
    #[ts(type = "number")]
    pub total_best_cents: Cents,
    pub hidden_count: u32,
    #[ts(type = "number | null")]
    pub fetched_at: Option<UnixMs>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum MarketHealth {
    Ok,
    Loading,
    Stale,
    Failed,
    MissingKey,
    Disabled,
    LinkOnly,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MarketStatus {
    pub info: MarketInfo,
    pub fees: FeeProfile,
    pub fees_customized: bool,
    pub enabled: bool,
    pub has_key: bool,
    pub health: MarketHealth,
    pub error: Option<String>,
    pub item_count: u32,
    #[ts(type = "number | null")]
    pub updated_at: Option<UnixMs>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct Settings {
    pub refresh_minutes: u32,
    pub notifications: bool,
    pub autostart: bool,
    pub plan_options: PlanOptions,
    pub onboarding_done: bool,
}

impl Default for PlanOptions {
    fn default() -> Self {
        Self {
            max_markets: Some(3),
            instant_only: false,
            confirmed_fees_only: false,
        }
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            refresh_minutes: 10,
            notifications: true,
            autostart: false,
            plan_options: PlanOptions::default(),
            onboarding_done: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PricePoint {
    #[ts(type = "number")]
    pub at: UnixMs,
    pub market_id: String,
    #[ts(type = "number | null")]
    pub ask_cents: Option<Cents>,
    #[ts(type = "number | null")]
    pub bid_cents: Option<Cents>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SalesWindow {
    pub days: u32,
    #[ts(type = "number | null")]
    pub median_cents: Option<Cents>,
    #[ts(type = "number | null")]
    pub min_cents: Option<Cents>,
    #[ts(type = "number | null")]
    pub max_cents: Option<Cents>,
    pub volume: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct History {
    pub points: Vec<PricePoint>,
    pub sales: Vec<SalesWindow>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AlertEvent {
    #[ts(type = "number")]
    pub id: i64,
    #[ts(type = "number")]
    pub entry_id: i64,
    pub side: Side,
    pub item: CatalogItem,
    pub market_name: String,
    #[ts(type = "number")]
    pub total_cents: Cents,
    #[ts(type = "number")]
    pub target_cents: Cents,
    pub url: String,
    #[ts(type = "number")]
    pub at: UnixMs,
    pub seen: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AppState {
    pub account: Option<SteamAccount>,
    pub settings: Settings,
    pub markets: Vec<MarketStatus>,
    pub refreshing: bool,
    #[ts(type = "number | null")]
    pub last_refresh_at: Option<UnixMs>,
    pub unseen_alerts: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WidgetSnapshot {
    pub version: u32,
    #[ts(type = "number")]
    pub updated_at: UnixMs,
    #[ts(type = "number | null")]
    pub net_cents: Option<Cents>,
    pub sell: Vec<WidgetRow>,
    pub buy: Vec<WidgetRow>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WidgetRow {
    pub name: String,
    pub image_url: Option<String>,
    pub market_id: String,
    pub market: String,
    #[ts(type = "number")]
    pub total_cents: Cents,
    pub target_reached: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Team {
    T,
    Ct,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum SlotGroup {
    Knife,
    Gloves,
    Agent,
    Zeus,
    MusicKit,
    StartPistol,
    Pistol,
    MidTier,
    Rifle,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LoadoutSlot {
    pub team: Team,
    pub group: SlotGroup,
    pub weapon: Option<String>,
    pub skin: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LoadoutDraft {
    #[ts(type = "number | null")]
    pub id: Option<i64>,
    pub name: String,
    #[ts(type = "number | null")]
    pub budget_cents: Option<Cents>,
    pub slots: Vec<LoadoutSlot>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LoadoutSkin {
    pub name: String,
    pub conditions: Vec<SkinVariant>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Loadout {
    #[ts(type = "number")]
    pub id: i64,
    pub name: String,
    #[ts(type = "number | null")]
    pub budget_cents: Option<Cents>,
    pub slots: Vec<LoadoutSlot>,
    pub skins: Vec<LoadoutSkin>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LoadoutOption {
    #[serde(flatten)]
    pub skin: SkinHit,
    pub collections: Vec<String>,
}

pub type FeeTable = BTreeMap<String, FeeProfile>;
