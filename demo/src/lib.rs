mod analyze;
mod chance;
mod facts;
mod looks;
mod moments;
mod replay;
mod rounds;
mod sight;
mod table;
mod trace;
mod unpack;
mod wasm;
mod weapons;

use std::fmt;
use std::panic::{AssertUnwindSafe, catch_unwind};

use skinwatch_matches::MatchReport;

use sight::Walls;
pub use unpack::unpack_stream;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DemoError {
    Unknown,
    Old,
    Damaged,
    Empty,
}

impl DemoError {
    pub fn code(self) -> &'static str {
        match self {
            Self::Unknown => "demo_unknown",
            Self::Old => "demo_old",
            Self::Damaged => "demo_damaged",
            Self::Empty => "demo_empty",
        }
    }
}

impl fmt::Display for DemoError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Unknown => {
                "Das ist keine CS2-Demo. Nimm eine Datei mit der Endung .dem oder .dem.bz2."
            }
            Self::Old => "Das ist eine Demo aus CS:GO. Skinwatch liest nur Demos aus CS2.",
            Self::Damaged => {
                "Die Demo ist beschädigt oder unvollständig. Lade sie noch einmal herunter."
            }
            Self::Empty => "In dieser Demo ist keine ganze Runde aufgezeichnet.",
        })
    }
}

impl std::error::Error for DemoError {}

pub struct Demo {
    pub report: MatchReport,
    pub replay: Vec<u8>,
}

pub fn unpack(bytes: Vec<u8>) -> Result<Vec<u8>, DemoError> {
    unpack::unpack(bytes)
}

pub fn map_of(bytes: &[u8]) -> Option<String> {
    let head = &bytes[..bytes.len().min(4_096)];
    let start = head
        .windows(3)
        .position(|part| matches!(part, b"de_" | b"cs_" | b"ar_"))?;
    let length = usize::from(*head.get(start.checked_sub(1)?)?);
    let name = std::str::from_utf8(head.get(start..start + length)?).ok()?;
    let is_plain = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_';
    name.bytes().all(is_plain).then(|| name.to_owned())
}

pub fn read(bytes: &[u8], walls: Option<&[u8]>) -> Result<Demo, DemoError> {
    let work = || {
        let table = table::load(bytes)?;
        let walls = walls.and_then(Walls::read);
        let analysis = analyze::analyze(&table, walls.as_ref());
        if analysis.report.rounds.is_empty() {
            return Err(DemoError::Empty);
        }
        let replay = replay::write(&table, &analysis).map_err(|_| DemoError::Damaged)?;
        Ok(Demo {
            report: analysis.report,
            replay,
        })
    };
    catch_unwind(AssertUnwindSafe(work)).unwrap_or(Err(DemoError::Damaged))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_map_ends_where_its_length_says() {
        assert_eq!(
            map_of(b"PBDEMS2\0..*\tde_mirage2\x04game").as_deref(),
            Some("de_mirage")
        );
        assert_eq!(map_of(b"PBDEMS2\0\xffde_dust2"), None);
        assert_eq!(map_of(b"de_dust2"), None);
        assert_eq!(map_of(b""), None);
    }
}
