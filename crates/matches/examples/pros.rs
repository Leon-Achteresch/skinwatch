use std::collections::BTreeMap;
use std::error::Error;
use std::fs;

use skinwatch_matches::{MatchReport, Pros, benchmark, map_facts};

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [target, events, source, files @ ..] = &args[..] else {
        return Err("pros ZIEL.json TURNIERE QUELLE BERICHT.json...".into());
    };
    let mut reports = Vec::new();
    for file in files {
        reports.push(serde_json::from_slice::<MatchReport>(&fs::read(file)?)?);
    }
    let mut maps: BTreeMap<&str, Vec<&MatchReport>> = BTreeMap::new();
    for report in &reports {
        maps.entry(&report.map).or_default().push(report);
    }
    let pros = Pros {
        matches: reports.len() as u32,
        players: reports
            .iter()
            .map(|report| report.players.len() as u32)
            .sum(),
        events: events.split('|').map(str::to_owned).collect(),
        source: source.clone(),
        measures: benchmark(&reports),
        maps: maps
            .iter()
            .map(|(map, reports)| map_facts(map, reports))
            .collect(),
    };
    fs::write(target, serde_json::to_vec(&pros)?)?;
    Ok(())
}
