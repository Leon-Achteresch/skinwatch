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
    DayOldBid,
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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WornSkin {
    pub weapon: String,
    pub paint: u32,
    pub wear: f64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ShownSkin {
    pub item: CatalogItem,
    pub colors: Vec<String>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub low_name: Option<String>,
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
    #[serde(default)]
    pub only_registered: bool,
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
    NewAccount,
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
pub struct SiteDeal {
    pub market_id: String,
    pub market_name: String,
    pub registered: bool,
    pub payout_possible: bool,
    pub balance_reusable: bool,
    pub trades: bool,
    pub plan: Plan,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SiteWish {
    pub name: String,
    pub quantity: u32,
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AppliedSticker {
    pub name: String,
    pub scraped: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct StickerSpot {
    pub slot: u32,
    pub x: f64,
    pub y: f64,
    pub rotation: f64,
    pub wear: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ShownSticker {
    pub name: String,
    pub scraped: bool,
    pub image_url: Option<String>,
    pub spot: Option<StickerSpot>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum FloatOrder {
    LowestPrice,
    BestDeal,
    LowestFloat,
    HighestFloat,
    Newest,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FloatQuery {
    pub name: String,
    pub order: FloatOrder,
    pub min_float: Option<f64>,
    pub max_float: Option<f64>,
    pub paint_seed: Option<u32>,
    #[ts(type = "number | null")]
    pub max_price_cents: Option<Cents>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FloatPiece {
    pub id: String,
    pub name: String,
    pub url: String,
    #[ts(type = "number")]
    pub price_cents: Cents,
    #[ts(type = "number | null")]
    pub usual_cents: Option<Cents>,
    #[ts(type = "number | null")]
    pub at: Option<UnixMs>,
    pub auction: bool,
    pub float_value: f64,
    pub paint_seed: Option<u32>,
    pub low_rank: Option<u32>,
    pub high_rank: Option<u32>,
    pub fade_percent: Option<f64>,
    pub fade_rank: Option<u32>,
    pub blue_front_percent: Option<f64>,
    pub blue_back_percent: Option<f64>,
    pub image_url: Option<String>,
    pub photo_url: Option<String>,
    pub stickers: Vec<ShownSticker>,
    pub charm: Option<String>,
    pub charm_image_url: Option<String>,
    pub name_tag: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FloatPieces {
    pub pieces: Vec<FloatPiece>,
    #[ts(type = "number")]
    pub loaded_at: UnixMs,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Purchase {
    #[ts(type = "number")]
    pub price_cents: Cents,
    pub quantity: u32,
    #[ts(type = "number | null")]
    pub bought_at: Option<UnixMs>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NewPurchase {
    #[ts(type = "number")]
    pub price_cents: Cents,
    #[ts(type = "number | null")]
    pub bought_at: Option<UnixMs>,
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
    pub stickers: Vec<ShownSticker>,
    pub charm: Option<String>,
    pub charm_image_url: Option<String>,
    pub name_tag: Option<String>,
    pub inspect_url: Option<String>,
    #[ts(type = "number | null")]
    pub best_sell_cents: Option<Cents>,
    pub best_sell_market: Option<String>,
    #[ts(type = "number | null")]
    pub patient_sell_cents: Option<Cents>,
    pub patient_sell_market: Option<String>,
    #[ts(type = "number | null")]
    pub instant_sell_cents: Option<Cents>,
    pub purchase: Option<Purchase>,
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DepotDay {
    pub day: String,
    #[ts(type = "number")]
    pub wait_cents: Cents,
    #[ts(type = "number")]
    pub instant_cents: Cents,
    #[ts(type = "number | null")]
    pub moved_cents: Option<Cents>,
    pub pieces: u32,
    pub unpriced: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DepotEstimate {
    pub days_ago: u32,
    #[ts(type = "number")]
    pub cents: Cents,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GonePurchase {
    #[ts(type = "number")]
    pub id: i64,
    pub item: CatalogItem,
    pub float_value: Option<f64>,
    pub purchase: Purchase,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Depot {
    pub days: Vec<DepotDay>,
    pub earlier: Vec<DepotEstimate>,
    pub gone: Vec<GonePurchase>,
    #[ts(type = "number | null")]
    pub settled_cents: Option<Cents>,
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
    pub registered: bool,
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
    pub muted: Vec<AlertKind>,
}

impl Default for PlanOptions {
    fn default() -> Self {
        Self {
            max_markets: Some(3),
            instant_only: false,
            confirmed_fees_only: false,
            only_registered: false,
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
            muted: Vec::new(),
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum NoticeKind {
    LocksOpen,
    Bargain,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Notice {
    pub key: String,
    pub kind: NoticeKind,
    pub title: String,
    pub text: String,
    pub item: Option<CatalogItem>,
    #[ts(type = "number")]
    pub at: UnixMs,
    pub seen: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum AlertKind {
    Goal,
    Bargain,
    LocksOpen,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ProfilePicture {
    #[default]
    Steam,
    Skin,
    Photo,
    Initials,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Profile {
    pub name: String,
    pub picture: ProfilePicture,
    pub photo: Option<String>,
    pub favorite: Option<CatalogItem>,
    #[ts(type = "Record<string, number>")]
    pub badges: BTreeMap<String, UnixMs>,
    #[ts(type = "number")]
    pub since: UnixMs,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ProfileDraft {
    pub name: String,
    pub picture: ProfilePicture,
    pub photo: Option<String>,
    pub favorite: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AppState {
    pub is_owner: bool,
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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SkinMatch {
    #[serde(flatten)]
    pub option: LoadoutOption,
    pub score: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LookPick {
    pub name: String,
    #[serde(default)]
    pub float_value: Option<f64>,
    #[serde(default)]
    pub paint_seed: Option<u32>,
    #[serde(default)]
    pub stickers: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LookDraft {
    #[ts(type = "number | null")]
    pub id: Option<i64>,
    pub name: String,
    pub note: Option<String>,
    pub author: Option<String>,
    pub skins: Vec<LookPick>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LookPiece {
    pub item: CatalogItem,
    pub place: String,
    pub float_value: Option<f64>,
    pub paint_seed: Option<u32>,
    pub stickers: Vec<ShownSticker>,
    pub buy: Option<PriceRange>,
    pub owned: bool,
    pub liked: Option<bool>,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Look {
    #[ts(type = "number")]
    pub id: i64,
    pub name: String,
    pub note: Option<String>,
    pub author: Option<String>,
    #[ts(type = "number")]
    pub updated_at: UnixMs,
    #[ts(type = "number | null")]
    pub answered_at: Option<UnixMs>,
    pub liked: Option<bool>,
    pub comment: Option<String>,
    pub pictures: Vec<String>,
    pub pieces: Vec<LookPiece>,
    pub past: Vec<PieceAnswer>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PieceAnswer {
    pub name: String,
    pub liked: Option<bool>,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LookAnswer {
    #[ts(type = "number")]
    pub id: i64,
    #[ts(type = "number")]
    pub updated_at: UnixMs,
    pub liked: Option<bool>,
    pub comment: Option<String>,
    pub pieces: Vec<PieceAnswer>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum SaleAdvice {
    TooFewSales,
    SellNow,
    PriceHigh,
    PriceLow,
    Normal,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SaleSignal {
    pub advice: SaleAdvice,
    pub trend_bps: Option<i32>,
    pub market_trend_bps: Option<i32>,
    #[ts(type = "number | null")]
    pub week_median_cents: Option<Cents>,
    #[ts(type = "number | null")]
    pub month_median_cents: Option<Cents>,
    pub month_sales: u32,
    #[ts(type = "number | null")]
    pub list_cents: Option<Cents>,
    #[ts(type = "number | null")]
    pub instant_cents: Option<Cents>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BidTip {
    pub market_id: String,
    pub market_name: String,
    pub url: String,
    #[ts(type = "number")]
    pub bid_cents: Cents,
    #[ts(type = "number | null")]
    pub bid_usd_cents: Option<Cents>,
    #[ts(type = "number")]
    pub cost_cents: Cents,
    #[ts(type = "number")]
    pub buy_now_cents: Cents,
    pub step_known: bool,
    #[ts(type = "number")]
    pub fetched_at: UnixMs,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum AlternativeKind {
    BetterWear,
    OtherEdition,
    WorseWear,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Alternative {
    pub kind: AlternativeKind,
    pub variant: SkinVariant,
    #[ts(type = "number")]
    pub difference_cents: Cents,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SkinInsight {
    pub item: CatalogItem,
    pub signal: SaleSignal,
    pub bid: Option<BidTip>,
    pub bid_with_balance: Option<BidTip>,
    pub alternatives: Vec<Alternative>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SpecimenQuery {
    pub name: String,
    pub float_value: Option<f64>,
    pub paint_seed: Option<u32>,
    pub stickers: Vec<AppliedSticker>,
    pub ask_sales: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Specimen {
    #[ts(type = "number | null")]
    pub base_cents: Option<Cents>,
    pub sales_known: bool,
    pub sales: u32,
    pub float_factor: Option<f64>,
    #[ts(type = "number | null")]
    pub float_premium_cents: Option<Cents>,
    pub better_float_than: Option<f64>,
    pub fade_percent: Option<f64>,
    pub fade_rarity: Option<f64>,
    #[ts(type = "number")]
    pub stickers_cents: Cents,
    pub stickers_unpriced: u32,
    pub sticker_share: Option<f64>,
    #[ts(type = "number")]
    pub sticker_premium_low_cents: Cents,
    #[ts(type = "number")]
    pub sticker_premium_high_cents: Cents,
    #[ts(type = "number | null")]
    pub value_cents: Option<Cents>,
    pub worth_more: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Bargain {
    pub item: CatalogItem,
    pub offer: Offer,
    #[ts(type = "number")]
    pub reference_cents: Cents,
    pub week_sales: u32,
    #[ts(type = "number | null")]
    pub resale_cents: Option<Cents>,
    pub check_first: bool,
    pub wanted: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SwapSkin {
    pub item: CatalogItem,
    pub quantity: u32,
    #[ts(type = "number")]
    pub credit_cents: Cents,
    #[ts(type = "number")]
    pub loss_cents: Cents,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Swap {
    pub market_id: String,
    pub market_name: String,
    pub url: String,
    pub wanted: CatalogItem,
    pub given: Vec<SwapSkin>,
    #[ts(type = "number")]
    pub need_cents: Cents,
    #[ts(type = "number")]
    pub credit_cents: Cents,
    #[ts(type = "number")]
    pub loss_cents: Cents,
    #[ts(type = "number")]
    pub buy_cents: Cents,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum PriceSource {
    Steam,
    #[default]
    Markets,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ContractPick {
    pub name: String,
    pub float_value: Option<f64>,
    pub owned: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ContractSkin {
    pub item: CatalogItem,
    pub float_value: f64,
    pub float_known: bool,
    #[ts(type = "number | null")]
    pub cost_cents: Option<Cents>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ContractOutcome {
    pub item: CatalogItem,
    pub float_value: f64,
    pub chance: f64,
    #[ts(type = "number | null")]
    pub net_cents: Option<Cents>,
    pub near_border: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Contract {
    pub size: u32,
    pub inputs: Vec<ContractSkin>,
    pub outcomes: Vec<ContractOutcome>,
    #[ts(type = "number | null")]
    pub cost_cents: Option<Cents>,
    #[ts(type = "number | null")]
    pub expected_cents: Option<Cents>,
    pub win_chance: Option<f64>,
    pub other_prices: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BuildPlan {
    pub contract: Contract,
    pub chance: f64,
    #[ts(type = "number")]
    pub cost_per_hit_cents: Cents,
    #[ts(type = "number")]
    pub buy_cents: Cents,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TradeUpDraft {
    #[ts(type = "number | null")]
    pub id: Option<i64>,
    pub name: String,
    pub note: Option<String>,
    #[serde(default)]
    pub by_ai: bool,
    pub picks: Vec<ContractPick>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TradeUp {
    #[ts(type = "number")]
    pub id: i64,
    pub name: String,
    pub note: Option<String>,
    pub by_ai: bool,
    #[ts(type = "number")]
    pub created_at: UnixMs,
    pub picks: Vec<ContractPick>,
    pub contract: Option<Contract>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CaseValue {
    pub item: CatalogItem,
    pub quantity: u32,
    #[ts(type = "number")]
    pub sell_cents: Cents,
    #[ts(type = "number")]
    pub key_cents: Cents,
    #[ts(type = "number")]
    pub contents_cents: Cents,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CaseTier {
    pub color: String,
    pub chance: f64,
    #[ts(type = "number")]
    pub average_cents: Cents,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CaseReturn {
    pub item: CatalogItem,
    pub quantity: u32,
    #[ts(type = "number")]
    pub case_cents: Cents,
    #[ts(type = "number")]
    pub key_cents: Cents,
    #[ts(type = "number")]
    pub sell_cents: Cents,
    #[ts(type = "number")]
    pub contents_cents: Cents,
    pub win_chance: f64,
    pub trend_bps: Option<i32>,
    pub tiers: Vec<CaseTier>,
    pub other_prices: u32,
}

pub type FeeTable = BTreeMap<String, FeeProfile>;
