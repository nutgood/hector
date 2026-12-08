use std::process::Command;

const COMMANDS: &[&str] = &[
    "open_external",
    "set_badge",
    "notify",
    "show_window",
    "save_server",
    "shell_state",
    "save_shortcut",
    "set_autostart",
    "change_server",
    "leave_setup",
];

fn build_pages() {
    println!("cargo:rerun-if-changed=../src");
    println!("cargo:rerun-if-changed=../scripts/build-pages.ts");
    let status = Command::new("bun")
        .args(["../scripts/build-pages.ts"])
        .status()
        .unwrap_or_else(|err| panic!("bun is needed to build the bundled pages: {err}"));
    assert!(status.success(), "building the bundled pages failed");
}

fn main() {
    build_pages();
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("tauri build step failed");
}
