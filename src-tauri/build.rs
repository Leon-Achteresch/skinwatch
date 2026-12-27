use std::{env, process::Command};

const BRIDGE_SOURCES: [&str; 2] = ["../widget/Bridge.swift", "../widget/SnapshotFile.swift"];

fn main() {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        build_widget_bridge();
    }
    tauri_build::build();
}

fn build_widget_bridge() {
    for source in BRIDGE_SOURCES {
        println!("cargo:rerun-if-changed={source}");
    }
    let out = env::var("OUT_DIR").expect("cargo sets OUT_DIR");
    let arch = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        _ => "x86_64",
    };
    let status = Command::new("xcrun")
        .args([
            "swiftc",
            "-parse-as-library",
            "-emit-library",
            "-static",
            "-O",
        ])
        .args([
            "-module-name",
            "WidgetBridge",
            "-target",
            &format!("{arch}-apple-macos14.0"),
        ])
        .args(BRIDGE_SOURCES)
        .args(["-o", &format!("{out}/libwidgetbridge.a")])
        .status()
        .expect("the Xcode command line tools are needed for the widget bridge");
    assert!(status.success(), "swiftc could not build the widget bridge");
    println!("cargo:rustc-link-search=native={out}");
    println!("cargo:rustc-link-search=native=/usr/lib/swift");
    println!("cargo:rustc-link-lib=static=widgetbridge");
    println!("cargo:rustc-link-lib=framework=WidgetKit");
}
