use serde::Deserialize;
use skinwatch_core::http::{Http, HttpError, parse_json};
use url::Url;

pub const API_URL: &str = "https://api.steampowered.com";
const NEXT: &str = "/ICSGOPlayers_730/GetNextMatchSharingCode/v1/";
const START: &str = "CSGO-";
const LENGTH: usize = 34;
const NOTHING_NEW: &str = "n/a";
const SIGNS: &[u8] = b"ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    Access,
    Code,
    Unavailable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SharedMatch {
    pub id: u64,
    pub outcome: u64,
    pub token: u32,
}

#[derive(Deserialize)]
struct Answer {
    result: Next,
}

#[derive(Deserialize)]
struct Next {
    nextcode: String,
}

fn has_groups(text: &str, sizes: &[usize]) -> bool {
    let is_plain = |part: &str| part.bytes().all(|byte| byte.is_ascii_alphanumeric());
    text.split('-').map(str::len).eq(sizes.iter().copied()) && text.split('-').all(is_plain)
}

pub fn is_access(text: &str) -> bool {
    has_groups(text, &[4, 5, 4])
}

pub fn find_code(text: &str) -> Option<&str> {
    let start = text.find(START)?;
    let code = text.get(start..start + LENGTH)?;
    read_code(code).map(|_| code)
}

pub fn read_code(code: &str) -> Option<SharedMatch> {
    let signs = code.strip_prefix(START)?;
    if !has_groups(signs, &[5; 5]) {
        return None;
    }
    let mut number = [0_u8; 18];
    for sign in signs.bytes().rev().filter(|sign| *sign != b'-') {
        let mut rest = SIGNS.iter().position(|known| *known == sign)?;
        for byte in number.iter_mut().rev() {
            rest += usize::from(*byte) * SIGNS.len();
            *byte = rest as u8;
            rest >>= 8;
        }
        if rest > 0 {
            return None;
        }
    }
    let part = |start: usize| number[start..start + 8].try_into().map(u64::from_le_bytes);
    Some(SharedMatch {
        id: part(0).ok()?,
        outcome: part(8).ok()?,
        token: u16::from_le_bytes([number[16], number[17]]).into(),
    })
}

pub async fn next_code(
    http: &Http,
    api: &str,
    key: &str,
    steam_id: &str,
    access: &str,
    known: &str,
) -> Result<Option<String>, Refusal> {
    let mut url = Url::parse(api).map_err(|_| Refusal::Unavailable)?;
    url.set_path(NEXT);
    url.query_pairs_mut()
        .append_pair("key", key)
        .append_pair("steamid", steam_id)
        .append_pair("steamidkey", access)
        .append_pair("knowncode", known);
    let answer = http.get(url.as_str(), &[]).await;
    let answer = answer.and_then(|answer| parse_json::<Answer>(&answer.body));
    match answer {
        Ok(answer) if answer.result.nextcode == NOTHING_NEW => Ok(None),
        Ok(answer) => {
            let code = find_code(&answer.result.nextcode).ok_or(Refusal::Unavailable)?;
            Ok(Some(code.to_owned()))
        }
        Err(HttpError::Denied(_)) => Err(Refusal::Access),
        Err(HttpError::Status(412)) => Err(Refusal::Code),
        Err(error) => {
            eprintln!("Steam nennt keine neuen Matches: {error}");
            Err(Refusal::Unavailable)
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use wiremock::matchers::{method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const CODE: &str = "CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK";

    #[test]
    fn a_code_names_the_match() {
        let expected = SharedMatch {
            id: 3_230_642_215_713_767_580,
            outcome: 3_230_647_599_455_273_103,
            token: 55_788,
        };
        assert_eq!(read_code(CODE), Some(expected));
        let link = format!("steam://rungame/730/7656/+csgo_download_match%20{CODE} ");
        assert_eq!(find_code(&link), Some(CODE));
        for wrong in [
            "",
            "CSGO-",
            "CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2x",
            "CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2x0",
            "CSGO-99999-99999-99999-99999-99999",
            "CSGO-GADqfjjyJ8-cSP2r-smZRo-TO2xKä",
        ] {
            assert_eq!(find_code(wrong), None, "{wrong}");
        }
    }

    #[test]
    fn the_access_code_has_three_groups() {
        for (text, fits) in [
            ("9NAS-8BS95-DB4H", true),
            ("9NAS-8BS95-DB4", false),
            ("9NAS8BS95DB4H", false),
            ("9NAS-8BS&5-DB4H", false),
        ] {
            assert_eq!(is_access(text), fits, "{text}");
        }
    }

    #[tokio::test]
    async fn steam_says_what_comes_next_or_why_not() {
        let next = |code: &str| json!({ "result": { "nextcode": code } });
        for (answer, expected) in [
            (
                ResponseTemplate::new(200).set_body_json(next(CODE)),
                Ok(Some(CODE.to_owned())),
            ),
            (
                ResponseTemplate::new(202).set_body_json(next("n/a")),
                Ok(None),
            ),
            (
                ResponseTemplate::new(200).set_body_json(next("kaputt")),
                Err(Refusal::Unavailable),
            ),
            (ResponseTemplate::new(403), Err(Refusal::Access)),
            (ResponseTemplate::new(412), Err(Refusal::Code)),
            (ResponseTemplate::new(429), Err(Refusal::Unavailable)),
            (ResponseTemplate::new(503), Err(Refusal::Unavailable)),
        ] {
            let steam = MockServer::start().await;
            Mock::given(method("GET"))
                .and(path(NEXT))
                .and(query_param("steamidkey", "9NAS-8BS95-DB4H"))
                .and(query_param("knowncode", CODE))
                .respond_with(answer)
                .mount(&steam)
                .await;
            let http = Http::default();
            let access = "9NAS-8BS95-DB4H";
            let found = next_code(&http, &steam.uri(), "geheim", "7656", access, CODE).await;
            assert_eq!(found, expected);
        }
    }
}
