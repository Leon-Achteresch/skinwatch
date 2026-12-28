use std::fmt;

use reqwest::Url;
use serde::{Deserialize, Serialize};
use url::Host;

use crate::ClientError;

const MAX_LINK_BYTES: usize = 1_000;
const MAX_TOKEN_BYTES: usize = 200;

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Connection {
    pub server: Url,
    pub token: String,
}

impl fmt::Debug for Connection {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("Connection")
            .field("server", &self.server.as_str())
            .finish_non_exhaustive()
    }
}

impl Connection {
    pub(crate) fn check(&self) -> Result<(), ClientError> {
        check_server(&self.server)?;
        if is_token(&self.token) {
            Ok(())
        } else {
            Err(ClientError::unpaired())
        }
    }
}

pub(crate) fn is_token(token: &str) -> bool {
    (1..=MAX_TOKEN_BYTES).contains(&token.len())
        && token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn invalid() -> ClientError {
    ClientError::new(
        "invalid_server",
        "Diese App kennt die Adresse des Servers nicht. Installiere sie neu.",
    )
}

fn insecure() -> ClientError {
    ClientError::new("insecure", "Anmelden geht nur über eine https-Adresse.")
}

fn check_server(server: &Url) -> Result<(), ClientError> {
    let plain_origin = server.path() == "/"
        && server.query().is_none()
        && server.fragment().is_none()
        && server.username().is_empty()
        && server.password().is_none();
    match server.scheme() {
        "https" | "http" if !plain_origin => Err(invalid()),
        "https" => Ok(()),
        "http" if is_loopback(server) => Ok(()),
        "http" => Err(insecure()),
        _ => Err(invalid()),
    }
}

fn is_loopback(server: &Url) -> bool {
    match server.host() {
        Some(Host::Domain(name)) => name == "localhost",
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

pub(crate) fn parse_server(address: &str) -> Result<Url, ClientError> {
    let address = address.trim();
    if address.is_empty() || address.len() > MAX_LINK_BYTES {
        return Err(invalid());
    }
    let address = if address.contains("://") {
        address.to_owned()
    } else {
        format!("https://{address}")
    };
    let server = Url::parse(&address).map_err(|_| invalid())?;
    check_server(&server)?;
    Ok(server)
}
