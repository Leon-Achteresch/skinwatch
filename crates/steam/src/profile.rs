use std::collections::HashMap;

use quick_xml::Reader;
use quick_xml::events::Event;
use skinwatch_core::http::{Http, HttpError};
use skinwatch_core::types::SteamAccount;
use url::Url;

use crate::SteamError;

pub const COMMUNITY_URL: &str = "https://steamcommunity.com";
const AVATAR_HOSTS: [&str; 3] = [
    "avatars.akamai.steamstatic.com",
    "avatars.fastly.steamstatic.com",
    "avatars.cloudflare.steamstatic.com",
];
const MAX_NAME_CHARS: usize = 64;

pub async fn resolve(http: &Http, input: &str) -> Result<SteamAccount, SteamError> {
    resolve_at(http, COMMUNITY_URL, input).await
}

pub async fn resolve_at(http: &Http, base: &str, input: &str) -> Result<SteamAccount, SteamError> {
    let path = profile_path(input).ok_or(SteamError::InvalidProfile)?;
    let response = http.get(&format!("{base}/{path}/?xml=1"), &[]).await?;
    let account = parse_profile(&response.body)?;
    if path
        .strip_prefix("profiles/")
        .is_some_and(|steam_id| steam_id != account.steam_id)
    {
        return Err(unreadable());
    }
    Ok(account)
}

pub(crate) fn is_steam_id(text: &str) -> bool {
    text.len() == 17
        && text.starts_with("7656119")
        && text.bytes().all(|byte| byte.is_ascii_digit())
}

fn is_vanity(text: &str) -> bool {
    (2..=32).contains(&text.len())
        && text
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

fn profile_path(input: &str) -> Option<String> {
    let input = input.trim();
    if is_steam_id(input) {
        return Some(format!("profiles/{input}"));
    }
    if is_vanity(input) {
        return Some(format!("id/{input}"));
    }
    let url = Url::parse(input)
        .or_else(|_| Url::parse(&format!("https://{input}")))
        .ok()?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str() != Some("steamcommunity.com") {
        return None;
    }
    let path = url.path().strip_prefix('/')?;
    let path = path.strip_suffix('/').unwrap_or(path);
    let valid = match path.split_once('/')? {
        ("profiles", steam_id) => is_steam_id(steam_id),
        ("id", vanity) => is_vanity(vanity),
        _ => false,
    };
    valid.then(|| path.to_owned())
}

fn unreadable() -> SteamError {
    SteamError::Http(HttpError::Decode(
        "Das Steam-Profil ist nicht lesbar".into(),
    ))
}

fn parse_profile(body: &[u8]) -> Result<SteamAccount, SteamError> {
    let mut reader = Reader::from_str(std::str::from_utf8(body).map_err(|_| unreadable())?);
    let mut path: Vec<String> = Vec::new();
    let mut fields: HashMap<String, String> = HashMap::new();
    let mut collect = |path: &[String], text: &str| {
        if path.len() == 2 {
            fields.entry(path.join("/")).or_default().push_str(text);
        }
    };
    loop {
        match reader.read_event().map_err(|_| unreadable())? {
            Event::Start(tag) => path.push(AsRef::<str>::as_ref(&tag.name()).to_owned()),
            Event::End(_) => {
                path.pop();
            }
            Event::Text(text) => collect(&path, &text),
            Event::CData(text) => collect(&path, &text),
            Event::DocType(_) => return Err(unreadable()),
            Event::Eof => break,
            _ => {}
        }
    }
    if !path.is_empty() {
        return Err(unreadable());
    }
    if fields
        .get("response/error")
        .is_some_and(|error| error.contains("could not be found"))
    {
        return Err(SteamError::ProfileNotFound);
    }
    let field = |name: &str| fields.get(name).map(|text| text.trim()).unwrap_or_default();
    let steam_id = field("profile/steamID64");
    if !is_steam_id(steam_id) {
        return Err(unreadable());
    }
    let name: String = field("profile/steamID")
        .chars()
        .filter(|char| !char.is_control())
        .take(MAX_NAME_CHARS)
        .collect();
    Ok(SteamAccount {
        steam_id: steam_id.to_owned(),
        name: if name.is_empty() {
            steam_id.to_owned()
        } else {
            name
        },
        avatar_url: avatar_url(field("profile/avatarFull")),
        verified: false,
    })
}

fn avatar_url(text: &str) -> Option<String> {
    let url = Url::parse(text).ok()?;
    let known =
        url.scheme() == "https" && url.port().is_none() && AVATAR_HOSTS.contains(&url.host_str()?);
    known.then(|| url.into())
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;
    use wiremock::matchers::{method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const PROFILE: &str = include_str!("../fixtures/profile_ok.xml");
    const NOT_FOUND: &str = include_str!("../fixtures/profile_not_found.xml");

    #[test]
    fn accepts_ids_vanity_names_and_profile_links() {
        for (input, expected) in [
            (" 76561197960287930\n", "profiles/76561197960287930"),
            ("gabelogannewell", "id/gabelogannewell"),
            ("12345678901234567", "id/12345678901234567"),
            (
                "https://steamcommunity.com/profiles/76561197960287930/",
                "profiles/76561197960287930",
            ),
            ("http://steamcommunity.com/id/some_one-1", "id/some_one-1"),
            (
                "steamcommunity.com/id/some_one-1/?l=german#top",
                "id/some_one-1",
            ),
            ("HTTPS://SteamCommunity.com/id/Some", "id/Some"),
        ] {
            assert_eq!(profile_path(input).as_deref(), Some(expected), "{input}");
        }
    }

    #[test]
    fn rejects_foreign_hosts_other_paths_and_bad_names() {
        for input in [
            "",
            "a",
            "name with space",
            "ümlaut",
            &"a".repeat(33),
            "https://example.com/id/someone",
            "https://steamcommunity.com.example.com/id/someone",
            "https://steamcommunity.com@example.com/id/someone",
            "https://example.com/?https://steamcommunity.com/id/someone",
            "https://steamcommunity.com/id/someone/inventory",
            "https://steamcommunity.com/profiles/12345",
            "https://steamcommunity.com/groups/someone",
            "https://steamcommunity.com/id/some%2Fone",
            "https://steamcommunity.com/id/",
            "ftp://steamcommunity.com/id/someone",
            "javascript:alert(1)",
        ] {
            assert_eq!(profile_path(input), None, "{input}");
        }
    }

    #[test]
    fn reads_name_and_avatar_of_the_real_answer() {
        assert_eq!(
            parse_profile(PROFILE.as_bytes()).unwrap(),
            SteamAccount {
                steam_id: "76561190000000000".into(),
                name: "Example".into(),
                avatar_url: Some(
                    "https://avatars.fastly.steamstatic.com/0000000000000000000000000000000000000000_full.jpg".into()
                ),
                verified: false,
            }
        );
        assert!(matches!(
            parse_profile(NOT_FOUND.as_bytes()),
            Err(SteamError::ProfileNotFound)
        ));
    }

    #[test]
    fn ignores_fields_of_nested_groups_and_replaces_an_empty_name() {
        let xml = "<profile><steamID64>76561197960287930</steamID64><steamID><![CDATA[ ]]></steamID>\
                   <groups><group><steamID>Group</steamID><avatarFull>https://avatars.fastly.steamstatic.com/g.jpg</avatarFull></group></groups></profile>";
        let account = parse_profile(xml.as_bytes()).unwrap();
        assert_eq!(
            (account.name.as_str(), account.avatar_url),
            ("76561197960287930", None)
        );
    }

    #[test]
    fn avatars_come_only_from_steam_over_https() {
        for url in [
            "http://avatars.fastly.steamstatic.com/a.jpg",
            "https://avatars.fastly.steamstatic.com.example.com/a.jpg",
            "https://avatars.fastly.steamstatic.com:8443/a.jpg",
            "javascript:alert(1)",
            "",
        ] {
            assert_eq!(avatar_url(url), None, "{url}");
        }
    }

    #[test]
    fn rejects_documents_that_are_broken_or_declare_entities() {
        let with_doctype =
            PROFILE.replace("<profile>", "<!DOCTYPE p [<!ENTITY x \"y\">]><profile>");
        for body in [
            "",
            "<html><body>Fehler</body></html>",
            "<profile><steamID64>76561197960287930</steamID64>",
            &with_doctype,
        ] {
            assert!(
                matches!(
                    parse_profile(body.as_bytes()),
                    Err(SteamError::Http(HttpError::Decode(_)))
                ),
                "{body}"
            );
        }
        assert!(parse_profile(&[0xff, 0xfe]).is_err());
    }

    #[tokio::test]
    async fn requests_the_built_address_and_checks_the_returned_id() {
        let server = MockServer::start().await;
        for name in [
            "/id/example",
            "/profiles/76561190000000000",
            "/profiles/76561197960287930",
        ] {
            Mock::given(method("GET"))
                .and(path(format!("{name}/")))
                .and(query_param("xml", "1"))
                .respond_with(ResponseTemplate::new(200).set_body_string(PROFILE))
                .mount(&server)
                .await;
        }
        let http = Http::default();
        for input in ["example", "76561190000000000"] {
            assert_eq!(
                resolve_at(&http, &server.uri(), input).await.unwrap().name,
                "Example"
            );
        }
        assert!(matches!(
            resolve_at(&http, &server.uri(), "76561197960287930").await,
            Err(SteamError::Http(HttpError::Decode(_)))
        ));
        assert!(matches!(
            resolve_at(&http, &server.uri(), "http://x/y").await,
            Err(SteamError::InvalidProfile)
        ));
    }

    #[tokio::test]
    async fn reports_rate_limits() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .respond_with(ResponseTemplate::new(429))
            .mount(&server)
            .await;
        assert!(matches!(
            resolve_at(&Http::default(), &server.uri(), "example").await,
            Err(SteamError::RateLimited)
        ));
    }

    proptest! {
        #[test]
        fn random_input_never_panics(bytes in proptest::collection::vec(any::<u8>(), 0..300), text in ".*", cut in 0..PROFILE.len()) {
            let _ = parse_profile(&bytes);
            let _ = parse_profile(&PROFILE.as_bytes()[..cut]);
            let _ = profile_path(&text);
            let _ = profile_path(&format!("https://steamcommunity.com/{text}"));
        }
    }

    #[tokio::test]
    #[ignore = "asks Steam"]
    async fn live_profile_of_a_vanity_name() {
        let account = resolve(&Http::default(), "gabelogannewell").await.unwrap();
        println!("{account:?}");
        assert_eq!(account.steam_id, "76561197960287930");
        assert!(account.avatar_url.is_some());
    }
}
