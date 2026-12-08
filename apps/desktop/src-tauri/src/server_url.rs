use tauri::Url;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct UrlPolicy {
    pub allow_http_localhost: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServerUrlError {
    Empty,
    Invalid,
    NotHttps,
    HasCredentials,
    HasPath,
}

impl ServerUrlError {
    pub fn message(self) -> &'static str {
        match self {
            Self::Empty => "Enter your server's address · empty",
            Self::Invalid => "That isn't a web address · invalid_url",
            Self::NotHttps => "The address must start with https:// · not_https",
            Self::HasCredentials => {
                "Leave the user name and password out of the address · credentials"
            }
            Self::HasPath => "Use the server's address without a path · has_path",
        }
    }
}

fn is_loopback_host(url: &Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

pub fn parse_server(input: &str, policy: UrlPolicy) -> Result<Url, ServerUrlError> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(ServerUrlError::Empty);
    }
    let candidate = if trimmed.contains("://") {
        trimmed.to_owned()
    } else {
        format!("https://{trimmed}")
    };
    let url = Url::parse(&candidate).map_err(|_| ServerUrlError::Invalid)?;
    match url.scheme() {
        "https" => {}
        "http" if policy.allow_http_localhost && is_loopback_host(&url) => {}
        _ => return Err(ServerUrlError::NotHttps),
    }
    if url.host_str().is_none_or(str::is_empty) {
        return Err(ServerUrlError::Invalid);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(ServerUrlError::HasCredentials);
    }
    if url.path() != "/" || url.query().is_some() || url.fragment().is_some() {
        return Err(ServerUrlError::HasPath);
    }
    Ok(url)
}

pub fn origin_of(url: &Url) -> String {
    url.origin().ascii_serialization()
}

pub fn same_origin(a: &Url, b: &Url) -> bool {
    let origin = a.origin();
    origin.is_tuple() && origin == b.origin()
}

pub fn is_external_https(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host_str().is_some_and(|host| !host.is_empty())
        && url.username().is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    const RELEASE: UrlPolicy = UrlPolicy {
        allow_http_localhost: false,
    };
    const DEV: UrlPolicy = UrlPolicy {
        allow_http_localhost: true,
    };

    #[test]
    fn accepts_https_origins() {
        let cases = [
            ("https://hector.example.org", "https://hector.example.org/"),
            ("https://hector.example.org/", "https://hector.example.org/"),
            (
                "  https://Hector.Example.org  ",
                "https://hector.example.org/",
            ),
            ("hector.example.org", "https://hector.example.org/"),
            (
                "https://hector.example.org:8443",
                "https://hector.example.org:8443/",
            ),
            (
                "https://hector.example.org:443/",
                "https://hector.example.org/",
            ),
        ];
        for (input, expected) in cases {
            let url = parse_server(input, RELEASE).unwrap_or_else(|err| panic!("{input}: {err:?}"));
            assert_eq!(url.as_str(), expected, "{input}");
        }
    }

    #[test]
    fn rejects_bad_addresses() {
        let cases = [
            ("", ServerUrlError::Empty),
            ("   ", ServerUrlError::Empty),
            ("http://hector.example.org", ServerUrlError::NotHttps),
            ("http://localhost:19310", ServerUrlError::NotHttps),
            ("ftp://hector.example.org", ServerUrlError::NotHttps),
            ("javascript:alert(1)", ServerUrlError::Invalid),
            ("file:///etc/passwd", ServerUrlError::NotHttps),
            ("https://", ServerUrlError::Invalid),
            (
                "https://user:pw@hector.example.org",
                ServerUrlError::HasCredentials,
            ),
            (
                "https://user@hector.example.org",
                ServerUrlError::HasCredentials,
            ),
            ("https://hector.example.org/app", ServerUrlError::HasPath),
            ("https://hector.example.org/?x=1", ServerUrlError::HasPath),
            ("https://hector.example.org/#x", ServerUrlError::HasPath),
            ("https://exa mple.org", ServerUrlError::Invalid),
        ];
        for (input, expected) in cases {
            assert_eq!(parse_server(input, RELEASE), Err(expected), "{input:?}");
        }
    }

    #[test]
    fn dev_policy_allows_only_loopback_http() {
        for input in [
            "http://localhost:19310",
            "http://127.0.0.1:19310",
            "http://[::1]:19310",
        ] {
            assert!(parse_server(input, DEV).is_ok(), "{input}");
        }
        for input in [
            "http://hector.example.org",
            "http://localhost.example.org",
            "http://10.0.0.2",
        ] {
            assert_eq!(
                parse_server(input, DEV),
                Err(ServerUrlError::NotHttps),
                "{input}"
            );
        }
    }

    #[test]
    fn origin_checks() {
        let server = Url::parse("https://hector.example.org/").unwrap();
        let cases = [
            ("https://hector.example.org/inbox/1", true),
            ("https://hector.example.org:443/x", true),
            ("https://hector.example.org:8443/", false),
            ("http://hector.example.org/", false),
            ("https://evil.example.org/", false),
            ("https://hector.example.org.evil.test/", false),
            ("tauri://localhost/setup.html", false),
            ("data:text/html,hi", false),
        ];
        for (input, expected) in cases {
            let url = Url::parse(input).unwrap();
            assert_eq!(same_origin(&url, &server), expected, "{input}");
        }
        assert_eq!(origin_of(&server), "https://hector.example.org");
    }

    #[test]
    fn external_links_must_be_https() {
        let cases = [
            ("https://example.org/page", true),
            ("http://example.org/page", false),
            ("mailto:a@example.org", false),
            ("file:///Applications", false),
            ("https://user@example.org/", false),
        ];
        for (input, expected) in cases {
            assert_eq!(
                is_external_https(&Url::parse(input).unwrap()),
                expected,
                "{input}"
            );
        }
    }
}
