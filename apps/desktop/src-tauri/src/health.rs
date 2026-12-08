use std::process::Command;

use tauri::Url;

use crate::server_url::UrlPolicy;

const CURL: &str = "/usr/bin/curl";
const HEALTH_PATH: &str = "/healthz";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HealthError {
    Unreachable,
    Certificate,
    TimedOut,
    NotHector,
}

impl HealthError {
    pub fn message(self) -> &'static str {
        match self {
            Self::Unreachable => "Couldn't reach that server · unreachable",
            Self::Certificate => "The server's certificate isn't trusted · tls",
            Self::TimedOut => "The server didn't answer in time · timeout",
            Self::NotHector => "That server doesn't look like Hector · not_hector",
        }
    }
}

pub fn is_healthy_body(body: &str) -> bool {
    let compact: String = body.chars().filter(|c| !c.is_whitespace()).collect();
    compact == r#"{"ok":true}"#
}

fn error_for_exit(code: Option<i32>) -> HealthError {
    match code {
        Some(28) => HealthError::TimedOut,
        Some(35 | 51 | 53 | 54 | 58 | 59 | 60 | 66 | 77 | 80 | 82 | 83 | 90 | 91) => {
            HealthError::Certificate
        }
        Some(22 | 47 | 63) => HealthError::NotHector,
        _ => HealthError::Unreachable,
    }
}

fn curl_args(probe: &Url, policy: UrlPolicy) -> Vec<String> {
    let protocols = if policy.allow_http_localhost {
        "=https,http"
    } else {
        "=https"
    };
    [
        "--disable",
        "--silent",
        "--fail",
        "--max-time",
        "8",
        "--max-redirs",
        "0",
        "--max-filesize",
        "4096",
        "--proto",
        protocols,
        "--header",
        "Accept: application/json",
        "--url",
        probe.as_str(),
    ]
    .map(str::to_owned)
    .to_vec()
}

// The webview can't read a cross-origin response without CORS headers, and the shell ships no HTTP client crate,
// so the probe uses the system curl with redirects off and a small size cap. `--disable` must come first or curl
// reads ~/.curlrc, which could re-enable redirects or add proxies.
pub fn check(server: &Url, policy: UrlPolicy) -> Result<(), HealthError> {
    let probe = server
        .join(HEALTH_PATH)
        .map_err(|_| HealthError::Unreachable)?;
    let output = Command::new(CURL)
        .args(curl_args(&probe, policy))
        .output()
        .map_err(|_| HealthError::Unreachable)?;
    if !output.status.success() {
        return Err(error_for_exit(output.status.code()));
    }
    if is_healthy_body(&String::from_utf8_lossy(&output.stdout)) {
        Ok(())
    } else {
        Err(HealthError::NotHector)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognises_the_health_body() {
        let cases = [
            (r#"{"ok":true}"#, true),
            ("{ \"ok\": true }\n", true),
            (r#"{"ok":false}"#, false),
            ("<html>hi</html>", false),
            ("", false),
        ];
        for (body, expected) in cases {
            assert_eq!(is_healthy_body(body), expected, "{body:?}");
        }
    }

    #[test]
    fn curl_ignores_the_user_config_and_redirects() {
        let probe = Url::parse("https://hector.example.org/healthz").unwrap();
        let args = curl_args(
            &probe,
            UrlPolicy {
                allow_http_localhost: false,
            },
        );
        assert_eq!(args.first().map(String::as_str), Some("--disable"));
        assert_eq!(args.iter().filter(|arg| *arg == "--disable").count(), 1);
        let after = |flag: &str| {
            args.iter()
                .position(|arg| arg == flag)
                .and_then(|index| args.get(index + 1))
                .map(String::as_str)
        };
        assert_eq!(after("--max-redirs"), Some("0"));
        assert_eq!(after("--proto"), Some("=https"));
        assert_eq!(after("--url"), Some("https://hector.example.org/healthz"));
    }

    #[test]
    fn maps_curl_exit_codes() {
        let cases = [
            (Some(6), HealthError::Unreachable),
            (Some(7), HealthError::Unreachable),
            (Some(28), HealthError::TimedOut),
            (Some(60), HealthError::Certificate),
            (Some(22), HealthError::NotHector),
            (Some(47), HealthError::NotHector),
            (None, HealthError::Unreachable),
        ];
        for (code, expected) in cases {
            assert_eq!(error_for_exit(code), expected, "{code:?}");
        }
    }
}
