use std::collections::HashSet;

use skinwatch_markets::SharedMarket;
use url::Url;

use crate::EngineError;

const EXAMPLE_ITEM: &str = "AK-47 | Redline (Field-Tested)";
const STEAM: [&str; 2] = [
    "https://steamcommunity.com",
    "https://help.steampowered.com",
];
const PROJECT: &str = "https://github.com/Leon-Achteresch/skinwatch";

pub fn known_hosts(markets: &[SharedMarket]) -> HashSet<String> {
    let links = markets.iter().flat_map(|market| {
        let info = market.info();
        [
            Some(info.homepage),
            Some(market.item_url(EXAMPLE_ITEM)),
            info.key_url,
            market.fees().source_url,
        ]
    });
    links
        .flatten()
        .chain(STEAM.map(str::to_owned))
        .filter_map(|link| Some(Url::parse(&link).ok()?.host_str()?.to_owned()))
        .collect()
}

fn is_project_page(url: &Url) -> bool {
    let page = url.as_str().strip_prefix(PROJECT);
    page.is_some_and(|page| page.is_empty() || page.starts_with(['/', '?', '#']))
}

pub fn check(hosts: &HashSet<String>, link: &str) -> Result<Url, EngineError> {
    Url::parse(link)
        .ok()
        .filter(|url| {
            let is_known = url.scheme() == "https"
                && url.username().is_empty()
                && url.password().is_none()
                && url.port().is_none()
                && url.host_str().is_some_and(|host| hosts.contains(host));
            is_known || is_project_page(url)
        })
        .ok_or_else(|| EngineError::invalid("Dieser Link gehört zu keiner bekannten Seite."))
}
