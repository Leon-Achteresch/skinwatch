use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::library::{MapFacts, ProMeasure};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Pros {
    pub matches: u32,
    pub players: u32,
    pub events: Vec<String>,
    pub source: String,
    pub measures: Vec<ProMeasure>,
    pub maps: Vec<MapFacts>,
}

impl Pros {
    pub fn measure(&self, id: &str) -> Option<&ProMeasure> {
        self.measures.iter().find(|measure| measure.id == id)
    }

    pub fn map(&self, name: &str) -> Option<&MapFacts> {
        self.maps.iter().find(|map| map.map == name)
    }
}

pub fn pros() -> &'static Pros {
    static PROS: OnceLock<Pros> = OnceLock::new();
    PROS.get_or_init(|| {
        serde_json::from_str(include_str!("pros.json")).unwrap_or_else(|_| Pros {
            matches: 0,
            players: 0,
            events: Vec::new(),
            source: String::new(),
            measures: Vec::new(),
            maps: Vec::new(),
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_built_in_pro_values_are_complete() {
        let pros = pros();
        assert!(pros.matches >= 30);
        assert!(
            pros.maps
                .iter()
                .all(|map| map.rounds > 50 && !map.lineups.is_empty())
        );
        for measure in &pros.measures {
            assert!(measure.low <= measure.middle && measure.middle <= measure.high);
        }
        let known: Vec<_> = pros.measures.iter().map(|measure| &*measure.id).collect();
        for id in crate::training::ids() {
            assert!(known.contains(&id), "{id}");
        }
    }
}
