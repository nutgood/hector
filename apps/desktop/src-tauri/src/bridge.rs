pub const NOTIFICATION_TITLE: &str = "Hector";
const BADGE_CAP: u32 = 99;

pub fn notification_body(kind: &str) -> Option<&'static str> {
    match kind {
        "needs-you" => Some("Needs you"),
        "new" => Some("New in your inbox"),
        _ => None,
    }
}

pub fn badge_label(count: u32) -> Option<String> {
    match count {
        0 => None,
        n if n > BADGE_CAP => Some(format!("{BADGE_CAP}+")),
        n => Some(n.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notifications_are_content_free() {
        let cases = [
            ("needs-you", Some("Needs you")),
            ("new", Some("New in your inbox")),
            ("blocker", None),
            ("", None),
        ];
        for (kind, expected) in cases {
            assert_eq!(notification_body(kind), expected, "{kind:?}");
        }
    }

    #[test]
    fn badge_labels() {
        let cases = [
            (0, None),
            (1, Some("1")),
            (42, Some("42")),
            (99, Some("99")),
            (100, Some("99+")),
        ];
        for (count, expected) in cases {
            assert_eq!(badge_label(count).as_deref(), expected, "{count}");
        }
    }
}
