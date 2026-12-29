use std::io;
use std::path::{Path as FilePath, PathBuf};
use std::sync::Arc;

use axum::Extension;
use axum::body::{Body, Bytes};
use axum::extract::{Path, State};
use axum::http::header::{
    ACCEPT_ENCODING, ACCESS_CONTROL_ALLOW_ORIGIN, CACHE_CONTROL, CONTENT_ENCODING, CONTENT_LENGTH,
    CONTENT_SECURITY_POLICY, CONTENT_TYPE, VARY,
};
use axum::http::{HeaderMap, HeaderValue};
use axum::response::{IntoResponse, Response};
use skinwatch_core::now_ms;
use skinwatch_core::types::UnixMs;
use skinwatch_engine::kind_of_picture;
use subtle::ConstantTimeEq;
use tokio::fs::File;
use tokio::io::AsyncReadExt;

use crate::devices::{Device, Devices};
use crate::routes::Failure;
use crate::{Peer, Shared};

const MAPS: &str = "maps/";
const PAGE: &str = "index.html";
const BLOCK_MS: UnixMs = 30 * 24 * 60 * 60 * 1000;
const CHUNK: usize = 64 * 1024;
const FOREVER: &str = "private, max-age=31536000, immutable";
pub const POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; \
    img-src 'self' blob: data:; base-uri 'none'; form-action 'none'; \
    frame-ancestors 'self' tauri://localhost http://tauri.localhost https://tauri.localhost";

pub fn link(shared: &Shared, device: &str) -> Option<String> {
    let page = shared.viewer_dir.as_ref()?.join(PAGE);
    let token = page
        .is_file()
        .then(|| sign(&shared.devices(), device, now_ms()))??;
    Some(format!("{}/3d/{token}/{PAGE}", shared.url()))
}

fn sign(devices: &Devices, device: &str, now: UnixMs) -> Option<String> {
    let until = (now / BLOCK_MS + 2) * BLOCK_MS;
    let proof = devices.sign(device, &format!("3d.{until}"))?;
    Some(format!("{device}.{until}.{proof}"))
}

fn visitor<'a>(devices: &'a Devices, token: &str, now: UnixMs) -> Option<&'a Device> {
    let parts: Vec<&str> = token.split('.').collect();
    let [device, until, proof] = parts[..] else {
        return None;
    };
    let end: UnixMs = until.parse().ok()?;
    let expected = devices.sign(device, &format!("3d.{until}"))?;
    let is_valid = now < end && bool::from(expected.as_bytes().ct_eq(proof.as_bytes()));
    devices.get(device).filter(|_| is_valid)
}

fn mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript",
        "css" => "text/css",
        "json" => "application/json",
        "glsl" | "md" | "txt" => "text/plain; charset=utf-8",
        "webp" => "image/webp",
        "png" => "image/png",
        _ => "application/octet-stream",
    }
}

async fn open(root: PathBuf, path: &str) -> io::Result<(File, u64)> {
    let root = tokio::fs::canonicalize(root).await?;
    let found = tokio::fs::canonicalize(root.join(path)).await?;
    let file = File::open(&found).await?;
    let known = file.metadata().await?;
    if !found.starts_with(&root) || !known.is_file() {
        return Err(io::ErrorKind::NotFound.into());
    }
    Ok((file, known.len()))
}

fn is_plain(path: &str) -> bool {
    !path.contains(['%', '\\', '\0'])
        && FilePath::new(path).is_relative()
        && path
            .split('/')
            .all(|part| !part.is_empty() && !part.starts_with('.'))
}

fn enter(shared: &Shared, peer: &Peer, token: &str) -> Option<Option<String>> {
    let devices = shared.devices();
    let device = visitor(&devices, token, now_ms())?;
    peer.welcome(device);
    Some(device.guest().map(Into::into))
}

pub async fn sticker(
    State(shared): State<Arc<Shared>>,
    Extension(peer): Extension<Peer>,
    Path((token, name)): Path<(String, String)>,
) -> Result<Response, Failure> {
    let guest = shared.viewer_dir.as_ref();
    let guest = guest
        .filter(|_| name.starts_with("Sticker | "))
        .and_then(|_| enter(&shared, &peer, &token));
    let guest = guest.ok_or_else(Failure::not_found)?;
    let picture = shared.backend.picture(guest, name).await;
    let picture = picture.map_err(|_| Failure::not_found())?;
    let kind = kind_of_picture(&picture).ok_or_else(Failure::not_found)?;
    let headers = [
        (CONTENT_TYPE, kind),
        (CACHE_CONTROL, FOREVER),
        (CONTENT_SECURITY_POLICY, POLICY),
    ];
    Ok((headers, picture).into_response())
}

pub async fn file(
    State(shared): State<Arc<Shared>>,
    Extension(peer): Extension<Peer>,
    Path((token, path)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Response, Failure> {
    let root = shared
        .viewer_dir
        .clone()
        .filter(|_| is_plain(&path) && enter(&shared, &peer, &token).is_some())
        .ok_or_else(Failure::not_found)?;
    let packed = headers
        .get_all(ACCEPT_ENCODING)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|coding| {
            coding
                .split(';')
                .next()
                .is_some_and(|name| name.trim() == "br")
        });
    let small = match packed {
        true => open(root.clone(), &format!("{path}.br")).await.ok(),
        false => None,
    };
    let is_small = small.is_some();
    let (file, length) = match small {
        Some(found) => found,
        None => open(root, &path).await.map_err(|_| Failure::not_found())?,
    };
    let chunks = futures::stream::try_unfold(file, async |mut file| {
        let mut chunk = vec![0; CHUNK];
        let read = file.read(&mut chunk).await?;
        chunk.truncate(read);
        Ok::<_, io::Error>((read > 0).then(|| (Bytes::from(chunk), file)))
    });
    let cache = if path == PAGE { "no-cache" } else { FOREVER };
    let mut response = Body::from_stream(chunks).into_response();
    let headers = response.headers_mut();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static(mime(&path)));
    headers.insert(CONTENT_LENGTH, length.into());
    headers.insert(CACHE_CONTROL, HeaderValue::from_static(cache));
    headers.insert(CONTENT_SECURITY_POLICY, HeaderValue::from_static(POLICY));
    headers.insert(VARY, HeaderValue::from_static("Accept-Encoding"));
    if path.starts_with(MAPS) {
        headers.insert(ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    }
    if is_small {
        headers.insert(CONTENT_ENCODING, HeaderValue::from_static("br"));
    }
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_is_bound_to_its_device_and_stays_the_same_for_a_whole_block() {
        let dir = tempfile::tempdir().unwrap();
        let mut devices = Devices::open(dir.path(), 0).unwrap();
        let (_, mac) = devices.add("Mac", None, 0).unwrap();
        let (_, phone) = devices.add("Handy", None, 0).unwrap();
        let token = sign(&devices, &mac.id, BLOCK_MS / 2).unwrap();
        assert_eq!(sign(&devices, &mac.id, BLOCK_MS - 1), Some(token.clone()));
        assert_ne!(sign(&devices, &mac.id, BLOCK_MS), Some(token.clone()));
        let known = visitor(&devices, &token, 2 * BLOCK_MS - 1);
        assert_eq!(known, Some(&mac));
        assert_eq!(visitor(&devices, &token, 2 * BLOCK_MS), None);
        let forged = [
            token.replace(&mac.id, &phone.id),
            token.replace(&(2 * BLOCK_MS).to_string(), &(9 * BLOCK_MS).to_string()),
            token[..token.len() - 1].to_owned(),
            format!("{token}.x"),
            format!("{}..", mac.id),
            String::new(),
        ];
        for token in forged {
            assert_eq!(visitor(&devices, &token, BLOCK_MS), None, "{token}");
        }
        devices.remove(&mac.id).unwrap();
        assert_eq!(visitor(&devices, &token, BLOCK_MS), None);
        assert_eq!(sign(&devices, &mac.id, BLOCK_MS), None);
    }

    #[test]
    fn only_plain_paths_reach_the_folder() {
        for path in ["index.html", "extracted/game/a b/c'd-1.webp"] {
            assert!(is_plain(path), "{path}");
        }
        for path in [
            "",
            "/etc/passwd",
            "../devices.json",
            "a/../../devices.json",
            "a//b",
            ".env",
            "a/.git/config",
            "a\\..\\b",
            "%2e%2e/devices.json",
        ] {
            assert!(!is_plain(path), "{path}");
        }
    }
}
