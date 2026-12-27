pub mod catalog;
mod certificate;
pub mod inventory;
pub mod openid;
pub mod profile;

use skinwatch_core::http::HttpError;

#[derive(Debug, thiserror::Error)]
pub enum SteamError {
    #[error("Steam begrenzt gerade die Anfragen. Versuche es in ein paar Minuten noch einmal.")]
    RateLimited,
    #[error("Dein Inventar ist privat. Stelle es bei Steam auf „Öffentlich“.")]
    PrivateInventory,
    #[error("Dieses Steam-Profil wurde nicht gefunden.")]
    ProfileNotFound,
    #[error("Das ist kein gültiger Steam-Name oder Profil-Link.")]
    InvalidProfile,
    #[error("Das ist kein Steam-Inventar. Kopiere den ganzen Text der Seite.")]
    InvalidInventory,
    #[error("Die Anmeldung wurde abgebrochen.")]
    LoginCancelled,
    #[error("Die Anmeldung hat zu lange gedauert.")]
    LoginTimeout,
    #[error("Steam hat die Anmeldung nicht bestätigt.")]
    LoginRejected,
    #[error("Die lokale Verbindung konnte nicht geöffnet werden.")]
    Listener,
    #[error("Steam ist nicht erreichbar: {0}")]
    Http(HttpError),
}

impl From<HttpError> for SteamError {
    fn from(error: HttpError) -> Self {
        match error {
            HttpError::RateLimited { .. } => Self::RateLimited,
            other => Self::Http(other),
        }
    }
}
