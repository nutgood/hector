use std::str::FromStr;

use tauri::Url;
use tauri_plugin_global_shortcut::{Modifiers, Shortcut};

use crate::server_url::{UrlPolicy, parse_server};

pub const DEFAULT_SHORTCUT: &str = "Alt+Space";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settings {
    pub server: Option<Url>,
    pub shortcut: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            server: None,
            shortcut: DEFAULT_SHORTCUT.to_owned(),
        }
    }
}

pub fn parse_shortcut(value: &str) -> Option<Shortcut> {
    let shortcut = Shortcut::from_str(value.trim()).ok()?;
    let modifiers = Modifiers::ALT | Modifiers::CONTROL | Modifiers::SUPER | Modifiers::META;
    shortcut.mods.intersects(modifiers).then_some(shortcut)
}

pub fn commit(
    current: &mut Settings,
    change: impl FnOnce(&mut Settings),
    write: impl FnOnce(&Settings) -> Result<(), String>,
) -> Result<(), String> {
    let mut next = current.clone();
    change(&mut next);
    write(&next)?;
    *current = next;
    Ok(())
}

pub fn parse(text: &str, policy: UrlPolicy) -> Settings {
    let mut settings = Settings::default();
    for line in text.lines() {
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        match key.trim() {
            "server" => settings.server = parse_server(value, policy).ok(),
            "shortcut" if parse_shortcut(value).is_some() => {
                settings.shortcut = value.trim().to_owned()
            }
            _ => {}
        }
    }
    settings
}

pub fn render(settings: &Settings) -> String {
    let mut text = String::new();
    if let Some(server) = &settings.server {
        text.push_str(&format!("server={}\n", server.as_str()));
    }
    text.push_str(&format!("shortcut={}\n", settings.shortcut));
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    const RELEASE: UrlPolicy = UrlPolicy {
        allow_http_localhost: false,
    };

    #[test]
    fn a_failed_write_keeps_the_previous_settings() {
        let before = Settings::default();
        let server = Url::parse("https://hector.example.org/").unwrap();
        let mut current = before.clone();
        let failed = commit(
            &mut current,
            |next| next.server = Some(server.clone()),
            |_| Err("write_failed".to_owned()),
        );
        assert_eq!(failed, Err("write_failed".to_owned()));
        assert_eq!(current, before);

        let mut written = None;
        let saved = commit(
            &mut current,
            |next| next.server = Some(server.clone()),
            |next| {
                written = Some(next.clone());
                Ok(())
            },
        );
        assert_eq!(saved, Ok(()));
        assert_eq!(current.server.as_ref(), Some(&server));
        assert_eq!(written.as_ref(), Some(&current));
    }

    #[test]
    fn round_trips() {
        let settings = Settings {
            server: Some(Url::parse("https://hector.example.org/").unwrap()),
            shortcut: "Super+Shift+KeyH".to_owned(),
        };
        assert_eq!(parse(&render(&settings), RELEASE), settings);
    }

    #[test]
    fn ignores_bad_lines() {
        let cases = [
            ("", Settings::default()),
            (
                "garbage\nserver=http://hector.example.org\nshortcut=Space\n",
                Settings::default(),
            ),
            ("server=http://localhost:19310\n", Settings::default()),
            (
                "server = https://hector.example.org\nunknown=1\n",
                Settings {
                    server: Some(Url::parse("https://hector.example.org/").unwrap()),
                    ..Settings::default()
                },
            ),
        ];
        for (text, expected) in cases {
            assert_eq!(parse(text, RELEASE), expected, "{text:?}");
        }
    }

    #[test]
    fn shortcuts_need_a_modifier() {
        let cases = [
            ("Alt+Space", true),
            ("CommandOrControl+Shift+KeyH", true),
            ("Super+Digit1", true),
            ("Shift+KeyH", false),
            ("Space", false),
            ("Alt+", false),
            ("Alt+NotAKey", false),
            ("", false),
        ];
        for (input, expected) in cases {
            assert_eq!(parse_shortcut(input).is_some(), expected, "{input:?}");
        }
    }
}
