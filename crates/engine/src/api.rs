use std::sync::Arc;

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use skinwatch_core::types::PriceSource;

use crate::{Engine, EngineError, EngineEvent};

pub const COMMANDS: &[&str] = &[
    "get_state",
    "refresh_prices",
    "search_items",
    "search_skins",
    "get_skin",
    "worn_skins",
    "open_item",
    "compare_item",
    "item_history",
    "list_entries",
    "add_entry",
    "update_entry",
    "remove_entry",
    "compute_plan",
    "list_loadouts",
    "save_loadout",
    "build_loadout",
    "remove_loadout",
    "loadout_options",
    "get_inventory",
    "refresh_inventory",
    "import_inventory",
    "steam_begin_login",
    "steam_await_login",
    "steam_cancel_login",
    "steam_set_profile",
    "steam_logout",
    "set_market_enabled",
    "set_market_registered",
    "set_market_key",
    "set_market_fees",
    "update_settings",
    "list_alerts",
    "mark_alerts_seen",
    "check_url",
    "inventory_page_url",
    "get_widget",
    "price_demand",
    "import_account",
    "skin_insights",
    "list_bargains",
    "swap_options",
    "check_contract",
    "build_plan",
    "list_trade_ups",
    "save_trade_up",
    "remove_trade_up",
    "find_trade_ups",
    "list_looks",
    "save_look",
    "answer_look",
    "remove_look",
    "save_look_picture",
    "look_picture",
    "match_skins",
    "one_site_deals",
    "case_values",
    "list_cases",
    "specimen",
    "float_offers",
    "float_sales",
    "get_depot",
    "set_purchase",
    "settle_purchase",
    "list_matches",
    "save_match",
    "get_match",
    "get_replay",
    "remove_match",
    "set_match_player",
    "get_training",
    "save_match_review",
    "study_map",
    "pro_values",
    "match_knowledge",
    "list_notices",
    "get_profile",
    "save_profile",
    "earn_badges",
    "export_account",
];

fn arg<T: DeserializeOwned>(args: &mut Value, name: &str) -> Result<T, EngineError> {
    args.get_mut(name)
        .map(Value::take)
        .and_then(|value| serde_json::from_value(value).ok())
        .ok_or_else(|| EngineError::invalid("Die Angaben passen nicht zu diesem Befehl."))
}

fn source(args: &mut Value) -> Result<PriceSource, EngineError> {
    match args.get("prices") {
        None | Some(Value::Null) => Ok(PriceSource::default()),
        Some(_) => arg(args, "prices"),
    }
}

fn reply(value: impl Serialize) -> Result<Value, EngineError> {
    serde_json::to_value(value).map_err(|_| EngineError::internal())
}

impl Engine {
    pub async fn dispatch(
        self: &Arc<Self>,
        command: &str,
        mut args: Value,
    ) -> Result<Value, EngineError> {
        let args = &mut args;
        match command {
            "get_state" => reply(self.get_state().await?),
            "refresh_prices" => reply(self.refresh_prices().await?),
            "search_items" => {
                let query: String = arg(args, "query")?;
                reply(self.search_items(&query, arg(args, "limit")?).await?)
            }
            "search_skins" => {
                let query: String = arg(args, "query")?;
                reply(self.search_skins(&query, arg(args, "limit")?).await?)
            }
            "get_skin" => {
                let name: String = arg(args, "name")?;
                reply(self.get_skin(&name).await?)
            }
            "worn_skins" => {
                let skins: Vec<_> = arg(args, "skins")?;
                reply(self.worn_skins(&skins))
            }
            "open_item" => {
                let name: String = arg(args, "name")?;
                reply(self.open_item(&name).await?)
            }
            "compare_item" => {
                let name: String = arg(args, "name")?;
                let quantity = match args.get("quantity") {
                    Some(_) => arg(args, "quantity")?,
                    None => 1,
                };
                reply(self.compare_item(&name, quantity).await?)
            }
            "item_history" => {
                let name: String = arg(args, "name")?;
                reply(self.item_history(&name, arg(args, "days")?).await?)
            }
            "list_entries" => reply(self.list_entries().await?),
            "add_entry" => reply(self.add_entry(arg(args, "entry")?).await?),
            "update_entry" => reply(self.update_entry(arg(args, "entry")?).await?),
            "remove_entry" => reply(self.remove_entry(arg(args, "id")?).await?),
            "compute_plan" => reply(self.compute_plan(arg(args, "options")?).await?),
            "list_loadouts" => reply(self.list_loadouts().await?),
            "save_loadout" => reply(self.save_loadout(arg(args, "loadout")?).await?),
            "build_loadout" => reply(self.build_loadout(arg(args, "wish")?).await?),
            "remove_loadout" => reply(self.remove_loadout(arg(args, "id")?).await?),
            "loadout_options" => {
                let weapon = arg(args, "weapon")?;
                reply(self.loadout_options(arg(args, "group")?, weapon).await?)
            }
            "get_inventory" => reply(self.get_inventory().await?),
            "refresh_inventory" => reply(self.refresh_inventory().await?),
            "import_inventory" => {
                let json: String = arg(args, "json")?;
                let complete = match args.get("complete") {
                    Some(_) => arg(args, "complete")?,
                    None => false,
                };
                reply(self.import_inventory(&json, complete).await?)
            }
            "steam_begin_login" => {
                let return_url: String = arg(args, "returnUrl")?;
                reply(self.steam_begin_login(&return_url).await?)
            }
            "steam_await_login" => {
                let id: String = arg(args, "id")?;
                reply(self.steam_await_login(&id).await?)
            }
            "steam_finish_login" => {
                let query: String = arg(args, "query")?;
                reply(self.steam_finish_login(&query).await?)
            }
            "steam_cancel_login" => reply(self.steam_cancel_login().await?),
            "steam_set_profile" => {
                let input: String = arg(args, "input")?;
                reply(self.steam_set_profile(&input).await?)
            }
            "steam_logout" => reply(self.steam_logout().await?),
            "set_market_enabled" => {
                let id: String = arg(args, "id")?;
                reply(self.set_market_enabled(&id, arg(args, "enabled")?).await?)
            }
            "set_market_registered" => {
                let id: String = arg(args, "id")?;
                let registered = arg(args, "registered")?;
                reply(self.set_market_registered(&id, registered).await?)
            }
            "set_market_key" => {
                let id: String = arg(args, "id")?;
                reply(self.set_market_key(&id, arg(args, "key")?).await?)
            }
            "set_market_fees" => {
                let id: String = arg(args, "id")?;
                reply(self.set_market_fees(&id, arg(args, "fees")?).await?)
            }
            "update_settings" => reply(self.update_settings(arg(args, "settings")?).await?),
            "list_alerts" => reply(self.list_alerts().await?),
            "mark_alerts_seen" => reply(self.mark_alerts_seen().await?),
            "list_notices" => reply(self.list_notices().await?),
            "get_profile" => reply(self.get_profile().await?),
            "save_profile" => reply(self.save_profile(arg(args, "profile")?).await?),
            "earn_badges" => reply(self.earn_badges(arg(args, "ids")?).await?),
            "get_depot" => reply(self.get_depot().await?),
            "set_purchase" => {
                let asset_id: String = arg(args, "assetId")?;
                reply(self.set_purchase(asset_id, arg(args, "purchase")?).await?)
            }
            "settle_purchase" => {
                let id: i64 = arg(args, "id")?;
                reply(self.settle_purchase(id, arg(args, "soldCents")?).await?)
            }
            "check_url" => {
                let url: String = arg(args, "url")?;
                reply(self.check_url(&url)?.as_str())
            }
            "inventory_page_url" => reply(self.inventory_page_url()?.as_str()),
            "get_widget" => reply(self.widget_snapshot().await?),
            "price_demand" => {
                self.only_owner()?;
                reply(self.price_demand())
            }
            "export_account" => reply(self.export_account().await?),
            "import_account" => reply(self.import_account(arg(args, "data")?).await?),
            "skin_insights" => reply(self.skin_insights(arg(args, "names")?).await?),
            "list_bargains" => reply(self.list_bargains().await?),
            "swap_options" => reply(self.swap_options().await?),
            "check_contract" => {
                let source = source(args)?;
                reply(self.check_contract(arg(args, "picks")?, source).await?)
            }
            "build_plan" => reply(self.build_plan(arg(args, "name")?).await?),
            "list_trade_ups" => reply(self.list_trade_ups(source(args)?).await?),
            "save_trade_up" => {
                let source = source(args)?;
                reply(self.save_trade_up(arg(args, "tradeUp")?, source).await?)
            }
            "remove_trade_up" => reply(self.remove_trade_up(arg(args, "id")?).await?),
            "find_trade_ups" => {
                let source = source(args)?;
                let most = arg(args, "maxCostCents")?;
                reply(self.find_trade_ups(most, source).await?)
            }
            "list_looks" => reply(self.list_looks().await?),
            "save_look" => reply(self.save_look(arg(args, "look")?).await?),
            "answer_look" => reply(self.answer_look(arg(args, "answer")?).await?),
            "remove_look" => reply(self.remove_look(arg(args, "id")?).await?),
            "save_look_picture" => {
                let (id, weapon) = (arg(args, "id")?, arg(args, "weapon")?);
                let picture = arg(args, "picture")?;
                let version = arg(args, "version")?;
                reply(self.save_look_picture(id, version, weapon, picture).await?)
            }
            "look_picture" => {
                let id = arg(args, "id")?;
                reply(self.look_picture(id, arg(args, "weapon")?).await?)
            }
            "match_skins" => reply(self.match_skins(arg(args, "wish")?).await?),
            "one_site_deals" => {
                let (buy, sell) = (arg(args, "buy")?, arg(args, "sell")?);
                let instant_only = arg(args, "instantOnly")?;
                reply(self.one_site_deals(buy, sell, instant_only).await?)
            }
            "case_values" => reply(self.case_values().await?),
            "list_cases" => reply(self.list_cases(source(args)?).await?),
            "specimen" => reply(self.specimen(arg(args, "query")?).await?),
            "float_offers" => reply(self.float_offers(arg(args, "query")?).await?),
            "float_sales" => {
                let name: String = arg(args, "name")?;
                reply(self.float_sales(&name).await?)
            }
            "list_matches" => reply(self.list_matches().await?),
            "save_match" => reply(self.save_match(arg(args, "match")?).await?),
            "get_match" => {
                let id: String = arg(args, "id")?;
                reply(self.get_match(&id).await?)
            }
            "get_replay" => {
                let id: String = arg(args, "id")?;
                reply(self.get_replay(&id).await?)
            }
            "remove_match" => {
                let id: String = arg(args, "id")?;
                reply(self.remove_match(&id).await?)
            }
            "set_match_player" => {
                let id: String = arg(args, "id")?;
                reply(self.set_match_player(&id, arg(args, "player")?).await?)
            }
            "get_training" => {
                let map = match args.get("map") {
                    Some(_) => arg(args, "map")?,
                    None => None,
                };
                reply(self.get_training(map).await?)
            }
            "save_match_review" => {
                let id: String = arg(args, "id")?;
                reply(self.save_match_review(&id, arg(args, "review")?).await?)
            }
            "study_map" => reply(self.study_map(arg(args, "map")?).await?),
            "pro_values" => reply(self.pro_values()),
            "match_knowledge" => reply(self.match_knowledge()),
            _ => Err(EngineError::new(
                "unsupported",
                "Das geht nur in der Desktop-App.",
            )),
        }
    }
}

impl EngineEvent {
    pub fn name(&self) -> Option<&'static str> {
        match self {
            Self::StateChanged(_) => Some("state-changed"),
            Self::PricesUpdated => Some("prices-updated"),
            Self::InventoryUpdated => Some("inventory-updated"),
            Self::EntriesUpdated => Some("entries-updated"),
            Self::LoadoutsUpdated => Some("loadouts-updated"),
            Self::ProfileUpdated => Some("profile-updated"),
            Self::TradeUpsUpdated => Some("trade-ups-updated"),
            Self::LooksUpdated => Some("looks-updated"),
            Self::MatchesUpdated => Some("matches-updated"),
            Self::Alert(_) => Some("alert"),
            Self::Notice(_) => Some("notice"),
            Self::Widget(_) => Some("widget"),
        }
    }

    pub fn payload(&self) -> Value {
        match self {
            Self::StateChanged(state) => reply(state),
            Self::Alert(alert) => reply(alert),
            Self::Notice(notice) => reply(notice),
            Self::Widget(snapshot) => reply(snapshot),
            Self::PricesUpdated
            | Self::InventoryUpdated
            | Self::EntriesUpdated
            | Self::LoadoutsUpdated
            | Self::ProfileUpdated
            | Self::TradeUpsUpdated
            | Self::LooksUpdated
            | Self::MatchesUpdated => Ok(Value::Null),
        }
        .unwrap_or_default()
    }
}
