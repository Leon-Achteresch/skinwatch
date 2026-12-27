use security_framework::access_control::{ProtectionMode, SecAccessControl};
use security_framework::base::Error;
use security_framework::passwords::{
    PasswordOptions, delete_generic_password, generic_password, set_generic_password_options,
};
use serde_json::json;
use skinwatch_client::{ClientError, Connection};

const SERVICE: &str = "dev.skinwatch.app";
const ACCOUNT: &str = "server-connection";
const NOT_FOUND: i32 = -25300;

fn unavailable(error: Error) -> ClientError {
    eprintln!("keychain: {}", error.code());
    ClientError::new(
        "keychain",
        "Der Schlüsselbund ist nicht erreichbar. Entsperre das iPhone und versuche es noch einmal.",
    )
}

pub fn load() -> Result<Option<Connection>, ClientError> {
    match generic_password(PasswordOptions::new_generic_password(SERVICE, ACCOUNT)) {
        Ok(stored) => Ok(serde_json::from_slice(&stored).ok()),
        Err(error) if error.code() == NOT_FOUND => Ok(None),
        Err(error) => Err(unavailable(error)),
    }
}

pub fn store(connection: &Connection) -> Result<(), ClientError> {
    delete()?;
    let protection = SecAccessControl::create_with_protection(
        Some(ProtectionMode::AccessibleAfterFirstUnlockThisDeviceOnly),
        0,
    )
    .map_err(unavailable)?;
    let mut options = PasswordOptions::new_generic_password(SERVICE, ACCOUNT);
    options.set_access_control(protection);
    let secret = json!(connection).to_string();
    set_generic_password_options(secret.as_bytes(), options).map_err(unavailable)
}

pub fn delete() -> Result<(), ClientError> {
    match delete_generic_password(SERVICE, ACCOUNT) {
        Err(error) if error.code() != NOT_FOUND => Err(unavailable(error)),
        _ => Ok(()),
    }
}
