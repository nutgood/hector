use std::path::PathBuf;

use tauri::Theme;

use crate::server_url::UrlPolicy;

#[derive(Debug, Default, Clone)]
pub struct DevOptions {
    pub policy: UrlPolicy,
    pub server: Option<String>,
    pub start_path: Option<String>,
    pub config_dir: Option<PathBuf>,
    pub external_log: Option<PathBuf>,
    pub theme: Option<Theme>,
}

#[cfg(debug_assertions)]
pub fn options() -> DevOptions {
    let var = |name: &str| std::env::var(name).ok().filter(|value| !value.is_empty());
    DevOptions {
        policy: UrlPolicy {
            allow_http_localhost: var("HECTOR_DESKTOP_ALLOW_HTTP_LOCALHOST").as_deref()
                == Some("1"),
        },
        server: var("HECTOR_DESKTOP_SERVER"),
        start_path: var("HECTOR_DESKTOP_START_PATH").filter(|path| path.starts_with('/')),
        config_dir: var("HECTOR_DESKTOP_CONFIG_DIR").map(PathBuf::from),
        external_log: var("HECTOR_DESKTOP_OPEN_EXTERNAL_LOG").map(PathBuf::from),
        theme: match var("HECTOR_DESKTOP_THEME").as_deref() {
            Some("dark") => Some(Theme::Dark),
            Some("light") => Some(Theme::Light),
            _ => None,
        },
    }
}

#[cfg(not(debug_assertions))]
pub fn options() -> DevOptions {
    DevOptions::default()
}
