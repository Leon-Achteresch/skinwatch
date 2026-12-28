use std::fmt;

use reqwest::Url;
use serde::{Deserialize, Serialize};
use url::Host;

use crate::ClientError;

const MAX_LINK_BYTES: usize = 1_000;
const MAX_CODE_BYTES: usize = 64;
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
        "invalid_link",
        "Das ist kein Kopplungslink von Skinwatch. Kopiere ihn noch einmal vollständig.",
    )
}

fn check_server(server: &Url) -> Result<(), ClientError> {
    let plain_origin = server.path() == "/"
        && server.query().is_none()
        && server.fragment().is_none()
        && server.username().is_empty()
        && server.password().is_none();
    let nearby = match server.host() {
        Some(Host::Domain(name)) => name == "localhost",
        Some(Host::Ipv4(ip)) => ip.is_loopback() || ip.is_private(),
        Some(Host::Ipv6(ip)) => ip.is_loopback() || ip.is_unique_local(),
        None => false,
    };
    match server.scheme() {
        "https" | "http" if !plain_origin => Err(invalid()),
        "https" => Ok(()),
        "http" if nearby => Ok(()),
        "http" => Err(ClientError::new(
            "insecure",
            "Diese Adresse ist nicht verschlüsselt. Der Link muss mit https:// beginnen.",
        )),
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
    let invalid = || {
        ClientError::new(
            "invalid_server",
            "Das ist keine Server-Adresse. Sie sieht so aus: skinwatch.example.de",
        )
    };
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
    if server.scheme() == "http" && !is_loopback(&server) {
        return Err(ClientError::new(
            "insecure",
            "Anmelden geht nur über eine https-Adresse. Koppel dieses Gerät mit einem Code.",
        ));
    }
    check_server(&server).map_err(|_| invalid())?;
    Ok(server)
}

pub(crate) fn parse(link: &str) -> Result<(Url, String), ClientError> {
    let link = link.trim();
    if link.len() > MAX_LINK_BYTES {
        return Err(invalid());
    }
    let mut url = Url::parse(link).map_err(|_| invalid())?;
    if url.scheme() == "skinwatch" {
        let inner = url
            .query_pairs()
            .find(|(name, _)| name == "link")
            .filter(|_| url.host_str() == Some("pair"))
            .ok_or_else(invalid)?
            .1
            .into_owned();
        url = Url::parse(&inner).map_err(|_| invalid())?;
    }
    let code = url
        .fragment()
        .and_then(|fragment| fragment.strip_prefix("pair="))
        .filter(|code| {
            (1..=MAX_CODE_BYTES).contains(&code.len())
                && code
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
        .ok_or_else(invalid)?
        .to_owned();
    url.set_fragment(None);
    check_server(&url)?;
    Ok((url, code))
}
