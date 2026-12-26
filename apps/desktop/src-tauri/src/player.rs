// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//! Zwischenseite für eingebettete YouTube-Videos. Die App läuft unter `tauri://localhost`; von dort schickt WebKit
//! keinen Referer, und YouTube zeigt „Error 153“ (gemessen am 26.12.2026, `origin` und `widget_referrer` helfen
//! nicht). Unter `http://127.0.0.1` geht der Referer mit. Diese Seite enthält deshalb nur den Player und reicht seine
//! Nachrichten durch. Sie ist nur auf diesem Gerät erreichbar, kennt keine Daten der App und nimmt nur eine
//! Video-Kennung und eine Startzeit an.
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::OnceLock;
use std::time::Duration;

static ADDRESS: OnceLock<Option<String>> = OnceLock::new();

/// `http://127.0.0.1:<Port>/youtube/`, gestartet beim ersten Video. `None`: kein Port frei, dann zeigt die Seite das Vorschaubild.
pub fn address() -> Option<String> {
    ADDRESS
        .get_or_init(|| {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).ok()?;
            let port = listener.local_addr().ok()?.port();
            std::thread::Builder::new()
                .name("based-player".into())
                .spawn(move || {
                    for stream in listener.incoming().flatten() {
                        // Je Verbindung ein Faden: WebKit öffnet Verbindungen auf Vorrat, die sonst alles aufhielten.
                        let _ = std::thread::Builder::new().spawn(move || answer(stream));
                    }
                })
                .ok()?;
            Some(format!("http://127.0.0.1:{port}/youtube/"))
        })
        .clone()
}

fn answer(mut stream: TcpStream) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    let mut head = Vec::new();
    let mut part = [0u8; 2048];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        match stream.read(&mut part) {
            Ok(n) if n > 0 && head.len() < 16 * 1024 => head.extend_from_slice(&part[..n]),
            _ => return,
        }
    }
    let text = String::from_utf8_lossy(&head);
    let (status, body) = match text.lines().next().and_then(page) {
        Some(html) => ("200 OK", html),
        None => ("404 Not Found", String::new()),
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\
         Referrer-Policy: strict-origin-when-cross-origin\r\nX-Content-Type-Options: nosniff\r\n\
         Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-src https://www.youtube-nocookie.com\r\n\r\n{body}",
        body.len()
    );
}

/// Seite zu `GET /youtube/<Kennung>[?start=<Sekunden>] HTTP/1.1`; alles andere gibt es nicht.
fn page(request: &str) -> Option<String> {
    let target = request.strip_prefix("GET /youtube/")?.split(' ').next()?;
    let (id, query) = target.split_once('?').unwrap_or((target, ""));
    let known = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    if id.is_empty() || id.len() > 64 || !id.chars().all(known) {
        return None;
    }
    let start = match query.strip_prefix("start=").and_then(|s| s.parse::<u32>().ok()) {
        Some(seconds) => format!("&amp;start={seconds}"),
        None => String::new(),
    };
    Some(PAGE.replace("{id}", id).replace("{start}", &start))
}

const PAGE: &str = r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><title>YouTube</title>
<style>html,body{margin:0;height:100%;overflow:hidden}iframe{display:block;border:0;width:100%;height:100%}</style></head><body>
<iframe src="https://www.youtube-nocookie.com/embed/{id}?enablejsapi=1{start}" title="YouTube" allow="fullscreen; picture-in-picture; encrypted-media" referrerpolicy="strict-origin-when-cross-origin"></iframe>
<script>
var player = document.querySelector("iframe").contentWindow;
addEventListener("message", function (e) {
  if (e.source === player) parent.postMessage(e.data, "*");
  else if (e.source === parent) player.postMessage(e.data, "https://www.youtube-nocookie.com");
});
</script></body></html>"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_video_id_and_a_start_time() {
        let html = page("GET /youtube/dQw4w9WgXcQ?start=42 HTTP/1.1").unwrap();
        assert!(html.contains("embed/dQw4w9WgXcQ?enablejsapi=1&amp;start=42\""));
        assert!(page("GET /youtube/a-b_C HTTP/1.1").unwrap().contains("embed/a-b_C?enablejsapi=1\""));
        assert!(!page("GET /youtube/abc?start=\"><script> HTTP/1.1").unwrap().contains("><script> HTTP"));
        for bad in ["GET / HTTP/1.1", "GET /youtube/ HTTP/1.1", "GET /youtube/../x HTTP/1.1", "GET /youtube/a%22 HTTP/1.1", "POST /youtube/abc HTTP/1.1"] {
            assert!(page(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn answers_on_this_device_only() {
        let base = address().unwrap();
        assert!(base.starts_with("http://127.0.0.1:"));
        let host = base.trim_start_matches("http://").split('/').next().unwrap().to_string();
        let mut s = TcpStream::connect(&host).unwrap();
        write!(s, "GET /youtube/abc HTTP/1.1\r\nHost: {host}\r\n\r\n").unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).unwrap();
        assert!(out.starts_with("HTTP/1.1 200 OK") && out.contains("embed/abc?enablejsapi=1"));
    }
}
