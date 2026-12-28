use std::path::{Path, PathBuf};
use std::{fs, io};

use serde::{Deserialize, Serialize};
use skinwatch_engine::EngineError;

use crate::files::write_private;

const FILE: &str = "legal.json";
const LONGEST_TEXT: usize = 4_000;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Legal {
    pub operator: String,
    pub hosting: String,
}

pub struct LegalTexts {
    path: PathBuf,
    legal: Legal,
}

impl LegalTexts {
    pub fn open(data_dir: &Path) -> io::Result<Self> {
        let path = data_dir.join(FILE);
        let legal = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Legal::default(),
            Err(error) => return Err(error),
        };
        Ok(Self { path, legal })
    }

    pub fn get(&self) -> &Legal {
        &self.legal
    }

    pub fn save(&mut self, legal: Legal) -> Result<&Legal, EngineError> {
        let is_long = |text: &str| text.chars().count() > LONGEST_TEXT;
        if is_long(&legal.operator) || is_long(&legal.hosting) {
            return Err(EngineError::new(
                "invalid_input",
                "Jeder Text darf höchstens 4.000 Zeichen lang sein.",
            ));
        }
        serde_json::to_vec(&legal)
            .map_err(io::Error::from)
            .and_then(|bytes| write_private(&self.path, &bytes))
            .map_err(|_| {
                EngineError::new(
                    "storage",
                    "Die Angaben konnten auf dem Server nicht gespeichert werden.",
                )
            })?;
        self.legal = legal;
        Ok(&self.legal)
    }
}
