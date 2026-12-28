// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//! Freigaben von macOS für Mikrofon und Spracherkennung: nachsehen, danach fragen, die richtige Seite der
//! Systemeinstellungen öffnen (Einstellungen → Mac permissions und das Diktieren im Chat, apps/web/src/desktop/macAccess.ts).
//! macOS fragt je Freigabe nur einmal; nach einem Nein führt nur noch der Weg über die Systemeinstellungen hin.

/// "allowed", "denied", "restricted" (von einer Verwaltung gesperrt), "ask" (noch nie gefragt) oder "unknown".
#[derive(serde::Serialize)]
pub struct MacAccess {
    microphone: &'static str,
    speech: &'static str,
}

#[cfg(target_os = "macos")]
mod mac {
    use block2::RcBlock;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{class, msg_send};
    use std::sync::mpsc;
    use std::time::Duration;

    // Nur damit die Klassen AVCaptureDevice und SFSpeechRecognizer geladen sind (beide seit macOS 10.15).
    #[link(name = "AVFoundation", kind = "framework")]
    extern "C" {}
    #[link(name = "Speech", kind = "framework")]
    extern "C" {}

    /// So lange darf die Rückfrage offen stehen. Danach gilt der Stand von dann; die Oberfläche sieht beim Zurückkommen neu nach.
    const PATIENCE: Duration = Duration::from_secs(180);

    unsafe fn ns(s: &std::ffi::CStr) -> *mut AnyObject {
        msg_send![class!(NSString), stringWithUTF8String: s.as_ptr()]
    }

    /// AVAuthorizationStatus. „soun“ ist AVMediaTypeAudio.
    pub fn microphone() -> &'static str {
        let status: isize = autoreleasepool(|_| unsafe { msg_send![class!(AVCaptureDevice), authorizationStatusForMediaType: ns(c"soun")] });
        match status {
            0 => "ask",
            1 => "restricted",
            2 => "denied",
            3 => "allowed",
            _ => "unknown",
        }
    }

    /// SFSpeechRecognizerAuthorizationStatus (andere Reihenfolge als beim Mikrofon).
    pub fn speech() -> &'static str {
        let status: isize = unsafe { msg_send![class!(SFSpeechRecognizer), authorizationStatus] };
        match status {
            0 => "ask",
            1 => "denied",
            2 => "restricted",
            3 => "allowed",
            _ => "unknown",
        }
    }

    /// Ohne den Satz dazu in der Info.plist beendet macOS die App beim Fragen.
    fn explained(key: &std::ffi::CStr) -> bool {
        autoreleasepool(|_| unsafe {
            let bundle: *mut AnyObject = msg_send![class!(NSBundle), mainBundle];
            let text: *mut AnyObject = msg_send![bundle, objectForInfoDictionaryKey: ns(key)];
            !text.is_null()
        })
    }

    pub fn ask_microphone() {
        if microphone() != "ask" || !explained(c"NSMicrophoneUsageDescription") {
            return;
        }
        let (answered, answer) = mpsc::channel::<()>();
        let done = RcBlock::new(move |_granted: Bool| {
            let _ = answered.send(());
        });
        autoreleasepool(|_| unsafe {
            let _: () = msg_send![class!(AVCaptureDevice), requestAccessForMediaType: ns(c"soun"), completionHandler: &*done];
        });
        let _ = answer.recv_timeout(PATIENCE);
    }

    pub fn ask_speech() {
        if speech() != "ask" || !explained(c"NSSpeechRecognitionUsageDescription") {
            return;
        }
        let (answered, answer) = mpsc::channel::<()>();
        let done = RcBlock::new(move |_status: isize| {
            let _ = answered.send(());
        });
        let _: () = unsafe { msg_send![class!(SFSpeechRecognizer), requestAuthorization: &*done] };
        let _ = answer.recv_timeout(PATIENCE);
    }
}

#[tauri::command(async)]
pub fn mac_access() -> MacAccess {
    #[cfg(target_os = "macos")]
    {
        MacAccess { microphone: mac::microphone(), speech: mac::speech() }
    }
    #[cfg(not(target_os = "macos"))]
    {
        MacAccess { microphone: "unknown", speech: "unknown" }
    }
}

/// Lässt macOS fragen, falls es das noch nie getan hat, und wartet auf die Antwort.
#[tauri::command(async)]
pub fn mac_access_ask(kind: String) -> MacAccess {
    #[cfg(target_os = "macos")]
    match kind.as_str() {
        "microphone" => mac::ask_microphone(),
        "speech" => mac::ask_speech(),
        _ => {}
    }
    #[cfg(not(target_os = "macos"))]
    let _ = kind;
    mac_access()
}

/// Öffnet „Datenschutz & Sicherheit“ in den Systemeinstellungen, bei bekannter Freigabe gleich deren Liste.
#[tauri::command(async)]
pub fn mac_access_settings(kind: String) -> Result<(), String> {
    let page = match kind.as_str() {
        "microphone" => "Privacy_Microphone",
        "speech" => "Privacy_SpeechRecognition",
        // „Bildschirm- & Systemaudioaufnahme“
        "system-audio" => "Privacy_ScreenCapture",
        "accessibility" => "Privacy_Accessibility",
        _ => "Privacy",
    };
    #[cfg(target_os = "macos")]
    {
        let status = std::process::Command::new("/usr/bin/open")
            .arg(format!("x-apple.systempreferences:com.apple.preference.security?{page}"))
            .status()
            .map_err(|e| e.to_string())?;
        if status.success() { Ok(()) } else { Err("System Settings didn't open.".into()) }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = page;
        Err("Only on a Mac.".into())
    }
}
