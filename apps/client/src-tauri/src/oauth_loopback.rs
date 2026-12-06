//! Loopback receiver for the desktop OAuth callback (RFC 8252, section 7.3).
//!
//! Desktop browsers do not reliably hand a server redirect to a custom scheme
//! (`notes://`) over to the OS: Chrome on Linux, for example, can drop it
//! without launching anything. On desktop the API therefore redirects the
//! browser to `http://127.0.0.1:<port>/auth/callback?...`, served by a one-shot
//! listener this module starts right before the browser is opened.
//!
//! The received query is re-emitted to the frontend as the same
//! `notes://auth/callback?...` URL the deep-link path delivers, so a single
//! handler processes both.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};

/// Event the frontend listens to; the payload is a `notes://auth/callback` URL.
pub const CALLBACK_EVENT: &str = "oauth-loopback-callback";

/// Path the API redirects to on the loopback host.
const CALLBACK_PATH: &str = "/auth/callback";

/// Deep-link URL the frontend handler already understands.
const DEEP_LINK_CALLBACK: &str = "notes://auth/callback";

/// How long the listener waits for the browser before giving up.
const LISTEN_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// Per-connection read/write timeout, so a stalled client cannot block the
/// listener.
const IO_TIMEOUT: Duration = Duration::from_secs(5);

const SUCCESS_PAGE: &str = "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\">\
<title>Notes</title></head><body style=\"font-family:sans-serif;text-align:center;padding-top:4rem\">\
<h1>Notes</h1><p>Puedes cerrar esta pestaña y volver a la aplicación.</p></body></html>";

/// Maps the HTTP request line of a loopback request to the deep-link callback
/// URL, or `None` when it is not a `GET` for the callback path.
pub fn callback_url_from_request_line(request_line: &str) -> Option<String> {
    let mut parts = request_line.split_whitespace();
    if parts.next()? != "GET" {
        return None;
    }
    let target = parts.next()?;
    let (path, query) = match target.split_once('?') {
        Some((path, query)) => (path, Some(query)),
        None => (target, None),
    };
    if path != CALLBACK_PATH {
        return None;
    }
    Some(match query {
        Some(query) if !query.is_empty() => format!("{DEEP_LINK_CALLBACK}?{query}"),
        _ => DEEP_LINK_CALLBACK.to_string(),
    })
}

/// Returns `url` when it is a web page the browser may be sent to after the
/// callback: `https://`, or `http://` on localhost for development, with no
/// characters that could break the `Location` header.
pub fn safe_success_url(url: Option<&str>) -> Option<&str> {
    let url = url?;
    let local_dev = ["http://localhost", "http://127.0.0.1"].iter().any(|host| {
        url.strip_prefix(host)
            .is_some_and(|rest| rest.starts_with(':') || rest.starts_with('/'))
    });
    let web = url.starts_with("https://") || local_dev;
    (web && !url.chars().any(|c| c.is_control() || c == ' ')).then_some(url)
}

/// Starts a one-shot callback listener on an ephemeral loopback port and
/// returns the port. Once the callback arrives the browser is redirected to
/// `success_url` (the API's branded page), so the tab no longer shows the
/// loopback URL that carried the one-time code. The listener stops after the first callback request or
/// after [`LISTEN_TIMEOUT`]. Desktop only: on mobile it returns an error.
#[tauri::command]
pub fn start_oauth_loopback(app: AppHandle, success_url: Option<String>) -> Result<u16, String> {
    // Mobile receives the callback through the registered deep link.
    if cfg!(mobile) {
        return Err("Loopback OAuth is only used on desktop".to_string());
    }
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;

    std::thread::spawn(move || {
        let success_url = safe_success_url(success_url.as_deref()).map(str::to_owned);
        let deadline = Instant::now() + LISTEN_TIMEOUT;
        if let Some(url) = wait_for_callback(&listener, deadline, success_url.as_deref()) {
            let _ = app.emit(CALLBACK_EVENT, url);
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
    });

    Ok(port)
}

/// Serves requests on a non-blocking `listener` until the OAuth callback
/// arrives (returning its deep-link URL) or `deadline` passes.
fn wait_for_callback(
    listener: &TcpListener,
    deadline: Instant,
    success_url: Option<&str>,
) -> Option<String> {
    while Instant::now() < deadline {
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(url) = serve(stream, success_url) {
                    return Some(url);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(_) => return None,
        }
    }
    None
}

/// Answers one HTTP request. Returns the callback URL when the request was
/// the OAuth callback, answered with a redirect to `success_url` (or a local
/// page when there is none); any other request (e.g. `/favicon.ico`) gets a 404.
fn serve(stream: TcpStream, success_url: Option<&str>) -> Option<String> {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));

    let mut request_line = String::new();
    let mut reader = BufReader::new(&stream).take(8 * 1024);
    if reader.read_line(&mut request_line).is_err() {
        return None;
    }

    let url = callback_url_from_request_line(&request_line);
    let response = match (&url, success_url) {
        (Some(_), Some(location)) => format!(
            "HTTP/1.1 302 Found\r\nLocation: {location}\r\nReferrer-Policy: no-referrer\r\n\
Cache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        ),
        (Some(_), None) => format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\
Content-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{SUCCESS_PAGE}",
            SUCCESS_PAGE.len()
        ),
        (None, _) => "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            .to_string(),
    };
    let _ = (&stream).write_all(response.as_bytes());
    let _ = (&stream).flush();
    url
}

#[cfg(test)]
mod tests {
    use super::callback_url_from_request_line as parse;
    use super::{safe_success_url, wait_for_callback};
    use std::io::{Read, Write};
    use std::net::{Ipv4Addr, TcpListener, TcpStream};
    use std::time::{Duration, Instant};

    fn get(port: u16, target: &str) -> String {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        write!(stream, "GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    }

    #[test]
    fn serves_unrelated_requests_then_returns_the_callback() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            wait_for_callback(&listener, Instant::now() + Duration::from_secs(10), None)
        });

        assert!(get(port, "/favicon.ico").starts_with("HTTP/1.1 404"));
        let page = get(port, "/auth/callback?code=xyz");
        assert!(page.starts_with("HTTP/1.1 200"));
        assert!(page.contains("Cache-Control: no-store"));

        assert_eq!(
            server.join().unwrap().as_deref(),
            Some("notes://auth/callback?code=xyz")
        );
    }

    #[test]
    fn redirects_the_callback_to_the_success_page_without_a_referrer() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            wait_for_callback(
                &listener,
                Instant::now() + Duration::from_secs(10),
                Some("https://api.example.com/api/auth/oauth/done"),
            )
        });

        let response = get(port, "/auth/callback?code=xyz");
        assert!(response.starts_with("HTTP/1.1 302"));
        assert!(response.contains("Location: https://api.example.com/api/auth/oauth/done\r\n"));
        assert!(response.contains("Referrer-Policy: no-referrer"));
        assert!(!response.contains("xyz"));
        assert_eq!(
            server.join().unwrap().as_deref(),
            Some("notes://auth/callback?code=xyz")
        );
    }

    #[test]
    fn accepts_only_web_success_urls_without_line_breaks() {
        assert_eq!(
            safe_success_url(Some("https://api.example.com/api/auth/oauth/done")),
            Some("https://api.example.com/api/auth/oauth/done")
        );
        assert_eq!(
            safe_success_url(Some("http://localhost:8080/api/auth/oauth/done")),
            Some("http://localhost:8080/api/auth/oauth/done")
        );
        assert_eq!(safe_success_url(Some("http://evil.example/x")), None);
        assert_eq!(safe_success_url(Some("http://localhost.evil.example/x")), None);
        assert_eq!(safe_success_url(Some("javascript:alert(1)")), None);
        assert_eq!(safe_success_url(Some("https://a.example/\r\nSet-Cookie: x=1")), None);
        assert_eq!(safe_success_url(None), None);
    }

    #[test]
    fn gives_up_after_the_deadline() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        assert_eq!(
            wait_for_callback(&listener, Instant::now() + Duration::from_millis(200), None),
            None
        );
    }

    #[test]
    fn maps_a_callback_with_code_to_the_deep_link_url() {
        assert_eq!(
            parse("GET /auth/callback?code=abc HTTP/1.1\r\n").as_deref(),
            Some("notes://auth/callback?code=abc")
        );
    }

    #[test]
    fn keeps_an_error_query_intact() {
        assert_eq!(
            parse("GET /auth/callback?error=Invalid%20OAuth%20state. HTTP/1.1").as_deref(),
            Some("notes://auth/callback?error=Invalid%20OAuth%20state.")
        );
    }

    #[test]
    fn maps_a_callback_without_query() {
        assert_eq!(
            parse("GET /auth/callback HTTP/1.1").as_deref(),
            Some("notes://auth/callback")
        );
    }

    #[test]
    fn ignores_other_paths_and_methods() {
        assert_eq!(parse("GET /favicon.ico HTTP/1.1"), None);
        assert_eq!(parse("GET /auth/callbackx?code=a HTTP/1.1"), None);
        assert_eq!(parse("POST /auth/callback?code=a HTTP/1.1"), None);
        assert_eq!(parse(""), None);
    }
}
