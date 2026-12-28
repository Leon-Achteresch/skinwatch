use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use std::{fs, io};

use aws_lc_rs::aead::{AES_128_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
use aws_lc_rs::agreement::{ECDH_P256, PrivateKey, UnparsedPublicKey, agree};
use aws_lc_rs::error::Unspecified;
use aws_lc_rs::hkdf::{HKDF_SHA256, KeyType, Prk, Salt};
use aws_lc_rs::rand::{self, SystemRandom};
use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
use base64::prelude::{BASE64_URL_SAFE_NO_PAD, Engine as _};
use futures::{StreamExt, stream};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use skinwatch_core::http::{Http, HttpError};
use skinwatch_core::message::Message;
use skinwatch_core::now_ms;
use skinwatch_core::types::{AlertKind, UnixMs};
use skinwatch_engine::EngineError;
use tokio::sync::broadcast;
use tokio::sync::broadcast::error::RecvError;
use url::Url;

use crate::files::write_private;
use crate::login::Limit;
use crate::{Addressed, Shared, stopped};

const KEY_FILE: &str = "push.key";
const GOOGLE: &str = "fcm.googleapis.com";
const OTHERS: [&str; 3] = [
    ".push.services.mozilla.com",
    ".push.apple.com",
    ".notify.windows.com",
];
const LONGEST_ENDPOINT: usize = 2_000;
const ANSWER_LIMIT: Duration = Duration::from_secs(10);
const MAX_ANSWER_BYTES: usize = 64 * 1024;
const KEPT_SECONDS: &str = "86400";
const TOKEN_SECONDS: i64 = 12 * 60 * 60;
const RECORD_SIZE: u32 = 4096;
const LAST_RECORD: u8 = 2;
const SALT_LENGTH: usize = 16;
const AT_ONCE: usize = 16;
const TEST_WINDOW: UnixMs = 60 * 1000;
pub const TESTS_PER_DEVICE: usize = 5;
const TESTS_FOR_ALL: usize = 100;

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Target {
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
}

impl Target {
    pub fn read(given: Value) -> Result<Self, EngineError> {
        let invalid = || {
            EngineError::new(
                "invalid_input",
                "Dein Browser hat keine gültige Adresse für Mitteilungen geschickt.",
            )
        };
        let given: Self = serde_json::from_value(given).map_err(|_| invalid())?;
        let endpoint = Url::parse(&given.endpoint).map_err(|_| invalid())?;
        let is_plain = endpoint.scheme() == "https"
            && endpoint.port().is_none()
            && endpoint.username().is_empty()
            && endpoint.password().is_none()
            && endpoint.fragment().is_none()
            && endpoint.as_str().len() <= LONGEST_ENDPOINT;
        if !is_plain {
            return Err(invalid());
        }
        let host = endpoint.host_str().unwrap_or_default();
        if host != GOOGLE && !OTHERS.iter().any(|known| host.ends_with(known)) {
            return Err(EngineError::new(
                "unsupported",
                "Skinwatch kennt den Mitteilungsdienst deines Browsers nicht. Nimm Chrome, Edge, Firefox oder Safari.",
            ));
        }
        let target = Self {
            endpoint: endpoint.into(),
            p256dh: given.p256dh.trim_end_matches('=').into(),
            auth: given.auth.trim_end_matches('=').into(),
        };
        match seal(&[], &target) {
            Ok(_) => Ok(target),
            Err(_) => Err(invalid()),
        }
    }
}

pub struct Push {
    http: Http,
    key: EcdsaKeyPair,
    public_key: String,
    tests: Limit<String>,
}

impl Push {
    pub fn open(data_dir: &Path) -> io::Result<(Self, bool)> {
        let path = data_dir.join(KEY_FILE);
        let read = |bytes: &[u8]| EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, bytes);
        let known = match fs::read(&path) {
            Ok(bytes) => read(&bytes).ok(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            Err(error) => return Err(error),
        };
        let is_new = known.is_none();
        let key = match known {
            Some(key) => key,
            None => {
                let key = EcdsaKeyPair::generate(&ECDSA_P256_SHA256_FIXED_SIGNING);
                let key = key.map_err(io::Error::other)?;
                let bytes = key.to_pkcs8v1().map_err(io::Error::other)?;
                write_private(&path, bytes.as_ref())?;
                key
            }
        };
        let push = Self {
            http: Http::new(ANSWER_LIMIT, MAX_ANSWER_BYTES),
            public_key: encode(key.public_key()),
            key,
            tests: Limit::new(TEST_WINDOW, TESTS_PER_DEVICE, TESTS_FOR_ALL),
        };
        Ok((push, is_new))
    }

    pub fn public_key(&self) -> &str {
        &self.public_key
    }

    pub async fn send(
        &self,
        contact: &str,
        target: &Target,
        message: &Message,
    ) -> Result<bool, HttpError> {
        let text = json!(message).to_string();
        let sealed = seal(text.as_bytes(), target);
        let (Ok(body), Ok(permission)) = (sealed, self.permission(contact, &target.endpoint))
        else {
            return Ok(false);
        };
        let headers = [
            ("Authorization", &*permission),
            ("Content-Encoding", "aes128gcm"),
            ("Content-Type", "application/octet-stream"),
            ("TTL", KEPT_SECONDS),
            ("Urgency", "high"),
        ];
        match self.http.post_bytes(&target.endpoint, &headers, body).await {
            Ok(_) => Ok(true),
            Err(HttpError::Status(404 | 410)) => Ok(false),
            Err(error) => Err(error),
        }
    }

    fn permission(&self, contact: &str, endpoint: &str) -> Result<String, Unspecified> {
        let service = Url::parse(endpoint).map_err(|_| Unspecified)?;
        let claims = json!({
            "aud": service.origin().ascii_serialization(),
            "exp": now_ms() / 1000 + TOKEN_SECONDS,
            "sub": contact,
        });
        let header = json!({ "typ": "JWT", "alg": "ES256" });
        let token = format!(
            "{}.{}",
            encode(header.to_string()),
            encode(claims.to_string())
        );
        let signature = self.key.sign(&SystemRandom::new(), token.as_bytes())?;
        Ok(format!(
            "vapid t={token}.{}, k={}",
            encode(signature),
            self.public_key
        ))
    }
}

async fn send(shared: &Shared, target: &Target, message: &Message) -> Result<bool, HttpError> {
    let arrived = shared.push.send(&shared.url(), target, message).await?;
    if !arrived && let Err(error) = shared.devices().forget_targets(|known| known == target) {
        eprintln!("Ein Gerät ohne Mitteilungen ist noch gespeichert: {error}");
    }
    Ok(arrived)
}

pub async fn deliver(shared: Arc<Shared>, messages: broadcast::Receiver<Addressed>) {
    let shared = &*shared;
    let messages = stream::unfold(messages, |mut messages| async {
        loop {
            match messages.recv().await {
                Ok(message) => return Some((message, messages)),
                Err(RecvError::Lagged(lost)) => {
                    eprintln!("Mitteilungen, die nicht verschickt wurden: {lost}");
                }
                Err(RecvError::Closed) => return None,
            }
        }
    });
    let letters = messages.flat_map(|(guest, message)| {
        let targets = shared.devices().targets(guest.as_deref(), now_ms());
        stream::iter(
            targets
                .into_iter()
                .map(move |target| (target, message.clone())),
        )
    });
    let work = letters.for_each_concurrent(AT_ONCE, |(target, message)| async move {
        if let Err(error) = send(shared, &target, &message).await {
            eprintln!("Eine Mitteilung kam nicht an: {error}");
        }
    });
    tokio::select! {
        () = work => {}
        () = stopped(shared.stopping.subscribe()) => {}
    }
}

pub async fn test(shared: &Shared, device: &str) -> Result<(), EngineError> {
    let failed = |message: &str| EngineError::new("push_failed", message);
    let target = shared.devices().target(device).cloned();
    let target =
        target.ok_or_else(|| failed("Auf diesem Gerät sind keine Mitteilungen eingeschaltet."))?;
    let now = now_ms();
    if !shared.push.tests.take(device.into(), now) {
        return Err(EngineError::new(
            "too_many_tries",
            "Zu viele Versuche. Warte eine Minute.",
        ));
    }
    let message = Message {
        kind: AlertKind::Goal,
        title: "Mitteilungen sind an".into(),
        body: "So meldet sich Skinwatch auf diesem Gerät.".into(),
        tag: format!("test:{now}"),
        item: None,
        view: None,
    };
    match send(shared, &target, &message).await {
        Ok(true) => Ok(()),
        Ok(false) => Err(failed(
            "Dieses Gerät nimmt keine Mitteilungen mehr an. Schalte sie noch einmal ein.",
        )),
        Err(error) => {
            eprintln!("Eine Testmitteilung kam nicht an: {error}");
            Err(failed(
                "Die Mitteilung kam nicht an. Versuch es gleich noch einmal.",
            ))
        }
    }
}

struct Length(usize);

impl KeyType for Length {
    fn len(&self) -> usize {
        self.0
    }
}

fn expand<const N: usize>(secret: &Prk, info: &[&[u8]]) -> Result<[u8; N], Unspecified> {
    let mut bytes = [0; N];
    secret.expand(info, Length(N))?.fill(&mut bytes)?;
    Ok(bytes)
}

fn encode(bytes: impl AsRef<[u8]>) -> String {
    BASE64_URL_SAFE_NO_PAD.encode(bytes)
}

fn decode<const N: usize>(text: &str) -> Result<[u8; N], Unspecified> {
    let bytes = BASE64_URL_SAFE_NO_PAD.decode(text);
    let bytes = bytes.map_err(|_| Unspecified)?;
    bytes.try_into().map_err(|_| Unspecified)
}

fn seal(text: &[u8], target: &Target) -> Result<Vec<u8>, Unspecified> {
    let mut salt = [0; SALT_LENGTH];
    rand::fill(&mut salt)?;
    encrypt(text, target, &PrivateKey::generate(&ECDH_P256)?, salt)
}

fn encrypt(
    text: &[u8],
    target: &Target,
    sender: &PrivateKey,
    salt: [u8; SALT_LENGTH],
) -> Result<Vec<u8>, Unspecified> {
    let receiver: [u8; 65] = decode(&target.p256dh)?;
    let auth: [u8; 16] = decode(&target.auth)?;
    let public = sender.compute_public_key()?;
    let public = public.as_ref();
    let peer = UnparsedPublicKey::new(&ECDH_P256, receiver);
    let shared: [u8; 32] = agree(sender, peer, Unspecified, |secret| {
        let secret = Salt::new(HKDF_SHA256, &auth).extract(secret);
        expand(&secret, &[b"WebPush: info\0", &receiver, public])
    })?;
    let secret = Salt::new(HKDF_SHA256, &salt).extract(&shared);
    let key: [u8; 16] = expand(&secret, &[b"Content-Encoding: aes128gcm\0"])?;
    let nonce = expand(&secret, &[b"Content-Encoding: nonce\0"])?;
    let mut record = [text, &[LAST_RECORD]].concat();
    LessSafeKey::new(UnboundKey::new(&AES_128_GCM, &key)?).seal_in_place_append_tag(
        Nonce::assume_unique_for_key(nonce),
        Aad::empty(),
        &mut record,
    )?;
    let length = u8::try_from(public.len()).map_err(|_| Unspecified)?;
    Ok([
        &salt[..],
        &RECORD_SIZE.to_be_bytes(),
        &[length],
        public,
        &record,
    ]
    .concat())
}

#[cfg(test)]
pub mod tests {
    use aws_lc_rs::signature::{self, ECDSA_P256_SHA256_FIXED};
    use skinwatch_core::types::AlertKind;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const CONTACT: &str = "https://skins.example.org";
    const KEY: &str =
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
    const PRIVATE_KEY: &str = "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94";
    const AUTH: &str = "BTBZMqHH6r4Tts7J_aSIgg";

    pub fn target(endpoint: &str) -> Target {
        Target {
            endpoint: endpoint.into(),
            p256dh: KEY.into(),
            auth: AUTH.into(),
        }
    }

    pub fn open(body: &[u8]) -> Value {
        let (salt, rest) = body.split_at(SALT_LENGTH);
        let (size, rest) = rest.split_at(4);
        assert_eq!(size, RECORD_SIZE.to_be_bytes());
        let (length, rest) = rest.split_at(1);
        let (sender, record) = rest.split_at(length[0].into());
        let own: [u8; 32] = decode(PRIVATE_KEY).unwrap();
        let own = PrivateKey::from_private_key(&ECDH_P256, &own).unwrap();
        let auth: [u8; 16] = decode(AUTH).unwrap();
        let receiver: [u8; 65] = decode(KEY).unwrap();
        let peer = UnparsedPublicKey::new(&ECDH_P256, sender);
        let shared: [u8; 32] = agree(&own, peer, Unspecified, |secret| {
            let secret = Salt::new(HKDF_SHA256, &auth).extract(secret);
            expand(&secret, &[b"WebPush: info\0", &receiver, sender])
        })
        .unwrap();
        let secret = Salt::new(HKDF_SHA256, salt).extract(&shared);
        let key: [u8; 16] = expand(&secret, &[b"Content-Encoding: aes128gcm\0"]).unwrap();
        let nonce = expand(&secret, &[b"Content-Encoding: nonce\0"]).unwrap();
        let mut record = record.to_vec();
        let text = LessSafeKey::new(UnboundKey::new(&AES_128_GCM, &key).unwrap())
            .open_in_place(
                Nonce::assume_unique_for_key(nonce),
                Aad::empty(),
                &mut record,
            )
            .unwrap();
        let (last, text) = text.split_last().unwrap();
        assert_eq!(*last, LAST_RECORD);
        serde_json::from_slice(text).unwrap()
    }

    fn message() -> Message {
        Message {
            kind: AlertKind::Goal,
            title: "Ziel erreicht".into(),
            body: "★ Karambit\n1.234,50 € bei Skinport".into(),
            tag: "goal:7".into(),
            item: Some("★ Karambit".into()),
            view: None,
        }
    }

    async fn service(answer: ResponseTemplate) -> MockServer {
        let service = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/send/abc"))
            .respond_with(answer)
            .mount(&service)
            .await;
        service
    }

    #[test]
    fn encryption_matches_the_example_of_rfc_8291() {
        let sender: [u8; 32] = decode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw").unwrap();
        let sender = PrivateKey::from_private_key(&ECDH_P256, &sender).unwrap();
        let sealed = encrypt(
            b"When I grow up, I want to be a watermelon",
            &target(""),
            &sender,
            decode("DGv6ra1nlYgDCS1FRnbzlw").unwrap(),
        );
        let expected = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml\
            mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT\
            pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";
        assert_eq!(encode(sealed.unwrap()), expected);
    }

    #[test]
    fn only_known_push_services_become_a_target() {
        let read = |endpoint: &str| Target::read(json!(target(endpoint)));
        for endpoint in [
            "https://fcm.googleapis.com/fcm/send/abc:def",
            "https://updates.push.services.mozilla.com/wpush/v2/gAAA",
            "https://web.push.apple.com/QGuQ",
            "https://api.push.apple.com/3/device/1",
            "https://wns2-par02p.notify.windows.com/w/?token=a%2fb%3d",
        ] {
            assert_eq!(read(endpoint).unwrap().endpoint, endpoint);
        }
        for endpoint in [
            "https://example.org/",
            "https://fcm.googleapis.com.example.org/fcm/send/abc",
            "https://googleapis.com/fcm/send/abc",
            "https://evilpush.apple.com/abc",
            "https://notify.windows.com/abc",
            "https://example.org/?x=.push.apple.com",
            "https://localhost/abc",
            "https://127.0.0.1/abc",
            "https://[::1]/abc",
            "https://169.254.169.254/latest/meta-data",
        ] {
            assert_eq!(read(endpoint).err().unwrap().code, "unsupported");
        }
        let long = format!("https://web.push.apple.com/{}", "a".repeat(2_000));
        for endpoint in [
            "",
            "abc",
            "http://fcm.googleapis.com/fcm/send/abc",
            "https://fcm.googleapis.com:8443/fcm/send/abc",
            "https://ich@fcm.googleapis.com/fcm/send/abc",
            "https://ich:geheim@fcm.googleapis.com/fcm/send/abc",
            "https://fcm.googleapis.com/fcm/send/abc#stelle",
            "ftp://web.push.apple.com/abc",
            &long,
        ] {
            assert_eq!(read(endpoint).err().unwrap().code, "invalid_input");
        }
    }

    #[test]
    fn keys_that_cannot_encrypt_are_refused() {
        let given = |p256dh: &str, auth: &str| {
            Target::read(json!({
                "endpoint": "https://web.push.apple.com/abc",
                "p256dh": p256dh,
                "auth": auth,
            }))
        };
        let padded = given(&format!("{KEY}="), &format!("{AUTH}=="));
        assert!(padded.ok() == Some(target("https://web.push.apple.com/abc")));

        let off_the_curve = encode([&[4_u8][..], &[7; 64]].concat());
        for (p256dh, auth) in [
            ("", AUTH),
            (KEY, ""),
            (AUTH, AUTH),
            (KEY, KEY),
            (&KEY[..80], AUTH),
            (&off_the_curve, AUTH),
            ("kein base64!", AUTH),
        ] {
            assert_eq!(given(p256dh, auth).err().unwrap().code, "invalid_input");
        }
        for given in [Value::Null, json!("abc"), json!({ "endpoint": 7 })] {
            assert_eq!(Target::read(given).err().unwrap().code, "invalid_input");
        }
    }

    #[test]
    fn the_key_is_private_and_outlives_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let (first, is_new) = Push::open(dir.path()).unwrap();
        assert!(is_new);
        assert_eq!(first.public_key().len(), 87);
        let (again, is_new) = Push::open(dir.path()).unwrap();
        assert!(!is_new);
        assert_eq!(first.public_key(), again.public_key());

        let path = dir.path().join(KEY_FILE);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        fs::write(&path, "kaputt").unwrap();
        let (replaced, is_new) = Push::open(dir.path()).unwrap();
        assert!(is_new);
        assert_ne!(first.public_key(), replaced.public_key());
    }

    #[tokio::test]
    async fn a_message_arrives_encrypted_and_signed() {
        let service = service(ResponseTemplate::new(201)).await;
        let dir = tempfile::tempdir().unwrap();
        let (push, _) = Push::open(dir.path()).unwrap();
        let target = target(&format!("{}/send/abc", service.uri()));
        assert!(push.send(CONTACT, &target, &message()).await.unwrap());

        let received = service.received_requests().await.unwrap();
        let [request] = &received[..] else {
            panic!("genau eine Anfrage erwartet");
        };
        let header = |name: &str| request.headers[name].to_str().unwrap().to_owned();
        assert_eq!(header("content-encoding"), "aes128gcm");
        assert_eq!(header("ttl"), "86400");
        assert_eq!(header("urgency"), "high");
        assert_eq!(
            open(&request.body),
            json!({
                "title": "Ziel erreicht",
                "body": "★ Karambit\n1.234,50 € bei Skinport",
                "tag": "goal:7",
                "item": "★ Karambit",
                "view": null,
            })
        );

        let permission = header("authorization");
        let permission = permission.strip_prefix("vapid t=").unwrap();
        let (token, key) = permission.split_once(", k=").unwrap();
        assert_eq!(key, push.public_key());
        let (signed, signature) = token.rsplit_once('.').unwrap();
        let key: [u8; 65] = decode(key).unwrap();
        let signature: [u8; 64] = decode(signature).unwrap();
        signature::UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, key)
            .verify(signed.as_bytes(), &signature)
            .unwrap();
        let (head, claims) = signed.split_once('.').unwrap();
        let read = |part: &str| -> Value {
            serde_json::from_slice(&BASE64_URL_SAFE_NO_PAD.decode(part).unwrap()).unwrap()
        };
        assert_eq!(read(head), json!({ "typ": "JWT", "alg": "ES256" }));
        let claims = read(claims);
        assert_eq!(claims["aud"], json!(service.uri()));
        assert_eq!(claims["sub"], json!(CONTACT));
        let left = claims["exp"].as_i64().unwrap() - now_ms() / 1000;
        assert!((1..=24 * 60 * 60).contains(&left));
    }

    #[tokio::test]
    async fn answers_tell_whether_the_target_is_gone() {
        let dir = tempfile::tempdir().unwrap();
        let (push, _) = Push::open(dir.path()).unwrap();
        for status in [404, 410] {
            let service = service(ResponseTemplate::new(status)).await;
            let target = target(&format!("{}/send/abc", service.uri()));
            assert!(!push.send(CONTACT, &target, &message()).await.unwrap());
        }
        let elsewhere = service(ResponseTemplate::new(201)).await;
        let moved = ResponseTemplate::new(307)
            .insert_header("Location", format!("{}/send/abc", elsewhere.uri()));
        for answer in [
            moved,
            ResponseTemplate::new(403),
            ResponseTemplate::new(413),
            ResponseTemplate::new(429),
            ResponseTemplate::new(503),
        ] {
            let service = service(answer).await;
            let target = target(&format!("{}/send/abc", service.uri()));
            assert!(push.send(CONTACT, &target, &message()).await.is_err());
        }
        assert!(elsewhere.received_requests().await.unwrap().is_empty());
    }
}
