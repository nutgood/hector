use tauri::{AppHandle, Url, Webview};
use tauri_plugin_autostart::ManagerExt;

use crate::health;
use crate::links::is_sign_in_start;
use crate::navigation::is_bundled_page;
use crate::server_url::{is_external_https, parse_server, same_origin};
use crate::shell::{self, shell};

const FORBIDDEN: &str = "forbidden";

fn caller_url(webview: &Webview) -> Result<Url, String> {
    webview.url().map_err(|_| FORBIDDEN.to_owned())
}

fn require_server_caller(app: &AppHandle, webview: &Webview) -> Result<Url, String> {
    let caller = caller_url(webview)?;
    match shell(app).server() {
        Some(server) if same_origin(&caller, &server) => Ok(server),
        _ => Err(FORBIDDEN.to_owned()),
    }
}

fn require_bundled_caller(webview: &Webview) -> Result<(), String> {
    if is_bundled_page(&caller_url(webview)?) {
        Ok(())
    } else {
        Err(FORBIDDEN.to_owned())
    }
}

#[tauri::command]
pub fn open_external(app: AppHandle, webview: Webview, url: String) -> Result<(), String> {
    let server = require_server_caller(&app, &webview)?;
    let target = Url::parse(&url).map_err(|_| "invalid url".to_owned())?;
    let dev_server_link =
        shell(&app).dev.policy.allow_http_localhost && same_origin(&target, &server);
    if !is_external_https(&target) && !dev_server_link {
        return Err("only https links open externally".to_owned());
    }
    if is_sign_in_start(&target, &server) {
        shell(&app).expect_sign_in();
    }
    shell::open_external(&app, &target);
    Ok(())
}

#[tauri::command]
pub fn set_badge(app: AppHandle, webview: Webview, count: u32) -> Result<(), String> {
    require_server_caller(&app, &webview)?;
    shell::set_badge(&app, count);
    Ok(())
}

#[tauri::command]
pub fn notify(
    app: AppHandle,
    webview: Webview,
    kind: String,
    item_id: String,
) -> Result<(), String> {
    require_server_caller(&app, &webview)?;
    shell::notify(&app, &kind, &item_id)
}

#[tauri::command]
pub fn show_window(app: AppHandle, webview: Webview) -> Result<(), String> {
    require_server_caller(&app, &webview)?;
    shell::show_main(&app);
    Ok(())
}

async fn checked_server(app: &AppHandle, input: &str) -> Result<Url, String> {
    let policy = shell(app).dev.policy;
    let server = parse_server(input, policy).map_err(|err| err.message().to_owned())?;
    let probe = server.clone();
    tauri::async_runtime::spawn_blocking(move || health::check(&probe, policy))
        .await
        .map_err(|_| "Couldn't reach that server · unreachable".to_owned())?
        .map_err(|err| err.message().to_owned())?;
    Ok(server)
}

#[tauri::command]
pub async fn save_server(app: AppHandle, webview: Webview, url: String) -> Result<(), String> {
    require_bundled_caller(&webview)?;
    let server = checked_server(&app, &url).await?;
    shell::apply_server(&app, server)
}

#[tauri::command]
pub fn shell_state(
    app: AppHandle,
    webview: Webview,
) -> Result<(Option<String>, String, bool, bool), String> {
    require_bundled_caller(&webview)?;
    let shell = shell(&app);
    let autostart = app.autolaunch().is_enabled().unwrap_or(false);
    Ok((
        shell.server().map(|server| server.to_string()),
        shell.shortcut(),
        autostart,
        shell.dev.policy.allow_http_localhost,
    ))
}

#[tauri::command]
pub fn save_shortcut(app: AppHandle, webview: Webview, shortcut: String) -> Result<String, String> {
    require_bundled_caller(&webview)?;
    shell::replace_shortcut(&app, &shortcut)
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, webview: Webview, enabled: bool) -> Result<bool, String> {
    require_bundled_caller(&webview)?;
    let launcher = app.autolaunch();
    let result = if enabled {
        launcher.enable()
    } else {
        launcher.disable()
    };
    let actual = launcher.is_enabled().unwrap_or(false);
    shell(&app).reflect_autostart(actual);
    result
        .map(|()| actual)
        .map_err(|_| "Couldn't change the login item · autostart_failed".to_owned())
}

#[tauri::command]
pub fn change_server(app: AppHandle, webview: Webview) -> Result<(), String> {
    require_bundled_caller(&webview)?;
    shell::open_setup(&app);
    Ok(())
}

#[tauri::command]
pub fn leave_setup(app: AppHandle, webview: Webview) -> Result<(), String> {
    require_bundled_caller(&webview)?;
    shell::leave_setup(&app);
    Ok(())
}
