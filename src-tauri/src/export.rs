use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use chrono::NaiveDate;
use serde_json::Value;

pub fn save(dir: &Path, day: NaiveDate, data: &Value) -> io::Result<PathBuf> {
    let text = format!("{data:#}");
    let mut copy = 1;
    loop {
        let suffix = match copy {
            1 => String::new(),
            _ => format!("-{copy}"),
        };
        let path = dir.join(format!("skinwatch-daten-{day}{suffix}.json"));
        match File::create_new(&path) {
            Ok(mut file) => {
                file.write_all(text.as_bytes()).inspect_err(|_| {
                    let _ = fs::remove_file(&path);
                })?;
                return Ok(path);
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => copy += 1,
            Err(error) => return Err(error),
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use tempfile::TempDir;

    use super::*;

    #[test]
    fn every_export_gets_its_own_file() {
        let dir = TempDir::new().unwrap();
        let day = NaiveDate::from_ymd_opt(2026, 12, 8).unwrap();
        for (number, name) in [
            (1, "skinwatch-daten-2026-12-08.json"),
            (2, "skinwatch-daten-2026-12-08-2.json"),
            (3, "skinwatch-daten-2026-12-08-3.json"),
        ] {
            let saved = save(dir.path(), day, &json!({ "number": number })).unwrap();
            assert_eq!(saved, dir.path().join(name));
        }
        let first = fs::read_to_string(dir.path().join("skinwatch-daten-2026-12-08.json"));
        assert_eq!(first.unwrap(), "{\n  \"number\": 1\n}");
        assert!(save(&dir.path().join("fehlt"), day, &Value::Null).is_err());
    }
}
