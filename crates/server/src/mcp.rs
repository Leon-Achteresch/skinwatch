mod looks;
mod matches;
mod tools;

use std::sync::Arc;

use axum::body::Body;
use axum::extract::State;
use axum::http::header::{AUTHORIZATION, WWW_AUTHENTICATE};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::Deserialize;
use serde_json::{Value, json};
use skinwatch_core::{now_ms, unpacked_size};

use crate::devices::Device;
use crate::routes::{
    BODY_TIMEOUT, Failure, SMALL_BODY, SMALL_UNPACKED, finish, keep_until_sent, read, single,
};
use crate::{Peer, Shared};

pub const PATH: &str = "/mcp";
const CURRENT: &str = "2026-07-28";
const LATEST_WITH_HANDSHAKE: &str = "2025-11-25";
const VERSIONS: [&str; 3] = [CURRENT, LATEST_WITH_HANDSHAKE, "2025-06-18"];
const VERSION_FIELD: &str = "io.modelcontextprotocol/protocolVersion";
const TOOLS_AGE_MS: u32 = 3_600_000;
const TOO_MANY_WAITS: &str =
    "Du wartest schon dreimal gleichzeitig. Warte, bis eine Abfrage fertig ist.";
const INSTRUCTIONS: &str = "Skinwatch vergleicht CS2-Skin-Preise auf vielen Marktplätzen und \
    verwaltet Inventar, Beobachtungsliste, Loadouts, Vorschläge und Trade-Ups dieses Kontos. Dazu \
    wertet es CS2-Matches aus den Demos des Nutzers aus und vergleicht sie mit echten Profi-Matches. Felder mit \
    „Cents“ sind Euro-Cent. Verkaufspreise sind nach allen Gebühren. \
    Trade-Ups und Kisten rechnen mit Steam-Preisen, außer du setzt prices auf markets. Zeiten sind Unix-Millisekunden. \
    Skinwatch kauft und verkauft nie selbst, alles hier ist Planung. Skins heißen wie auf dem \
    Steam-Markt, zum Beispiel „AK-47 | Redline (Field-Tested)“. Such den genauen Namen zuerst mit \
    search_skins. Prüf einen Trade-Up mit check_trade_up, bevor du ihn speicherst, und nenne dem \
    Nutzer Einsatz, Gewinnchance und Risiko. Gespeichertes sieht der Nutzer sofort in der App. \
    So findest du passende Skins: 1. Lies inventory und suggestions, dort steht sein Geschmack. \
    2. Such mit matching_skins farblich passende Skins zu Messer und Handschuhen. \
    3. Schlag mit try_on einen Look vor, gern mit mehreren Skins für einen Platz zur Auswahl. \
    4. Sieh ihn dir mit look_at an und verbessere ihn, wenn etwas nicht passt. \
    5. Hol mit wait_for_answer seine Bewertung und ändere den Look mit id, bis er ihm gefällt. \
    So bleibt der Kauf bequem: Nimm zuerst Seiten, auf denen er angemeldet ist (sites), und such mit \
    one_site eine Seite, auf der er alles verkaufen, kaufen und den Rest auszahlen kann. \
    Prüf teure Skins mit prices bei allen Anbietern. \
    So hilfst du als Trainer: 1. Lies matches und match_report. 2. Sieh dir mit match_moments und \
    match_round die Szenen an, die Runden gekostet haben, und such mit match_kills nach Mustern. \
    3. Vergleich mit compare_with_pros und grenades, was Profis auf der Karte anders machen. \
    4. Nutz cs_knowledge für Zahlen und Regeln, statt zu raten. \
    5. Speicher mit save_match_review wenige klare Notizen mit Runde und Sekunde. Bleib freundlich, \
    nenn auch Gutes und gib ihm genau einen Vorsatz fürs nächste Match.";

#[derive(Deserialize)]
struct Request {
    id: Option<Value>,
    method: String,
    #[serde(default)]
    params: Value,
}

struct Refused {
    status: StatusCode,
    code: i32,
    message: String,
    data: Value,
}

impl Refused {
    fn new(status: StatusCode, code: i32, message: &str) -> Self {
        Self {
            status,
            code,
            message: message.into(),
            data: Value::Null,
        }
    }
}

fn server_info() -> Value {
    json!({ "name": "skinwatch", "title": "Skinwatch", "version": env!("CARGO_PKG_VERSION") })
}

fn refuse(id: &Value, refused: Refused) -> Response {
    let mut error = json!({ "code": refused.code, "message": refused.message });
    if !refused.data.is_null() {
        error["data"] = refused.data;
    }
    let body = json!({ "jsonrpc": "2.0", "id": id, "error": error });
    (refused.status, Json(body)).into_response()
}

fn signed_out() -> Response {
    let mut response = Failure::new(
        StatusCode::UNAUTHORIZED,
        "unpaired",
        "Dieser KI-Schlüssel gilt nicht. Erstell in Skinwatch unter Einstellungen, KI einen neuen.",
    )
    .into_response();
    response
        .headers_mut()
        .insert(WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
    response
}

fn is_modern(headers: &HeaderMap, request: &Request) -> Result<bool, Refused> {
    let header = |name| headers.get(name).and_then(|value| value.to_str().ok());
    let given = header("mcp-protocol-version");
    let asked = request.params["_meta"][VERSION_FIELD].as_str();
    if let Some(version) = asked.or(given)
        && !VERSIONS.contains(&version)
    {
        return Err(Refused {
            data: json!({ "supported": VERSIONS, "requested": version }),
            ..Refused::new(
                StatusCode::BAD_REQUEST,
                -32022,
                "Unsupported protocol version",
            )
        });
    }
    if asked != Some(CURRENT) {
        return Ok(false);
    }
    let names_tool = request.method == "tools/call";
    let fits = given == asked
        && header("mcp-method") == Some(&request.method)
        && (!names_tool || header("mcp-name") == request.params["name"].as_str());
    if fits {
        Ok(true)
    } else {
        Err(Refused::new(
            StatusCode::BAD_REQUEST,
            -32020,
            "Header mismatch",
        ))
    }
}

fn greeting(params: &Value) -> Value {
    let asked = params["protocolVersion"].as_str();
    let version = asked.filter(|asked| VERSIONS[1..].contains(asked));
    json!({
        "protocolVersion": version.unwrap_or(LATEST_WITH_HANDSHAKE),
        "capabilities": { "tools": {} },
        "serverInfo": server_info(),
        "instructions": INSTRUCTIONS,
    })
}

fn used(text: &str, pictures: Vec<Value>, is_error: bool) -> Value {
    let mut content = vec![json!({ "type": "text", "text": text })];
    content.extend(pictures);
    json!({ "content": content, "isError": is_error })
}

async fn result(
    shared: &Arc<Shared>,
    device: &Device,
    request: Request,
    is_modern: bool,
) -> Result<Value, Refused> {
    match request.method.as_str() {
        "initialize" if !is_modern => Ok(greeting(&request.params)),
        "ping" if !is_modern => Ok(json!({})),
        "server/discover" => Ok(json!({
            "supportedVersions": VERSIONS,
            "capabilities": { "tools": {} },
            "instructions": INSTRUCTIONS,
            "ttlMs": TOOLS_AGE_MS,
            "cacheScope": "public",
        })),
        "tools/list" => Ok(json!({
            "tools": tools::list(),
            "ttlMs": TOOLS_AGE_MS,
            "cacheScope": "public",
        })),
        "tools/call" => {
            let name = request.params["name"].as_str().unwrap_or_default();
            let args = match &request.params["arguments"] {
                Value::Null => json!({}),
                args => args.clone(),
            };
            if !args.is_object() {
                return Err(Refused::new(
                    if is_modern {
                        StatusCode::BAD_REQUEST
                    } else {
                        StatusCode::OK
                    },
                    -32602,
                    "arguments must be an object",
                ));
            }
            let caller = tools::Caller {
                shared,
                guest: device.guest().map(str::to_owned),
                device: device.id.clone(),
                author: device.name.clone(),
            };
            let answer = tools::call(caller, name, args).await;
            let Some(answer) = answer else {
                return Err(Refused::new(
                    if is_modern {
                        StatusCode::BAD_REQUEST
                    } else {
                        StatusCode::OK
                    },
                    -32602,
                    &format!("Unknown tool: {name}"),
                ));
            };
            let (text, pictures, is_error) = match answer {
                Ok(found) => (found.text.to_string(), found.pictures, false),
                Err(failure) => (failure.message, Vec::new(), true),
            };
            Ok(used(&text, pictures, is_error))
        }
        _ => Err(Refused::new(
            if is_modern {
                StatusCode::NOT_FOUND
            } else {
                StatusCode::OK
            },
            -32601,
            "Method not found",
        )),
    }
}

pub async fn answer(
    State(shared): State<Arc<Shared>>,
    Extension(peer): Extension<Peer>,
    headers: HeaderMap,
    body: Body,
) -> Result<Response, Failure> {
    let token = single(&headers, AUTHORIZATION).and_then(|value| {
        let (kind, token) = value.split_once(' ')?;
        kind.eq_ignore_ascii_case("bearer").then(|| token.trim())
    });
    let known = token.and_then(|token| shared.devices().authenticate_ai(token, now_ms()));
    let Some(device) = known else {
        return Ok(signed_out());
    };
    peer.welcome(&device);
    let turn = shared.turn(&device).await.map(Arc::new);
    let bytes = read(body, SMALL_BODY, BODY_TIMEOUT).await?;
    if shared.devices().get(&device.id).is_none() {
        return Ok(signed_out());
    }
    let request = Some(&bytes)
        .filter(|bytes| unpacked_size(bytes) <= SMALL_UNPACKED)
        .and_then(|bytes| serde_json::from_slice::<Request>(bytes).ok());
    let Some(request) = request else {
        let refused = Refused::new(StatusCode::BAD_REQUEST, -32700, "Parse error");
        return Ok(refuse(&Value::Null, refused));
    };
    let Some(id) = request.id.clone() else {
        return Ok(StatusCode::ACCEPTED.into_response());
    };
    let is_modern = match is_modern(&headers, &request) {
        Ok(is_modern) => is_modern,
        Err(refused) => return Ok(refuse(&id, refused)),
    };
    let waits = request.params["name"].as_str().is_some_and(looks::waits);
    let turn = match waits {
        true => {
            drop(turn);
            let permit = shared.wait_turn(&device);
            permit.map(|permit| permit.map(Arc::new))
        }
        false => Ok(turn),
    };
    let is_crowded = turn.is_err();
    let turn = turn.unwrap_or_default();
    let held = turn.clone();
    let work = async move {
        let found = match is_crowded {
            true => Ok(used(TOO_MANY_WAITS, Vec::new(), true)),
            false => result(&shared, &device, request, is_modern).await,
        };
        drop(held);
        Ok::<_, Failure>(found)
    };
    let found = match waits {
        true => work.await?,
        false => finish(work).await?,
    };
    let response = match found {
        Ok(mut result) => {
            if is_modern {
                result["resultType"] = json!("complete");
                result["_meta"] = json!({ "io.modelcontextprotocol/serverInfo": server_info() });
            }
            Json(json!({ "jsonrpc": "2.0", "id": id, "result": result })).into_response()
        }
        Err(refused) => refuse(&id, refused),
    };
    Ok(match turn {
        Some(turn) => keep_until_sent(response, turn),
        None => response,
    })
}
