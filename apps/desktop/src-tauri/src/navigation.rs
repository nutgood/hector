use tauri::Url;

use crate::server_url::{is_external_https, same_origin};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Navigation {
    Allow,
    OpenExternally,
    Block,
}

pub fn is_bundled_page(url: &Url) -> bool {
    url.scheme() == "tauri" && url.host_str() == Some("localhost")
}

pub fn decide(target: &Url, server: Option<&Url>) -> Navigation {
    if is_bundled_page(target) || server.is_some_and(|server| same_origin(target, server)) {
        return Navigation::Allow;
    }
    if is_external_https(target) {
        return Navigation::OpenExternally;
    }
    Navigation::Block
}

pub fn decide_local_only(target: &Url) -> Navigation {
    if is_bundled_page(target) {
        return Navigation::Allow;
    }
    if is_external_https(target) {
        return Navigation::OpenExternally;
    }
    Navigation::Block
}

pub fn decide_new_window(target: &Url) -> Navigation {
    if is_external_https(target) {
        Navigation::OpenExternally
    } else {
        Navigation::Block
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_windows_never_open_inside_the_shell() {
        let cases = [
            ("https://example.org/docs", Navigation::OpenExternally),
            (
                "https://accounts.example.com/oauth/authorize?x=1",
                Navigation::OpenExternally,
            ),
            (
                "https://hector.example.org/inbox",
                Navigation::OpenExternally,
            ),
            ("https://user@example.org/", Navigation::Block),
            ("http://example.org/", Navigation::Block),
            ("tauri://localhost/setup.html", Navigation::Block),
            ("javascript:alert(1)", Navigation::Block),
            ("file:///etc/hosts", Navigation::Block),
            ("hector-desktop://auth?code=x", Navigation::Block),
            ("about:blank", Navigation::Block),
        ];
        for (input, expected) in cases {
            assert_eq!(
                decide_new_window(&Url::parse(input).unwrap()),
                expected,
                "{input}"
            );
        }
    }

    #[test]
    fn main_window_stays_on_the_server_or_bundled_pages() {
        let server = Url::parse("https://hector.example.org/").unwrap();
        let cases = [
            ("tauri://localhost/setup.html", Navigation::Allow),
            ("tauri://localhost/", Navigation::Allow),
            ("https://hector.example.org/threads", Navigation::Allow),
            (
                "https://hector.example.org/desktop-signin#code=x",
                Navigation::Allow,
            ),
            ("https://evil.example.org/", Navigation::OpenExternally),
            (
                "https://hector.example.org:8443/",
                Navigation::OpenExternally,
            ),
            ("http://hector.example.org/", Navigation::Block),
            ("tauri://evil/", Navigation::Block),
            ("file:///etc/hosts", Navigation::Block),
            ("data:text/html,hi", Navigation::Block),
            ("javascript:alert(1)", Navigation::Block),
            ("hector-desktop://auth?code=x", Navigation::Block),
        ];
        for (input, expected) in cases {
            assert_eq!(
                decide(&Url::parse(input).unwrap(), Some(&server)),
                expected,
                "{input}"
            );
        }
    }

    #[test]
    fn without_a_server_only_bundled_pages_load() {
        let cases = [
            ("tauri://localhost/setup.html", Navigation::Allow),
            ("https://hector.example.org/", Navigation::OpenExternally),
            ("http://localhost:19310/", Navigation::Block),
        ];
        for (input, expected) in cases {
            let url = Url::parse(input).unwrap();
            assert_eq!(decide(&url, None), expected, "{input}");
            assert_eq!(decide_local_only(&url), expected, "{input}");
        }
    }
}
