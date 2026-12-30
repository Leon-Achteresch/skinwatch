use std::fs;

use super::*;
use crate::viewer::POLICY;

fn folder(data_dir: &Path) {
    let root = data_dir.join("3d");
    fs::create_dir_all(root.join("extracted")).unwrap();
    for (file, content) in [
        ("index.html", "seite"),
        ("extracted/ak 47.webp", "bild"),
        ("extracted/index.json", "lang"),
        ("extracted/index.json.br", "kurz"),
    ] {
        fs::write(root.join(file), content).unwrap();
    }
    std::os::unix::fs::symlink(data_dir.join("devices.json"), root.join("geraete.json")).unwrap();
}

async fn get(setup: &Setup, path: &str, accept: &str) -> String {
    let request = format!(
        "GET {path} HTTP/1.1\r\nHost: localhost\r\nAccept-Encoding: {accept}\r\nConnection: close\r\n\r\n"
    );
    setup.raw(&request).await
}

async fn link(setup: &Setup, session: &str) -> String {
    let answer = setup.call(session, "viewer_link", json!({})).await;
    assert_eq!(answer.status(), StatusCode::OK);
    let answer: Value = answer.json().await.unwrap();
    let url = Url::parse(answer["url"].as_str().unwrap()).unwrap();
    assert_eq!(url.host_str(), Some("localhost"));
    url.path().strip_suffix("/index.html").unwrap().to_owned()
}

#[tokio::test]
async fn the_3d_view_needs_a_link_from_a_signed_in_device() {
    let dir = TempDir::new().unwrap();
    folder(dir.path());
    let setup = start(dir.path(), None).await;
    let stranger = setup.post("/api/viewer_link").send().await.unwrap();
    expect_error(stranger, StatusCode::UNAUTHORIZED, "unpaired").await;

    let session = setup.sign_in().await;
    let base = link(&setup, &session).await;
    let forever = "cache-control: private, max-age=31536000, immutable";
    for (file, accept, expected) in [
        (
            "index.html",
            "gzip, br",
            [
                "content-type: text/html; charset=utf-8",
                "cache-control: no-cache",
                "content-length: 5",
                "\r\n\r\nseite",
            ],
        ),
        (
            "extracted/ak%2047.webp",
            "gzip, br",
            [
                "content-type: image/webp",
                forever,
                "content-length: 4",
                "\r\n\r\nbild",
            ],
        ),
        (
            "extracted/index.json?v=ab12",
            "gzip",
            [
                "content-type: application/json",
                forever,
                "vary: Accept-Encoding",
                "\r\n\r\nlang",
            ],
        ),
        (
            "extracted/index.json",
            "gzip, br;q=0.9",
            [
                "content-type: application/json",
                forever,
                "content-encoding: br",
                "\r\n\r\nkurz",
            ],
        ),
    ] {
        let answer = get(&setup, &format!("{base}/{file}"), accept).await;
        let policy = format!("content-security-policy: {POLICY}\r\n");
        let always = [
            policy.as_str(),
            "x-content-type-options: nosniff",
            "access-control-allow-origin: *",
        ];
        for part in expected.into_iter().chain(always) {
            assert!(answer.contains(part), "{file}: {part} fehlt in {answer}");
        }
    }
}

#[tokio::test]
async fn the_3d_view_never_leaves_its_folder() {
    let dir = TempDir::new().unwrap();
    folder(dir.path());
    let setup = start(dir.path(), None).await;
    let session = setup.sign_in().await;
    let base = link(&setup, &session).await;
    for path in [
        "/../devices.json",
        "/%2e%2e/devices.json",
        "/..%2fdevices.json",
        "/%252e%252e/devices.json",
        "/extracted/../../devices.json",
        "//etc/passwd",
        "/geraete.json",
        "/extracted",
        "/fehlt.webp",
    ] {
        let answer = get(&setup, &format!("{base}{path}"), "br").await;
        assert!(answer.starts_with("HTTP/1.1 404"), "{path}: {answer}");
    }
}

#[tokio::test]
async fn signing_out_closes_the_3d_view() {
    let dir = TempDir::new().unwrap();
    folder(dir.path());
    let setup = start(dir.path(), None).await;
    let session = setup.sign_in().await;
    let page = format!("{}/index.html", link(&setup, &session).await);
    assert_eq!(
        setup.get(&page).send().await.unwrap().status(),
        StatusCode::OK
    );
    let bye = setup.post("/api/logout").header("cookie", &session);
    assert_eq!(bye.send().await.unwrap().status(), StatusCode::OK);
    expect_error(
        setup.get(&page).send().await.unwrap(),
        StatusCode::NOT_FOUND,
        "not_found",
    )
    .await;
}

#[tokio::test]
async fn without_the_folder_there_is_no_link() {
    let dir = TempDir::new().unwrap();
    let setup = start(dir.path(), None).await;
    let session = setup.sign_in().await;
    let answer = setup.call(&session, "viewer_link", json!({})).await;
    expect_error(answer, StatusCode::NOT_FOUND, "viewer_unavailable").await;
}

#[tokio::test]
async fn sticker_pictures_need_the_link_and_a_known_name() {
    let dir = TempDir::new().unwrap();
    folder(dir.path());
    let setup = start(dir.path(), None).await;
    let session = setup.sign_in().await;
    let base = link(&setup, &session).await;
    let name = "Sticker%20%7C%201%2F2%20100%25%20%7C%20Rio%202022";
    let answer = get(&setup, &format!("{base}/sticker/{name}"), "gzip").await;
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    for expected in ["content-type: image/webp", "max-age=31536000", "WEBPbild"] {
        assert!(answer.contains(expected), "{expected} in {answer}");
    }
    for path in [
        format!("{base}/sticker/Seite"),
        format!("{base}/sticker/Unbekannt"),
        format!("/3d/falsch/sticker/{name}"),
    ] {
        let answer = get(&setup, &path, "gzip").await;
        assert!(answer.starts_with("HTTP/1.1 404"), "{path}: {answer}");
    }
}
