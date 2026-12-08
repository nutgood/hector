mod bridge;
mod commands;
mod dev;
mod health;
mod links;
mod menus;
mod navigation;
mod server_url;
mod settings;
mod shell;

use tauri::{App, AppHandle, Manager, RunEvent, Window, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::ShortcutState;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_window_state::StateFlags;

use crate::shell::{MAIN, SETTINGS, Shell};

const TAP: &str = "tap";

fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle().clone();
    app.manage(Shell::load(&handle, dev::options()));
    app.set_menu(menus::build_app_menu(&handle)?)?;
    menus::build_tray(&handle)?;
    shell::create_main_window(&handle)?;

    if let Err(message) = shell::register_shortcut(&handle, &shell::shell(&handle).shortcut()) {
        eprintln!("hector: global shortcut not registered: {message}");
    }

    let on_tap = handle.clone();
    app.notification().on_action(move |performed| {
        if performed.action_id() == TAP
            && let Some(notification) = performed.notification()
        {
            shell::open_notified_item(&on_tap, notification.id());
        }
    })?;

    let on_link = handle.clone();
    app.deep_link()
        .on_open_url(move |event| shell::handle_deep_links(&on_link, &event.urls()));
    if let Ok(Some(links)) = app.deep_link().get_current() {
        shell::handle_deep_links(&handle, &links);
    }
    Ok(())
}

fn on_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event
        && window.label() == MAIN
    {
        api.prevent_close();
        let _ = window.hide();
    }
}

fn on_run_event(app: &AppHandle, event: RunEvent) {
    if let RunEvent::Reopen { .. } = event {
        shell::show_main(app);
    }
}

pub fn run() {
    let window_state = tauri_plugin_window_state::Builder::default()
        .with_state_flags(StateFlags::all() - StateFlags::VISIBLE)
        .with_denylist(&[SETTINGS])
        .build();
    let global_shortcut = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                shell::toggle_from_shortcut(app);
            }
        })
        .build();

    let app = tauri::Builder::default()
        .plugin(window_state)
        .plugin(global_shortcut)
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .invoke_handler(tauri::generate_handler![
            commands::open_external,
            commands::set_badge,
            commands::notify,
            commands::show_window,
            commands::save_server,
            commands::shell_state,
            commands::save_shortcut,
            commands::set_autostart,
            commands::change_server,
            commands::leave_setup,
        ])
        .on_menu_event(menus::on_menu_event)
        .on_window_event(on_window_event)
        .setup(setup)
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(on_run_event),
        Err(err) => {
            eprintln!("hector: failed to start: {err}");
            std::process::exit(1);
        }
    }
}
