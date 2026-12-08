use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Mutex, MutexGuard};

use tauri::ipc::CapabilityBuilder;
use tauri::menu::CheckMenuItem;
use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry};
use tauri_plugin_global_shortcut::GlobalShortcutExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

use crate::bridge::{NOTIFICATION_TITLE, badge_label, notification_body};
use crate::dev::DevOptions;
use crate::links::{Destination, destination_url, sign_in_url};
use crate::navigation::{Navigation, decide, decide_local_only, decide_new_window};
use crate::server_url::{origin_of, parse_server};
use crate::settings::{self, Settings, parse_shortcut};

pub const MAIN: &str = "main";
pub const SETTINGS: &str = "settings";
pub const TRAY: &str = "tray";
const SETUP_PAGE: &str = "setup.html";
const SETTINGS_PAGE: &str = "settings.html";
const SETTINGS_FILE: &str = "settings.conf";
const REMOTE_PERMISSIONS: [&str; 4] = [
    "allow-open-external",
    "allow-set-badge",
    "allow-notify",
    "allow-show-window",
];

pub struct Shell {
    pub dev: DevOptions,
    config_path: Option<PathBuf>,
    settings: Mutex<Settings>,
    granted: Mutex<HashSet<String>>,
    notifications: Mutex<HashMap<i32, String>>,
    next_notification: AtomicI32,
    sign_in_pending: AtomicBool,
    autostart_item: Mutex<Option<CheckMenuItem<Wry>>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl Shell {
    pub fn load(app: &AppHandle, dev: DevOptions) -> Self {
        let config_dir = dev
            .config_dir
            .clone()
            .or_else(|| app.path().app_config_dir().ok());
        let config_path = config_dir.map(|dir| dir.join(SETTINGS_FILE));
        let text = config_path
            .as_ref()
            .and_then(|path| fs::read_to_string(path).ok())
            .unwrap_or_default();
        let mut loaded = settings::parse(&text, dev.policy);
        if let Some(server) = dev
            .server
            .as_deref()
            .and_then(|value| parse_server(value, dev.policy).ok())
        {
            loaded.server = Some(server);
        }
        Self {
            dev,
            config_path,
            settings: Mutex::new(loaded),
            granted: Mutex::new(HashSet::new()),
            notifications: Mutex::new(HashMap::new()),
            next_notification: AtomicI32::new(1),
            sign_in_pending: AtomicBool::new(false),
            autostart_item: Mutex::new(None),
        }
    }

    pub fn server(&self) -> Option<Url> {
        lock(&self.settings).server.clone()
    }

    pub fn shortcut(&self) -> String {
        lock(&self.settings).shortcut.clone()
    }

    pub fn set_autostart_item(&self, item: CheckMenuItem<Wry>) {
        *lock(&self.autostart_item) = Some(item);
    }

    pub fn reflect_autostart(&self, enabled: bool) {
        if let Some(item) = lock(&self.autostart_item).as_ref() {
            let _ = item.set_checked(enabled);
        }
    }

    fn update(&self, change: impl FnOnce(&mut Settings)) -> Result<(), String> {
        let mut current = lock(&self.settings);
        settings::commit(&mut current, change, |next| self.write(next))
    }

    fn write(&self, next: &Settings) -> Result<(), String> {
        let Some(path) = &self.config_path else {
            return Err("No place to save settings · no_config_dir".to_owned());
        };
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)
                .map_err(|_| "Couldn't save settings · write_failed".to_owned())?;
        }
        fs::write(path, settings::render(next))
            .map_err(|_| "Couldn't save settings · write_failed".to_owned())
    }

    pub fn expect_sign_in(&self) {
        self.sign_in_pending.store(true, Ordering::Relaxed);
    }
}

pub fn shell(app: &AppHandle) -> tauri::State<'_, Shell> {
    app.state::<Shell>()
}

fn bundled_url(page: &str) -> Url {
    Url::parse(&format!("tauri://localhost/{page}"))
        .unwrap_or_else(|_| unreachable!("static bundled page URL"))
}

pub fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN)
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = main_window(app) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn open_external(app: &AppHandle, url: &Url) {
    if let Some(log) = &shell(app).dev.external_log {
        if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(log) {
            let _ = writeln!(file, "{url}");
        }
        return;
    }
    let _ = app.opener().open_url(url.as_str(), None::<&str>);
}

fn grant(app: &AppHandle, server: &Url) {
    let origin = origin_of(server);
    let state = shell(app);
    let mut granted = lock(&state.granted);
    if granted.contains(&origin) {
        return;
    }
    let mut capability = CapabilityBuilder::new(format!("server-{}", granted.len()))
        .remote(format!("{origin}/*"))
        .local(false)
        .window(MAIN);
    for permission in REMOTE_PERMISSIONS {
        capability = capability.permission(permission);
    }
    if app.add_capability(capability).is_ok() {
        granted.insert(origin);
    }
}

fn new_window_handler(
    app: &AppHandle,
) -> impl Fn(Url, NewWindowFeatures) -> NewWindowResponse<Wry> + Send + 'static {
    let handle = app.clone();
    move |target, _features| {
        if decide_new_window(&target) == Navigation::OpenExternally {
            open_external(&handle, &target);
        }
        NewWindowResponse::Deny
    }
}

pub fn create_main_window(app: &AppHandle) -> tauri::Result<()> {
    let server = shell(app).server();
    let url = match &server {
        Some(server) => {
            grant(app, server);
            let start = shell(app)
                .dev
                .start_path
                .as_deref()
                .and_then(|path| server.join(path).ok());
            WebviewUrl::External(
                start.unwrap_or_else(|| destination_url(server, &Destination::Home)),
            )
        }
        None => WebviewUrl::App(SETUP_PAGE.into()),
    };
    let handle = app.clone();
    let window = WebviewWindowBuilder::new(app, MAIN, url)
        .title("Hector")
        .inner_size(1280.0, 820.0)
        .min_inner_size(760.0, 560.0)
        .theme(shell(app).dev.theme)
        .on_navigation(
            move |target| match decide(target, shell(&handle).server().as_ref()) {
                Navigation::Allow => true,
                Navigation::OpenExternally => {
                    open_external(&handle, target);
                    false
                }
                Navigation::Block => false,
            },
        )
        .on_new_window(new_window_handler(app))
        .build()?;
    window.set_focus()
}

pub fn open_settings(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(SETTINGS) {
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    let handle = app.clone();
    let built = WebviewWindowBuilder::new(app, SETTINGS, WebviewUrl::App(SETTINGS_PAGE.into()))
        .title("Hector Settings")
        .inner_size(600.0, 600.0)
        .resizable(false)
        .minimizable(false)
        .theme(shell(app).dev.theme)
        .on_navigation(move |target| match decide_local_only(target) {
            Navigation::Allow => true,
            Navigation::OpenExternally => {
                open_external(&handle, target);
                false
            }
            Navigation::Block => false,
        })
        .on_new_window(new_window_handler(app))
        .build();
    if let Ok(window) = built {
        let _ = window.set_focus();
    }
}

fn close_settings(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(SETTINGS) {
        let _ = window.close();
    }
}

pub fn open_setup(app: &AppHandle) {
    close_settings(app);
    if let Some(window) = main_window(app) {
        let _ = window.navigate(bundled_url(SETUP_PAGE));
    }
    show_main(app);
}

pub fn go(app: &AppHandle, destination: &Destination) {
    let Some(server) = shell(app).server() else {
        open_setup(app);
        return;
    };
    if let Some(window) = main_window(app) {
        let target = destination_url(&server, destination);
        let already_there = window
            .url()
            .is_ok_and(|current| current.as_str() == target.as_str());
        if !already_there {
            let _ = window.navigate(target);
        }
    }
    show_main(app);
}

pub fn leave_setup(app: &AppHandle) {
    go(app, &Destination::Home);
}

pub fn apply_server(app: &AppHandle, server: Url) -> Result<(), String> {
    shell(app).update(|current| current.server = Some(server.clone()))?;
    grant(app, &server);
    close_settings(app);
    if let Some(window) = main_window(app) {
        let _ = window.navigate(destination_url(&server, &Destination::Home));
    }
    show_main(app);
    Ok(())
}

pub fn register_shortcut(app: &AppHandle, value: &str) -> Result<(), String> {
    let shortcut = parse_shortcut(value)
        .ok_or_else(|| "Use a modifier with a key · invalid_shortcut".to_owned())?;
    app.global_shortcut()
        .register(shortcut)
        .map_err(|_| "Another app already uses that shortcut · shortcut_taken".to_owned())
}

pub fn replace_shortcut(app: &AppHandle, value: &str) -> Result<String, String> {
    let next = parse_shortcut(value)
        .ok_or_else(|| "Use a modifier with a key · invalid_shortcut".to_owned())?;
    let previous = shell(app).shortcut();
    if parse_shortcut(&previous).is_some_and(|current| current.id() == next.id()) {
        return Ok(previous);
    }
    let shortcuts = app.global_shortcut();
    let _ = shortcuts.unregister_all();
    if let Err(message) = register_shortcut(app, value) {
        let _ = register_shortcut(app, &previous);
        return Err(message);
    }
    let normalized = value.trim().to_owned();
    shell(app).update(|current| current.shortcut = normalized.clone())?;
    Ok(normalized)
}

pub fn toggle_from_shortcut(app: &AppHandle) {
    let Some(window) = main_window(app) else {
        return;
    };
    let in_front = window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false);
    if in_front {
        let _ = window.hide();
        return;
    }
    go(app, &Destination::NewChat);
}

pub fn handle_deep_links(app: &AppHandle, links: &[Url]) {
    let Some(server) = shell(app).server() else {
        return;
    };
    let Some(code) = links
        .iter()
        .find_map(|link| crate::links::auth_code(link.as_str()))
    else {
        return;
    };
    if !shell(app).sign_in_pending.swap(false, Ordering::Relaxed) {
        return;
    }
    if let Some(window) = main_window(app) {
        let _ = window.navigate(sign_in_url(&server, &code));
    }
    show_main(app);
}

pub fn set_badge(app: &AppHandle, count: u32) {
    let label = badge_label(count);
    if let Some(tray) = app.tray_by_id(TRAY) {
        let _ = tray.set_title(label.as_deref());
    }
    if let Some(window) = main_window(app) {
        let _ = window.set_badge_count((count > 0).then_some(i64::from(count)));
    }
}

pub fn notify(app: &AppHandle, kind: &str, item_id: &str) -> Result<(), String> {
    let body = notification_body(kind).ok_or_else(|| "unknown notification kind".to_owned())?;
    if !crate::links::is_uuid(item_id) {
        return Err("invalid inbox item".to_owned());
    }
    let in_front = main_window(app).is_some_and(|window| {
        window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false)
    });
    if in_front {
        return Ok(());
    }
    let shell = shell(app);
    let id = shell.next_notification.fetch_add(1, Ordering::Relaxed);
    lock(&shell.notifications).insert(id, item_id.to_owned());
    app.notification()
        .builder()
        .id(id)
        .title(NOTIFICATION_TITLE)
        .body(body)
        .show()
        .map_err(|_| "notification failed".to_owned())
}

pub fn open_notified_item(app: &AppHandle, notification_id: i32) {
    let item = lock(&shell(app).notifications).remove(&notification_id);
    match item {
        Some(item) => go(app, &Destination::InboxItem(item)),
        None => go(app, &Destination::Inbox),
    }
}
