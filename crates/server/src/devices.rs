use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::time::Instant;
use std::{fs, io};

use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use skinwatch_core::types::UnixMs;
use subtle::ConstantTimeEq;

use crate::files::{create_private_dir, write_private};
use crate::push::Target;

const FILE: &str = "devices.json";
pub const SESSION_DAYS: i64 = 90;
const SESSION_MS: UnixMs = SESSION_DAYS * 24 * 60 * 60 * 1000;
const TOUCH_MS: UnixMs = 60 * 1000;
const MAX_NAME_LENGTH: usize = 60;
const MOST_PER_GUEST: usize = 20;
const GUEST: &str = "guest-";
const AI: &str = "ai-";
const AI_TOKEN: &str = "skinwatch_";
pub const MOST_AI: usize = 5;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub email: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub name: String,
    pub created_at: UnixMs,
    pub last_seen_at: UnixMs,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<Account>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub ai: bool,
}

impl Device {
    pub fn guest(&self) -> Option<&str> {
        self.account.as_ref().map(|account| &*account.id)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    #[serde(flatten)]
    device: Device,
    token_sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    push: Option<Target>,
}

pub struct Devices {
    path: PathBuf,
    entries: Vec<Entry>,
    changed: HashMap<Option<String>, Instant>,
}

impl Devices {
    pub fn open(data_dir: &Path, now: UnixMs) -> io::Result<Self> {
        create_private_dir(data_dir)?;
        let path = data_dir.join(FILE);
        let mut entries: Vec<Entry> = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(error),
        };
        entries.retain(|entry| {
            entry.device.account.is_some() == entry.token_sha256.starts_with(GUEST)
        });
        for entry in &mut entries {
            let kind = entry.token_sha256.trim_start_matches(GUEST);
            entry.device.ai = kind.starts_with(AI);
        }
        let mut devices = Self {
            path,
            entries,
            changed: HashMap::new(),
        };
        devices.drop_expired(now);
        Ok(devices)
    }

    pub fn add(
        &mut self,
        name: &str,
        account: Option<Account>,
        now: UnixMs,
    ) -> io::Result<(String, Device)> {
        self.make_room(account.as_ref().map(|account| &*account.id));
        self.insert(name, account, false, random_hex::<32>()?, now)
    }

    pub fn add_ai(
        &mut self,
        name: &str,
        account: Option<Account>,
        now: UnixMs,
    ) -> io::Result<Option<(String, Device)>> {
        let guest = account.as_ref().map(|account| &*account.id);
        let devices = self.entries.iter().map(|entry| &entry.device);
        let known = devices.filter(|device| device.ai && device.guest() == guest);
        if known.count() >= MOST_AI {
            return Ok(None);
        }
        let token = format!("{AI_TOKEN}{}", random_hex::<32>()?);
        self.insert(name, account, true, token, now).map(Some)
    }

    fn insert(
        &mut self,
        name: &str,
        account: Option<Account>,
        ai: bool,
        token: String,
        now: UnixMs,
    ) -> io::Result<(String, Device)> {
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
            account,
            ai,
        };
        let guest = if device.account.is_some() { GUEST } else { "" };
        let kind = if ai { AI } else { "" };
        self.entries.push(Entry {
            device: device.clone(),
            token_sha256: format!("{guest}{kind}{}", digest(&token)),
            push: None,
        });
        if let Err(error) = self.save() {
            self.entries.pop();
            return Err(error);
        }
        Ok((token, device))
    }

    fn make_room(&mut self, guest: Option<&str>) {
        if guest.is_none() {
            return;
        }
        let same = |entry: &&Entry| !entry.device.ai && entry.device.guest() == guest;
        let known = self.entries.iter().filter(same);
        if known.clone().count() < MOST_PER_GUEST {
            return;
        }
        let oldest = known.min_by_key(|entry| entry.device.last_seen_at);
        if let Some(id) = oldest.map(|entry| entry.device.id.clone()) {
            self.entries.retain(|entry| entry.device.id != id);
        }
    }

    pub fn authenticate(&mut self, token: &str, now: UnixMs) -> Option<Device> {
        self.recognize(token, false, now)
    }

    pub fn authenticate_ai(&mut self, token: &str, now: UnixMs) -> Option<Device> {
        self.recognize(token, true, now)
    }

    fn recognize(&mut self, token: &str, ai: bool, now: UnixMs) -> Option<Device> {
        self.drop_expired(now);
        let kind = if ai { AI } else { "" };
        let hash = format!("{kind}{}", digest(token));
        let mut entries = self
            .entries
            .iter_mut()
            .filter(|entry| entry.device.ai == ai);
        let entry = entries.find(|entry| {
            let known = entry.token_sha256.trim_start_matches(GUEST);
            known.as_bytes().ct_eq(hash.as_bytes()).into()
        })?;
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

    fn find(&self, id: &str) -> Option<&Entry> {
        self.entries.iter().find(|entry| entry.device.id == id)
    }

    pub fn get(&self, id: &str) -> Option<&Device> {
        self.find(id).map(|entry| &entry.device)
    }

    pub fn has(&self, guest: Option<&str>) -> bool {
        let mut devices = self.entries.iter().map(|entry| &entry.device);
        devices.any(|device| device.guest() == guest)
    }

    pub fn sign(&self, id: &str, text: &str) -> Option<String> {
        let entry = self.find(id)?;
        let mut mac = Hmac::<Sha256>::new_from_slice(entry.token_sha256.as_bytes()).ok()?;
        mac.update(text.as_bytes());
        Some(hex(&mac.finalize().into_bytes()))
    }

    pub fn target(&self, id: &str) -> Option<&Target> {
        self.find(id)?.push.as_ref()
    }

    pub fn targets(&mut self, guest: Option<&str>, now: UnixMs) -> Vec<Target> {
        self.drop_expired(now);
        let own = self
            .entries
            .iter()
            .filter(|entry| entry.device.guest() == guest);
        own.filter_map(|entry| entry.push.clone()).collect()
    }

    pub fn set_target(&mut self, id: &str, target: Option<Target>) -> io::Result<()> {
        if let Some(target) = &target {
            self.drop_targets(|known| known.endpoint == target.endpoint);
        }
        if let Some(entry) = self.entries.iter_mut().find(|entry| entry.device.id == id) {
            entry.push = target;
        }
        self.save()
    }

    pub fn forget_targets(&mut self, is_gone: impl Fn(&Target) -> bool) -> io::Result<()> {
        if self.drop_targets(is_gone) {
            self.save()?;
        }
        Ok(())
    }

    fn drop_targets(&mut self, is_gone: impl Fn(&Target) -> bool) -> bool {
        let known = self.entries.iter_mut().map(|entry| &mut entry.push);
        let gone = known.filter_map(|target| target.take_if(|target| is_gone(target)));
        gone.count() > 0
    }

    pub fn remove(&mut self, id: &str) -> io::Result<()> {
        self.entries.retain(|entry| entry.device.id != id);
        self.save()
    }

    pub fn sign_out(&mut self, guest: Option<&str>, except: Option<&str>) -> io::Result<()> {
        self.changed
            .insert(guest.map(str::to_owned), Instant::now());
        self.entries.retain(|entry| {
            entry.device.guest() != guest || except == Some(entry.device.id.as_str())
        });
        self.save()
    }

    pub fn has_changed(&self, guest: Option<&str>, since: Instant) -> bool {
        let last = self.changed.get(&guest.map(str::to_owned));
        last.is_some_and(|last| *last > since)
    }

    pub fn rename(&mut self, guest: &str, email: &str) -> io::Result<()> {
        self.changed.insert(Some(guest.into()), Instant::now());
        let entries = self.entries.iter_mut();
        let accounts = entries.filter_map(|entry| entry.device.account.as_mut());
        for account in accounts.filter(|account| account.id == guest) {
            account.email = email.into();
        }
        self.save()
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

pub fn digest(token: &str) -> String {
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
        let (token, _) = devices.add("Handy", None, 0).unwrap();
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
        let (token, device) = devices.add("  Mein\n\u{7}Handy ", None, 0).unwrap();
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
    fn an_ai_key_opens_no_session_and_a_session_is_no_ai_key() {
        let dir = tempfile::tempdir().unwrap();
        let mut devices = Devices::open(dir.path(), 0).unwrap();
        let (session, _) = devices.add("Mac", guest("anna"), 0).unwrap();
        let (key, device) = devices.add_ai("Claude", guest("anna"), 0).unwrap().unwrap();
        assert!(key.starts_with(AI_TOKEN) && device.ai);
        let mut reopened = Devices::open(dir.path(), 1).unwrap();
        assert_eq!(reopened.authenticate(&key, 1), None);
        assert_eq!(reopened.authenticate_ai(&session, 1), None);
        let known = reopened.authenticate_ai(&key, 1).unwrap();
        assert_eq!((known.id, known.account), (device.id, guest("anna")));

        let file = dir.path().join(FILE);
        let mut stored: serde_json::Value =
            serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        for entry in stored.as_array_mut().unwrap() {
            entry.as_object_mut().unwrap().remove("ai");
        }
        fs::write(&file, stored.to_string()).unwrap();
        let mut after_an_older_server = Devices::open(dir.path(), 1).unwrap();
        assert!(after_an_older_server.authenticate_ai(&key, 1).unwrap().ai);
        assert!(!after_an_older_server.authenticate(&session, 1).unwrap().ai);

        for _ in 1..MOST_AI {
            assert!(devices.add_ai("Codex", guest("anna"), 0).unwrap().is_some());
        }
        assert!(devices.add_ai("Codex", guest("anna"), 0).unwrap().is_none());
        assert!(devices.add_ai("Codex", None, 0).unwrap().is_some());
        for now in 1..=20 {
            devices.add("Handy", guest("anna"), now).unwrap();
        }
        assert!(devices.authenticate_ai(&key, 21).is_some());
        devices.sign_out(Some("anna"), None).unwrap();
        assert_eq!(devices.authenticate_ai(&key, 21), None);
    }

    fn guest(id: &str) -> Option<Account> {
        Some(Account {
            id: id.into(),
            email: format!("{id}@example.org"),
        })
    }

    #[test]
    fn a_guest_stays_a_guest_and_an_older_server_does_not_know_the_token() {
        let dir = tempfile::tempdir().unwrap();
        let mut devices = Devices::open(dir.path(), 0).unwrap();
        let (own, _) = devices.add("Mac", None, 0).unwrap();
        let (token, _) = devices.add("Handy", guest("anna"), 0).unwrap();
        let mut reopened = Devices::open(dir.path(), 1).unwrap();
        assert_eq!(reopened.authenticate(&own, 1).unwrap().account, None);
        let known = reopened.authenticate(&token, 1).unwrap();
        assert_eq!(known.account, guest("anna"));

        let path = dir.path().join(FILE);
        let mut kept: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_ne!(kept[1]["tokenSha256"], digest(&token));
        kept[1].as_object_mut().unwrap().remove("account");
        fs::write(&path, kept.to_string()).unwrap();
        let mut reopened = Devices::open(dir.path(), 2).unwrap();
        assert_eq!(reopened.authenticate(&token, 2), None);
        assert_eq!(reopened.list(2).len(), 1);
    }

    #[test]
    fn a_guest_keeps_only_the_newest_devices() {
        let dir = tempfile::tempdir().unwrap();
        let mut devices = Devices::open(dir.path(), 0).unwrap();
        let (own, _) = devices.add("Mac", None, 0).unwrap();
        let (other, _) = devices.add("Handy", guest("ben"), 0).unwrap();
        let (first, _) = devices.add("Handy", guest("anna"), 0).unwrap();
        let mut newer = Vec::new();
        for now in 1..=20 {
            newer.push(devices.add("Handy", guest("anna"), now).unwrap().0);
        }
        assert_eq!(devices.authenticate(&first, 21), None);
        for token in newer.iter().chain([&own, &other]) {
            assert!(devices.authenticate(token, 21).is_some());
        }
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
