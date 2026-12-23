//! The shared vectors. The WASM build and the packaged function must give the same answers.
//! Expected answers for "quote:" and "intent:" came from the TypeScript rules this crate replaces.

use notara_payment_core::decide;
use serde_json::{json, Value};

#[test]
fn shared_vectors() {
    let all: Vec<Value> = serde_json::from_str(include_str!("../vectors.json")).unwrap();
    assert!(all.len() > 100);
    let wrong: Vec<String> = all
        .iter()
        .filter_map(|v| {
            let got: Value = serde_json::from_str(&decide(&v["request"].to_string())).unwrap();
            (got != v["response"])
                .then(|| format!("{}: {got}, expected {}", v["name"], v["response"]))
        })
        .collect();
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn unreadable_requests_are_refused() {
    let read = |r: &str| serde_json::from_str::<Value>(&decide(r)).unwrap();
    let refused = |code: &str| json!({ "v": 1, "ok": false, "code": code });
    for (request, code) in [
        ("", "bad_request"),
        ("[]", "unsupported_version"),
        ("{}", "unsupported_version"),
        (r#"{"v":2,"op":"quote"}"#, "unsupported_version"),
        (r#"{"v":"1","op":"quote"}"#, "unsupported_version"),
        (r#"{"v":1}"#, "bad_request"),
        (r#"{"v":1,"op":"nope"}"#, "bad_request"),
        (
            r#"{"v":1,"op":"withdrawalInput","destination":"0x","amount":"1","extra":1}"#,
            "bad_request",
        ),
    ] {
        assert_eq!(read(request), refused(code), "{request}");
    }
    assert_eq!(read(&"[".repeat(100_000)), refused("bad_request"));
}
