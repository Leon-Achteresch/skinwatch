use keyring::{Entry, Error};
use skinwatch_engine::{EngineError, Secrets};

#[derive(Clone, Copy)]
pub struct Keychain {
    pub service: &'static str,
}

impl Keychain {
    fn entry(&self, id: &str) -> Result<Entry, EngineError> {
        Entry::new(self.service, id).map_err(unavailable)
    }
}

fn unavailable(_: Error) -> EngineError {
    EngineError::new(
        "keychain",
        "Der Schlüsselbund ist nicht erreichbar. Entsperre ihn und erlaube Skinwatch den Zugriff.",
    )
}

impl Secrets for Keychain {
    fn get(&self, id: &str) -> Result<Option<String>, EngineError> {
        match self.entry(id)?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(Error::NoEntry) => Ok(None),
            Err(error) => Err(unavailable(error)),
        }
    }

    fn set(&self, id: &str, value: &str) -> Result<(), EngineError> {
        self.entry(id)?.set_password(value).map_err(unavailable)
    }

    fn delete(&self, id: &str) -> Result<(), EngineError> {
        match self.entry(id)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(error) => Err(unavailable(error)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "writes a test entry into the real keychain and deletes it"]
    fn live_keychain_stores_replaces_and_deletes_a_test_entry() {
        let keychain = Keychain {
            service: "dev.skinwatch.app.test",
        };
        let id = "skinwatch-test-entry";
        assert_eq!(keychain.get(id).unwrap(), None);
        keychain.set(id, "one").unwrap();
        keychain.set(id, "two").unwrap();
        let stored = keychain.get(id);
        keychain.delete(id).unwrap();
        assert_eq!(stored.unwrap().as_deref(), Some("two"));
        assert_eq!(keychain.get(id).unwrap(), None);
        keychain.delete(id).unwrap();
    }
}
