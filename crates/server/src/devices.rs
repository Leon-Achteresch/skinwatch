use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::{fs, io};

use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use skinwatch_core::types::UnixMs;
use subtle::ConstantTimeEq;

use crate::files::{create_private_dir, write_private};

const FILE: &str = "devices.json";
pub const SESSION_DAYS: i64 = 90;
const SESSION_MS: UnixMs = SESSION_DAYS * 24 * 60 * 60 * 1000;
const TOUCH_MS: UnixMs = 60 * 1000;
const MAX_NAME_LENGTH: usize = 60;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub name: String,
    pub created_at: UnixMs,
    pub last_seen_at: UnixMs,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    #[serde(flatten)]
    device: Device,
    token_sha256: String,
}

pub struct Devices {
    path: PathBuf,
    entries: Vec<Entry>,
}

impl Devices {
    pub fn open(data_dir: &Path, now: UnixMs) -> io::Result<Self> {
        create_private_dir(data_dir)?;
        let path = data_dir.join(FILE);
        let entries = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(error),
        };
        let mut devices = Self { path, entries };
        devices.drop_expired(now);
        Ok(devices)
    }

    pub fn add(&mut self, name: &str, now: UnixMs) -> io::Result<(String, Device)> {
        let token = random_hex::<32>()?;
        let name: String = name
            .trim()
            .chars()
            .filter(|letter| !letter.is_control())
            .take(MAX_NAME_LENGTH)
            .collect();
        let device = Device {
            id: random_hex::<8>()?,
            name: if name.is_empty() {
                "Unbekanntes Gerät".into()
            } else {
                name
            },
            created_at: now,
            last_seen_at: now,
        };
        self.entries.push(Entry {
            device: device.clone(),
            token_sha256: digest(&token),
        });
        if let Err(error) = self.save() {
            self.entries.pop();
            return Err(error);
        }
        Ok((token, device))
    }

    pub fn authenticate(&mut self, token: &str, now: UnixMs) -> Option<Device> {
        self.drop_expired(now);
        let hash = digest(token);
        let entry = self
            .entries
            .iter_mut()
            .find(|entry| bool::from(entry.token_sha256.as_bytes().ct_eq(hash.as_bytes())))?;
        let touch = now - entry.device.last_seen_at >= TOUCH_MS;
        if touch {
            entry.device.last_seen_at = now;
        }
        let device = entry.device.clone();
        if touch {
            let _ = self.save();
        }
        Some(device)
    }

    pub fn contains(&self, id: &str) -> bool {
        self.entries.iter().any(|entry| entry.device.id == id)
    }

    pub fn sign(&self, id: &str, text: &str) -> Option<String> {
        let entry = self.entries.iter().find(|entry| entry.device.id == id)?;
        let mut mac = Hmac::<Sha256>::new_from_slice(entry.token_sha256.as_bytes()).ok()?;
        mac.update(text.as_bytes());
        Some(hex(&mac.finalize().into_bytes()))
    }

    pub fn remove(&mut self, id: &str) -> io::Result<bool> {
        let known = self.contains(id);
        self.entries.retain(|entry| entry.device.id != id);
        self.save()?;
        Ok(known)
    }

    pub fn list(&mut self, now: UnixMs) -> Vec<Device> {
        self.drop_expired(now);
        self.entries
            .iter()
            .map(|entry| entry.device.clone())
            .collect()
    }

    fn drop_expired(&mut self, now: UnixMs) {
        self.entries
            .retain(|entry| now - entry.device.last_seen_at < SESSION_MS);
    }

    fn save(&self) -> io::Result<()> {
        write_private(&self.path, &serde_json::to_vec(&self.entries)?)
    }
}

pub fn random_hex<const N: usize>() -> io::Result<String> {
    let mut bytes = [0_u8; N];
    getrandom::fill(&mut bytes)?;
    Ok(hex(&bytes))
}

fn digest(token: &str) -> String {
    hex(&Sha256::digest(token))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().fold(String::new(), |mut text, byte| {
        let _ = write!(text, "{byte:02x}");
        text
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn use_extends_the_session_and_ninety_idle_days_end_it() {
        let dir = tempfile::tempdir().unwrap();
        let mut devices = Devices::open(dir.path(), 0).unwrap();
        let (token, _) = devices.add("Handy", 0).unwrap();
        assert!(devices.authenticate(&token, SESSION_MS - 1).is_some());
        let mut reopened = Devices::open(dir.path(), SESSION_MS + 1).unwrap();
        assert!(reopened.authenticate(&token, 2 * SESSION_MS - 2).is_some());
        assert!(reopened.authenticate(&token, 4 * SESSION_MS).is_none());
        assert!(reopened.list(4 * SESSION_MS).is_empty());
    }

    #[test]
    fn file_holds_only_the_hash_and_is_private() {
        let dir = tempfile::tempdir().unwrap();
        let mut devices = Devices::open(&dir.path().join("neu"), 0).unwrap();
        let (token, device) = devices.add("  Mein\n\u{7}Handy ", 0).unwrap();
        assert_eq!(device.name, "MeinHandy");
        assert_eq!(token.len(), 64);
        let path = dir.path().join("neu").join(FILE);
        let text = fs::read_to_string(&path).unwrap();
        assert!(!text.contains(&token));
        assert!(text.contains(&digest(&token)));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
            assert_eq!(
                fs::metadata(path.parent().unwrap())
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o700
            );
        }
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn hash_matches_the_published_sha256_vector() {
        assert_eq!(
            digest("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn broken_file_means_signing_in_again() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(FILE), "{kaputt").unwrap();
        assert!(Devices::open(dir.path(), 0).unwrap().list(0).is_empty());
    }
}
