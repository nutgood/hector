use tauri::Url;

use crate::server_url::same_origin;

pub const DEEP_LINK_SCHEME: &str = "hector-desktop";
const CODE_PREFIX: &str = "hcn_";
const CODE_BODY_LEN: usize = 43;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Destination {
    Home,
    NewChat,
    Inbox,
    InboxItem(String),
    Pursuits,
}

fn is_native_code(code: &str) -> bool {
    code.strip_prefix(CODE_PREFIX).is_some_and(|body| {
        body.len() == CODE_BODY_LEN
            && body
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    })
}

pub fn auth_code(link: &str) -> Option<String> {
    let url = Url::parse(link).ok()?;
    if url.scheme() != DEEP_LINK_SCHEME || url.host_str() != Some("auth") {
        return None;
    }
    if !matches!(url.path(), "" | "/") || url.fragment().is_some() || !url.username().is_empty() {
        return None;
    }
    let mut pairs = url.query_pairs();
    let (key, code) = pairs.next()?;
    if key != "code" || pairs.next().is_some() || !is_native_code(&code) {
        return None;
    }
    Some(code.into_owned())
}

pub fn is_sign_in_start(target: &Url, server: &Url) -> bool {
    same_origin(target, server) && target.path() == "/native-signin"
}

pub fn sign_in_url(server: &Url, code: &str) -> Url {
    let mut url = server
        .join("/desktop-signin")
        .unwrap_or_else(|_| server.clone());
    url.set_fragment(Some(&format!("code={code}")));
    url
}

pub fn is_uuid(value: &str) -> bool {
    let groups: Vec<&str> = value.split('-').collect();
    let lengths = [8, 4, 4, 4, 12];
    groups.len() == lengths.len()
        && groups
            .iter()
            .zip(lengths)
            .all(|(group, len)| group.len() == len && group.bytes().all(|b| b.is_ascii_hexdigit()))
}

pub fn destination_url(server: &Url, destination: &Destination) -> Url {
    let path = match destination {
        Destination::Home => "/".to_owned(),
        Destination::NewChat => "/threads".to_owned(),
        Destination::Inbox => "/inbox".to_owned(),
        Destination::InboxItem(id) if is_uuid(id) => format!("/inbox/{}", id.to_ascii_lowercase()),
        Destination::InboxItem(_) => "/inbox".to_owned(),
        Destination::Pursuits => "/pursuits".to_owned(),
    };
    server.join(&path).unwrap_or_else(|_| server.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    const CODE: &str = "hcn_abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_6";

    #[test]
    fn code_fixture_is_valid() {
        assert_eq!(CODE.len(), CODE_PREFIX.len() + CODE_BODY_LEN);
        assert!(is_native_code(CODE));
    }

    #[test]
    fn parses_auth_links() {
        let cases: Vec<(String, Option<&str>)> = vec![
            (format!("hector-desktop://auth?code={CODE}"), Some(CODE)),
            (format!("hector-desktop://auth/?code={CODE}"), Some(CODE)),
            (format!("HECTOR-DESKTOP://auth?code={CODE}"), Some(CODE)),
            (format!("hector-desktop://other?code={CODE}"), None),
            (format!("hector-desktop://auth/extra?code={CODE}"), None),
            (format!("hector-mobile://auth?code={CODE}"), None),
            (format!("https://auth?code={CODE}"), None),
            (
                format!("hector-desktop://auth?code={CODE}&code={CODE}"),
                None,
            ),
            (format!("hector-desktop://auth?code={CODE}&next=/x"), None),
            (format!("hector-desktop://auth?code={CODE}#frag"), None),
            (format!("hector-desktop://user@auth?code={CODE}"), None),
            ("hector-desktop://auth?code=hcn_short".to_owned(), None),
            (
                format!("hector-desktop://auth?code={}", CODE.replace('_', "%")),
                None,
            ),
            (format!("hector-desktop://auth?code={}x", CODE), None),
            (
                "hector-desktop://auth?code=hcn_abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123/.6"
                    .to_owned(),
                None,
            ),
            ("hector-desktop://auth".to_owned(), None),
            ("hector-desktop://auth?token=x".to_owned(), None),
            ("not a url".to_owned(), None),
        ];
        for (link, expected) in cases {
            assert_eq!(auth_code(&link).as_deref(), expected, "{link}");
        }
    }

    #[test]
    fn recognises_the_sign_in_hand_off() {
        let server = Url::parse("https://hector.example.org/").unwrap();
        let cases = [
            (
                "https://hector.example.org/native-signin?challenge=x&redirect=hector-desktop://auth",
                true,
            ),
            ("https://hector.example.org/native-signin", true),
            ("https://hector.example.org/native-signin/x", false),
            ("https://hector.example.org/sign-in", false),
            ("https://evil.example.org/native-signin", false),
            ("https://hector.example.org:8443/native-signin", false),
        ];
        for (input, expected) in cases {
            assert_eq!(
                is_sign_in_start(&Url::parse(input).unwrap(), &server),
                expected,
                "{input}"
            );
        }
    }

    #[test]
    fn sign_in_url_keeps_the_code_in_the_fragment() {
        let server = Url::parse("https://hector.example.org/").unwrap();
        assert_eq!(
            sign_in_url(&server, CODE).as_str(),
            format!("https://hector.example.org/desktop-signin#code={CODE}")
        );
    }

    #[test]
    fn recognises_uuids() {
        let cases = [
            ("0b8f3c1e-8f7a-4c47-9d2a-5f3c2e1d0a9b", true),
            ("0B8F3C1E-8F7A-4C47-9D2A-5F3C2E1D0A9B", true),
            ("0b8f3c1e8f7a4c479d2a5f3c2e1d0a9b", false),
            ("0b8f3c1e-8f7a-4c47-9d2a-5f3c2e1d0a9", false),
            ("0b8f3c1e-8f7a-4c47-9d2a-5f3c2e1d0a9g", false),
            ("../../admin", false),
            ("", false),
        ];
        for (input, expected) in cases {
            assert_eq!(is_uuid(input), expected, "{input}");
        }
    }

    #[test]
    fn builds_destinations_on_the_server_origin() {
        let server = Url::parse("https://hector.example.org/").unwrap();
        let item = "0B8F3C1E-8F7A-4C47-9D2A-5F3C2E1D0A9B".to_owned();
        let cases = [
            (Destination::Home, "https://hector.example.org/"),
            (Destination::NewChat, "https://hector.example.org/threads"),
            (Destination::Inbox, "https://hector.example.org/inbox"),
            (
                Destination::InboxItem(item),
                "https://hector.example.org/inbox/0b8f3c1e-8f7a-4c47-9d2a-5f3c2e1d0a9b",
            ),
            (
                Destination::InboxItem("//evil.example.org".to_owned()),
                "https://hector.example.org/inbox",
            ),
            (Destination::Pursuits, "https://hector.example.org/pursuits"),
        ];
        for (destination, expected) in cases {
            assert_eq!(
                destination_url(&server, &destination).as_str(),
                expected,
                "{destination:?}"
            );
        }
    }
}
