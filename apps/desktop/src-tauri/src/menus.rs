use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuBuilder, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Wry};
use tauri_plugin_autostart::ManagerExt;

use crate::links::Destination;
use crate::shell::{self, TRAY, shell};

const OPEN: &str = "open";
const NEW_CHAT: &str = "new-chat";
const INBOX: &str = "inbox";
const PURSUITS: &str = "pursuits";
const SETTINGS: &str = "settings";
const CHANGE_SERVER: &str = "change-server";
const AUTOSTART: &str = "autostart";
const QUIT: &str = "quit";

fn tray_menu(app: &AppHandle) -> tauri::Result<(Menu<Wry>, CheckMenuItem<Wry>)> {
    let autostart_on = app.autolaunch().is_enabled().unwrap_or(false);
    let autostart = CheckMenuItem::with_id(
        app,
        AUTOSTART,
        "Start at Login",
        true,
        autostart_on,
        None::<&str>,
    )?;
    let menu = MenuBuilder::new(app)
        .item(&MenuItem::with_id(
            app,
            OPEN,
            "Open Hector",
            true,
            None::<&str>,
        )?)
        .item(&MenuItem::with_id(
            app,
            NEW_CHAT,
            "New Chat",
            true,
            None::<&str>,
        )?)
        .item(&MenuItem::with_id(app, INBOX, "Inbox", true, None::<&str>)?)
        .item(&MenuItem::with_id(
            app,
            PURSUITS,
            "Pursuits",
            true,
            None::<&str>,
        )?)
        .separator()
        .item(&MenuItem::with_id(
            app,
            SETTINGS,
            "Settings…",
            true,
            None::<&str>,
        )?)
        .item(&MenuItem::with_id(
            app,
            CHANGE_SERVER,
            "Change Server…",
            true,
            None::<&str>,
        )?)
        .item(&autostart)
        .separator()
        .item(&MenuItem::with_id(
            app,
            QUIT,
            "Quit Hector",
            true,
            Some("CmdOrCtrl+Q"),
        )?)
        .build()?;
    Ok((menu, autostart))
}

pub fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let (menu, autostart) = tray_menu(app)?;
    shell(app).set_autostart_item(autostart);
    TrayIconBuilder::with_id(TRAY)
        .icon(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
        .icon_as_template(true)
        .tooltip("Hector")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .build(app)?;
    Ok(())
}

pub fn build_app_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::default(app)?;
    let settings = MenuItem::with_id(app, SETTINGS, "Settings…", true, Some("CmdOrCtrl+,"))?;
    if let Some(app_menu) = menu
        .items()?
        .first()
        .and_then(|item| item.as_submenu().cloned())
    {
        app_menu.insert_items(&[&PredefinedMenuItem::separator(app)?, &settings], 1)?;
    }
    Ok(menu)
}

fn toggle_autostart(app: &AppHandle) {
    let launcher = app.autolaunch();
    let enabled = launcher.is_enabled().unwrap_or(false);
    let _ = if enabled {
        launcher.disable()
    } else {
        launcher.enable()
    };
    shell(app).reflect_autostart(launcher.is_enabled().unwrap_or(false));
}

pub fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        OPEN => shell::show_main(app),
        NEW_CHAT => shell::go(app, &Destination::NewChat),
        INBOX => shell::go(app, &Destination::Inbox),
        PURSUITS => shell::go(app, &Destination::Pursuits),
        SETTINGS => shell::open_settings(app),
        CHANGE_SERVER => shell::open_setup(app),
        AUTOSTART => toggle_autostart(app),
        QUIT => app.exit(0),
        _ => {}
    }
}
