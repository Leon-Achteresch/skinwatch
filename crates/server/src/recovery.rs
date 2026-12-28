use std::path::{Path, PathBuf};
use std::{fs, io};

use serde::{Deserialize, Serialize};
use skinwatch_core::types::UnixMs;
use subtle::ConstantTimeEq;

use crate::devices::{Account, digest};
use crate::files::write_private;

const FILE: &str = "recovery.json";
const LETTERS: [u8; 32] = *b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const GROUPS: usize = 4;
const GROUP: usize = 4;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    account: Account,
    code_sha256: String,
    created_at: UnixMs,
}

pub struct Recovery {
    path: PathBuf,
    entries: Vec<Entry>,
}

fn plain(code: &str) -> String {
    let letters = code.chars().filter(char::is_ascii_alphanumeric);
    letters.collect::<String>().to_ascii_uppercase()
}

impl Recovery {
    pub fn open(data_dir: &Path) -> io::Result<Self> {
        let path = data_dir.join(FILE);
        let entries = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(error),
        };
        Ok(Self { path, entries })
    }

    pub fn create(&mut self, account: Account, now: UnixMs) -> io::Result<String> {
        let mut letters = [0; GROUPS * GROUP];
        getrandom::fill(&mut letters)?;
        let letters = letters.map(|byte| LETTERS[usize::from(byte) % LETTERS.len()]);
        let groups = letters.chunks(GROUP).map(String::from_utf8_lossy);
        let code = groups.collect::<Vec<_>>().join("-");
        let mut entries = self.entries.clone();
        entries.retain(|entry| entry.account.id != account.id);
        entries.push(Entry {
            account,
            code_sha256: digest(&plain(&code)),
            created_at: now,
        });
        self.save(&entries)?;
        self.entries = entries;
        Ok(code)
    }

    pub fn find(&self, email: &str, code: &str) -> Option<Account> {
        let hash = digest(&plain(code));
        let mut entries = self.entries.iter();
        let entry = entries.find(|entry| {
            let fits = entry.code_sha256.as_bytes().ct_eq(hash.as_bytes());
            fits.into() && entry.account.email.eq_ignore_ascii_case(email.trim())
        });
        entry.map(|entry| entry.account.clone())
    }

    pub fn created_at(&self, is_own: impl Fn(&Account) -> bool) -> Option<UnixMs> {
        let mut entries = self.entries.iter();
        let own = entries.find(|entry| is_own(&entry.account));
        own.map(|entry| entry.created_at)
    }

    pub fn rename(&mut self, id: &str, email: &str) -> io::Result<()> {
        let mut entries = self.entries.iter_mut();
        let Some(entry) = entries.find(|entry| entry.account.id == id) else {
            return Ok(());
        };
        entry.account.email = email.into();
        self.save(&self.entries)
    }

    pub fn remove(&mut self, id: &str) -> io::Result<()> {
        self.entries.retain(|entry| entry.account.id != id);
        self.save(&self.entries)
    }

    fn save(&self, entries: &[Entry]) -> io::Result<()> {
        write_private(&self.path, &serde_json::to_vec(entries)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(name: &str) -> Account {
        Account {
            id: format!("id-{name}"),
            email: format!("{name}@example.org"),
        }
    }

    #[test]
    fn a_code_is_easy_to_type_and_lies_only_as_a_hash_in_a_private_file() {
        let dir = tempfile::tempdir().unwrap();
        let mut recovery = Recovery::open(dir.path()).unwrap();
        let code = recovery.create(account("anna"), 5).unwrap();
        let groups: Vec<_> = code.split('-').collect();
        assert_eq!(
            groups.iter().map(|group| group.len()).collect::<Vec<_>>(),
            [4; 4]
        );
        let bare = code.replace('-', "");
        assert!(bare.bytes().all(|letter| LETTERS.contains(&letter)));
        assert!(!bare.contains(['I', 'O', '0', '1']));

        let path = dir.path().join(FILE);
        let text = fs::read_to_string(&path).unwrap();
        assert!(!text.contains(&code) && !text.contains(&bare));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }

        let recovery = Recovery::open(dir.path()).unwrap();
        let sloppy = format!(" {} ", code.to_ascii_lowercase().replace('-', " "));
        for typed in [&code, &bare, &sloppy] {
            assert_eq!(
                recovery.find(" Anna@Example.org ", typed),
                Some(account("anna"))
            );
        }
        for (email, typed) in [
            ("ben@example.org", &*code),
            ("", &code),
            ("anna@example.org", ""),
            ("anna@example.org", &code[..18]),
            ("anna@example.org", &format!("{code}A")),
        ] {
            assert_eq!(recovery.find(email, typed), None, "{email} {typed}");
        }
        assert_eq!(recovery.created_at(|known| known.id == "id-anna"), Some(5));
        assert_eq!(recovery.created_at(|known| known.id == "id-ben"), None);
    }

    #[test]
    fn every_account_has_one_code_that_follows_its_address() {
        let dir = tempfile::tempdir().unwrap();
        let mut recovery = Recovery::open(dir.path()).unwrap();
        let first = recovery.create(account("anna"), 1).unwrap();
        let other = recovery.create(account("ben"), 2).unwrap();
        let second = recovery.create(account("anna"), 3).unwrap();
        assert_eq!(recovery.find("anna@example.org", &first), None);
        assert_eq!(
            recovery.find("ben@example.org", &other),
            Some(account("ben"))
        );

        recovery.rename("id-anna", "neu@example.org").unwrap();
        recovery.rename("id-niemand", "neu@example.org").unwrap();
        let mut recovery = Recovery::open(dir.path()).unwrap();
        assert_eq!(recovery.find("anna@example.org", &second), None);
        let found = recovery.find("neu@example.org", &second).unwrap();
        assert_eq!(found.id, "id-anna");
        recovery.remove("id-anna").unwrap();
        recovery.remove("id-anna").unwrap();
        let recovery = Recovery::open(dir.path()).unwrap();
        assert_eq!(recovery.find("neu@example.org", &second), None);
        assert!(recovery.find("ben@example.org", &other).is_some());
    }

    #[test]
    fn a_code_that_was_not_stored_leaves_the_old_one_valid() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("daten");
        fs::create_dir(&folder).unwrap();
        let mut recovery = Recovery::open(&folder).unwrap();
        let code = recovery.create(account("anna"), 1).unwrap();
        fs::remove_dir_all(&folder).unwrap();
        assert!(recovery.create(account("anna"), 2).is_err());
        assert!(recovery.find("anna@example.org", &code).is_some());
    }

    #[test]
    fn a_removal_that_failed_is_complete_after_the_next_try() {
        let dir = tempfile::tempdir().unwrap();
        let [folder, away] = ["daten", "weg"].map(|name| dir.path().join(name));
        fs::create_dir(&folder).unwrap();
        let mut recovery = Recovery::open(&folder).unwrap();
        let code = recovery.create(account("anna"), 1).unwrap();
        fs::rename(&folder, &away).unwrap();
        assert!(recovery.remove("id-anna").is_err());
        fs::rename(&away, &folder).unwrap();
        recovery.remove("id-anna").unwrap();
        let recovery = Recovery::open(&folder).unwrap();
        assert_eq!(recovery.find("anna@example.org", &code), None);
    }
}
