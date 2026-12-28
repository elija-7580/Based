// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//! „Write anywhere“ (Mac): ein Tastenkürzel in jedem Programm öffnet ein kleines Based-Fenster, das mit dem Wissen
//! aus dem Gedächtnis im eigenen Ton schreibt und das Ergebnis dort einfügt, wo der Cursor stand.
//!
//! Was die Hülle dafür tut – und was nicht:
//! - Gelesen wird NUR im Moment des Tastendrucks, und nur das Feld mit dem Cursor im vordersten Programm (Text,
//!   Markierung, Name des Programms, Fenstertitel) über die Bedienungshilfen von macOS. Kein Mitlesen im
//!   Hintergrund, keine Bildschirmfotos, keine Passwortfelder (`AXSecureTextField`).
//! - Eingefügt wird über die Zwischenablage und ⌘V im Programm von vorher; ihr ganzer alter Inhalt (auch Bilder und
//!   Dateien) kommt danach zurück.
//! - Ohne die Freigabe „Bedienungshilfen“ wird nichts gelesen; das kleine Fenster sagt, was fehlt, und führt an die
//!   richtige Stelle der Systemeinstellungen. Der Tastendruck selbst braucht die Freigabe nicht.
//! Ablauf und Oberfläche: apps/web/src/desktop/anywhere.ts und AnywherePanel.tsx.
use serde::Serialize;
use std::sync::Mutex;
use tauri::{Emitter, Manager};

pub const WINDOW: &str = "anywhere";
/// Höchstens so viel Text des Feldes geht an die Oberfläche (und von dort an das Modell).
const MAX_TEXT: usize = 4000;
/// Eine Markierung wird ganz ersetzt, also muss sie auch ganz gelesen sein. Längeres gilt als gekürzt
/// (`selection_cut`) und wird nicht ersetzt.
const MAX_SELECTION: usize = 24_000;

#[derive(Clone, Default, Serialize)]
pub struct AnywhereContext {
    /// Name des Programms vorn (z. B. „Mail“).
    pub app: String,
    /// Titel des Fensters, falls lesbar.
    pub title: String,
    /// Text des Feldes mit dem Cursor (gekürzt auf das Ende), leer wenn nicht lesbar.
    pub text: String,
    /// Markierter Text.
    pub selection: String,
    /// Die Markierung ist länger als das, was hier steht: das Ergebnis darf sie nicht ersetzen.
    pub selection_cut: bool,
    /// Passwortfeld: nichts gelesen.
    pub secure: bool,
    /// Based selbst war vorn: nichts gelesen, geschrieben wird nur nach der Anweisung.
    pub own: bool,
    /// Die Freigabe „Bedienungshilfen“ fehlt: nichts gelesen, Einfügen geht nicht.
    pub needs_access: bool,
}

#[derive(Default)]
pub struct AnywhereState {
    context: Mutex<AnywhereContext>,
    /// Prozess, der beim Tastendruck vorn war – dorthin wird eingefügt.
    pid: Mutex<i32>,
    /// Feld und Markierung von damals: eingefügt wird nur, wenn beides noch dasselbe ist.
    #[cfg(target_os = "macos")]
    target: Mutex<Option<mac::Target>>,
    shortcut: Mutex<Option<String>>,
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{AnywhereContext, Inserted, MAX_SELECTION, MAX_TEXT};
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use std::ffi::{c_char, c_void, CStr, CString};

    type CFRef = *const c_void;

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrustedWithOptions(options: CFRef) -> u8;
        fn AXUIElementCreateSystemWide() -> CFRef;
        fn AXUIElementCopyAttributeValue(element: CFRef, attribute: CFRef, value: *mut CFRef) -> i32;
        fn AXUIElementSetMessagingTimeout(element: CFRef, seconds: f32) -> i32;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(cf: CFRef);
        fn CFEqual(a: CFRef, b: CFRef) -> u8;
        fn CFGetTypeID(cf: CFRef) -> usize;
        fn CFStringGetTypeID() -> usize;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceCreate(state: i32) -> CFRef;
        fn CGEventCreateKeyboardEvent(source: CFRef, key: u16, down: bool) -> CFRef;
        fn CGEventSetFlags(event: CFRef, flags: u64);
        fn CGEventPost(tap: u32, event: CFRef);
    }

    /// NSString (autoreleased) aus Rust-Text; NSString und CFString sind dasselbe Objekt (toll-free bridging).
    unsafe fn ns(s: &str) -> *mut AnyObject {
        let Ok(c) = CString::new(s) else { return std::ptr::null_mut() };
        msg_send![class!(NSString), stringWithUTF8String: c.as_ptr()]
    }

    unsafe fn text_of(s: *mut AnyObject) -> String {
        if s.is_null() {
            return String::new();
        }
        let utf8: *const c_char = msg_send![s, UTF8String];
        if utf8.is_null() {
            return String::new();
        }
        CStr::from_ptr(utf8).to_string_lossy().into_owned()
    }

    /// Hat Based die Freigabe „Bedienungshilfen“? `prompt`: macOS zeigt seine Nachfrage, falls nicht.
    pub fn trusted(prompt: bool) -> bool {
        autoreleasepool(|_| unsafe {
            if !prompt {
                return AXIsProcessTrustedWithOptions(std::ptr::null()) != 0;
            }
            // { kAXTrustedCheckOptionPrompt: true } – der Schlüssel ist die Zeichenkette „AXTrustedCheckOptionPrompt“.
            let yes: *mut AnyObject = msg_send![class!(NSNumber), numberWithBool: true];
            let key = ns("AXTrustedCheckOptionPrompt");
            let options: *mut AnyObject = msg_send![class!(NSDictionary), dictionaryWithObject: yes, forKey: key];
            AXIsProcessTrustedWithOptions(options as CFRef) != 0
        })
    }

    /// Attribut eines AX-Elements; der Aufrufer gibt das Ergebnis frei.
    unsafe fn attribute(element: CFRef, name: &str) -> Option<CFRef> {
        let mut value: CFRef = std::ptr::null();
        let err = AXUIElementCopyAttributeValue(element, ns(name) as CFRef, &mut value);
        if err != 0 || value.is_null() {
            None
        } else {
            Some(value)
        }
    }

    unsafe fn string_attribute(element: CFRef, name: &str) -> String {
        let Some(value) = attribute(element, name) else { return String::new() };
        let out = if CFGetTypeID(value) == CFStringGetTypeID() { text_of(value as *mut AnyObject) } else { String::new() };
        CFRelease(value);
        out
    }

    /// Das Ende eines langen Textes behalten (dort steht, woran gerade geschrieben wird), an einer Zeichengrenze.
    fn tail(s: &str, max: usize) -> String {
        if s.len() <= max {
            return s.to_string();
        }
        let mut start = s.len() - max;
        while !s.is_char_boundary(start) {
            start += 1;
        }
        s[start..].to_string()
    }

    /// Ein festgehaltenes Element der Bedienungshilfen; wird mit dem Wert freigegeben. Als Zahl, damit es zwischen den
    /// Threads der Hülle wandern darf (AXUIElement ist nur ein Verweis und dafür gemacht).
    struct Held(usize);
    impl Drop for Held {
        fn drop(&mut self) {
            unsafe { CFRelease(self.0 as CFRef) }
        }
    }
    impl PartialEq for Held {
        fn eq(&self, other: &Self) -> bool {
            unsafe { CFEqual(self.0 as CFRef, other.0 as CFRef) != 0 }
        }
    }

    /// Wo der Cursor stand: Feld, Fenster, Text und Markierung (ungekürzt, nur im Speicher der Hülle).
    pub struct Target {
        field: Held,
        window: Option<Held>,
        role: String,
        text: String,
        selection: String,
    }
    impl Target {
        /// Dasselbe Feld mit derselben Markierung. Manche Programme geben für dasselbe Feld jedes Mal ein neues
        /// Element heraus; dann müssen Fenster, Art und Inhalt übereinstimmen.
        fn is(&self, now: &Target) -> bool {
            self.selection == now.selection
                && (self.field == now.field || (self.window.is_some() && self.window == now.window && self.role == now.role && self.text == now.text))
        }
    }

    /// Das Feld mit dem Cursor. `Err(true)`: ein Passwortfeld (nichts gelesen), `Err(false)`: keines lesbar.
    unsafe fn focused() -> Result<Target, bool> {
        let system = AXUIElementCreateSystemWide();
        if system.is_null() {
            return Err(false);
        }
        // Ein Programm, das nicht antwortet, hält den Tastendruck höchstens eine Sekunde auf.
        AXUIElementSetMessagingTimeout(system, 1.0);
        let field = attribute(system, "AXFocusedUIElement");
        CFRelease(system);
        let Some(field) = field.map(|f| Held(f as usize)) else { return Err(false) };
        let at = field.0 as CFRef;
        let role = string_attribute(at, "AXRole");
        if role == "AXSecureTextField" || string_attribute(at, "AXSubrole") == "AXSecureTextField" {
            return Err(true);
        }
        let (text, selection) = (string_attribute(at, "AXValue"), string_attribute(at, "AXSelectedText"));
        let window = attribute(at, "AXWindow").map(|w| Held(w as usize));
        Ok(Target { field, window, role, text, selection })
    }

    /// Prozess des Programms, das gerade vorn ist.
    unsafe fn front_pid() -> i32 {
        let workspace: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
        let front: *mut AnyObject = msg_send![workspace, frontmostApplication];
        if front.is_null() { 0 } else { msg_send![front, processIdentifier] }
    }

    /// Programm vorn (Name, Prozess) und das Feld mit dem Cursor. Ohne Freigabe oder mit Based selbst vorn nur der
    /// Prozess und der Grund. `None`: kein Programm vorn.
    pub fn capture() -> Option<(AnywhereContext, i32, Option<Target>)> {
        let needs_access = !trusted(false);
        autoreleasepool(|_| unsafe {
            let workspace: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
            let front: *mut AnyObject = msg_send![workspace, frontmostApplication];
            if front.is_null() {
                return None;
            }
            let pid: i32 = msg_send![front, processIdentifier];
            if pid == std::process::id() as i32 {
                return Some((AnywhereContext { own: true, needs_access, ..Default::default() }, pid, None));
            }
            let name: *mut AnyObject = msg_send![front, localizedName];
            let mut ctx = AnywhereContext { app: text_of(name), needs_access, ..Default::default() };
            if needs_access {
                return Some((ctx, pid, None));
            }
            let target = match focused() {
                Ok(target) => target,
                Err(secure) => {
                    ctx.secure = secure;
                    return Some((ctx, pid, None));
                }
            };
            ctx.text = tail(&target.text, MAX_TEXT);
            ctx.selection = tail(&target.selection, MAX_SELECTION);
            ctx.selection_cut = ctx.selection.len() < target.selection.len();
            if let Some(window) = &target.window {
                ctx.title = string_attribute(window.0 as CFRef, "AXTitle");
            }
            Some((ctx, pid, Some(target)))
        })
    }

    unsafe fn pasteboard() -> *mut AnyObject {
        msg_send![class!(NSPasteboard), generalPasteboard]
    }

    /// Kopie von allem, was in der Zwischenablage liegt: jeder Eintrag mit allen Formaten (Text, Bild, Datei …).
    /// Eigene Einträge, weil die der Zwischenablage nach `clearContents` nicht mehr gelten. Liste gehört dem Aufrufer.
    unsafe fn saved_pasteboard(board: *mut AnyObject) -> Option<Retained<AnyObject>> {
        let copies: Retained<AnyObject> = msg_send![class!(NSMutableArray), new];
        let items: *mut AnyObject = msg_send![board, pasteboardItems];
        if items.is_null() {
            return None;
        }
        let count: usize = msg_send![items, count];
        for i in 0..count {
            let item: *mut AnyObject = msg_send![items, objectAtIndex: i];
            let copy: Retained<AnyObject> = msg_send![class!(NSPasteboardItem), new];
            let types: *mut AnyObject = msg_send![item, types];
            if types.is_null() {
                continue;
            }
            let kinds: usize = msg_send![types, count];
            for k in 0..kinds {
                let kind: *mut AnyObject = msg_send![types, objectAtIndex: k];
                let data: *mut AnyObject = msg_send![item, dataForType: kind];
                if !data.is_null() {
                    let _: bool = msg_send![&*copy, setData: data, forType: kind];
                }
            }
            let _: () = msg_send![&*copies, addObject: &*copy];
        }
        Some(copies)
    }

    /// Programm `pid` nach vorn holen; `false`, wenn es nicht mehr läuft.
    pub fn activate(pid: i32) -> bool {
        autoreleasepool(|_| unsafe {
            let app: *mut AnyObject = msg_send![class!(NSRunningApplication), runningApplicationWithProcessIdentifier: pid];
            if app.is_null() {
                return false;
            }
            // NSApplicationActivateIgnoringOtherApps = 1 << 1
            let options: usize = 1 << 1;
            let _: bool = msg_send![app, activateWithOptions: options];
            true
        })
    }

    /// Den alten Inhalt zurücklegen. War die Zwischenablage leer, wird sie es wieder; hat inzwischen jemand etwas
    /// kopiert (`changeCount` ist nicht mehr unserer), gilt das Neue.
    fn restore(before: &Option<Retained<AnyObject>>, ours: isize) {
        autoreleasepool(|_| unsafe {
            let board = pasteboard();
            let now: isize = msg_send![board, changeCount];
            if now != ours {
                return;
            }
            let _: isize = msg_send![board, clearContents];
            if let Some(old) = before {
                let count: usize = msg_send![&**old, count];
                if count > 0 {
                    let _: bool = msg_send![board, writeObjects: &**old];
                }
            }
        });
    }

    /// ⌘V an das Programm vorn; `false`, wenn macOS die Tastendrücke nicht erzeugt.
    fn press_paste() -> bool {
        unsafe {
            // kCGEventSourceStateCombinedSessionState = 0, Taste V = 9, kCGEventFlagMaskCommand = 1 << 20, kCGHIDEventTap = 0
            let source = CGEventSourceCreate(0);
            let events = [true, false].map(|down| CGEventCreateKeyboardEvent(source, 9, down));
            // Beide oder keiner: ein Druck ohne Loslassen hielte ⌘V gedrückt.
            let ready = events.iter().all(|e| !e.is_null());
            for event in events.into_iter().filter(|e| !e.is_null()) {
                if ready {
                    CGEventSetFlags(event, 1 << 20);
                    CGEventPost(0, event);
                }
                CFRelease(event);
            }
            if !source.is_null() {
                CFRelease(source);
            }
            ready
        }
    }

    /// `text` in das Programm `pid` einfügen: nach vorn holen, nachsehen, ob dort noch dasselbe Feld mit derselben
    /// Markierung wartet, ⌘V, danach die Zwischenablage zurücksetzen.
    pub fn insert(pid: i32, target: Option<&Target>, text: &str) -> Inserted {
        // Ohne Text im Sinne von NSString gibt es nichts einzufügen (ein Nullzeichen beendet ihn).
        if text.contains('\0') || !activate(pid) {
            return Inserted::Failed;
        }
        let in_front = (0..10).any(|n| {
            std::thread::sleep(std::time::Duration::from_millis(if n == 0 { 220 } else { 80 }));
            autoreleasepool(|_| unsafe { front_pid() }) == pid
        });
        if !in_front {
            return Inserted::Failed;
        }
        let same = autoreleasepool(|_| unsafe {
            match (target, focused()) {
                (Some(then), Ok(now)) => then.is(&now),
                // Damals wie heute nichts lesbar: es bleibt beim Programm. Ein Passwortfeld war es nie.
                (None, Err(false)) => true,
                _ => false,
            }
        });
        if !same {
            return Inserted::Moved;
        }
        let Some((before, ours, written)) = autoreleasepool(|_| unsafe {
            let board = pasteboard();
            if board.is_null() {
                return None;
            }
            let before = saved_pasteboard(board);
            let _: isize = msg_send![board, clearContents];
            let written: bool = msg_send![board, setString: ns(text), forType: ns("public.utf8-plain-text")];
            let ours: isize = msg_send![board, changeCount];
            Some((before, ours, written))
        }) else {
            return Inserted::Failed;
        };
        if !written || !press_paste() {
            restore(&before, ours);
            return Inserted::Failed;
        }
        // Das Programm liest die Zwischenablage erst beim Einfügen – kurz warten, dann kommt der alte Inhalt zurück.
        std::thread::sleep(std::time::Duration::from_millis(700));
        restore(&before, ours);
        Inserted::Done
    }
}

/// Wie das Einfügen ausging; das kleine Fenster sagt es (`AnywhereInserted` in anywhere.ts).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Inserted {
    Done,
    /// Ein anderes Feld oder eine andere Markierung ist jetzt aktiv: nichts eingefügt.
    Moved,
    Failed,
}

/// Freigabe „Bedienungshilfen“ vorhanden? Mit `prompt` fragt macOS nach.
#[tauri::command(async)]
pub fn anywhere_trusted(prompt: bool) -> bool {
    #[cfg(target_os = "macos")]
    {
        mac::trusted(prompt)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = prompt;
        false
    }
}

/// An die Freigabe „Bedienungshilfen“ führen: Based in die Liste eintragen lassen und genau diese Seite der
/// Systemeinstellungen öffnen. Den Schalter setzt nur der Nutzer.
/// `reset`: vorher den eigenen Eintrag entfernen. macOS bindet ihn an die Signatur der App; nach dem Wechsel von der
/// Ad-hoc-Signatur zu Developer ID steht der alte Schalter auf „an“, gilt aber nicht mehr.
#[tauri::command(async)]
pub fn anywhere_request_access(app: tauri::AppHandle, reset: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use std::process::Command;
        if reset {
            // Nur der Eintrag dieser App (eigene Bundle-ID), nie die der anderen Programme.
            let out = Command::new("/usr/bin/tccutil")
                .args(["reset", "Accessibility", app.config().identifier.as_str()])
                .output()
                .map_err(|e| e.to_string())?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
        }
        mac::trusted(true);
        let status = Command::new("/usr/bin/open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
            .status()
            .map_err(|e| e.to_string())?;
        if status.success() { Ok(()) } else { Err("System Settings didn't open.".into()) }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, reset);
        Err("Only on a Mac.".into())
    }
}

/// Was beim letzten Tastendruck gelesen wurde (das kleine Fenster holt es beim Öffnen).
#[tauri::command]
pub fn anywhere_context(state: tauri::State<'_, AnywhereState>) -> AnywhereContext {
    state.context.lock().map(|c| c.clone()).unwrap_or_default()
}

/// Das kleine Fenster schließen und das Programm von vorher wieder nach vorn holen. Nur ausblenden reicht nicht:
/// Based bliebe das vorderste Programm, und der nächste Tastendruck träfe Based statt des Textfelds.
#[tauri::command(async)]
pub fn anywhere_dismiss(app: tauri::AppHandle, state: tauri::State<'_, AnywhereState>) {
    dismiss(&app, &state);
}

fn dismiss(app: &tauri::AppHandle, state: &AnywhereState) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.hide();
    }
    #[cfg(target_os = "macos")]
    {
        let pid = state.pid.lock().map(|p| *p).unwrap_or(0);
        if pid > 0 && pid != std::process::id() as i32 {
            mac::activate(pid);
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = state;
}

/// Ergebnis dort einfügen, wo der Cursor beim Tastendruck stand. Das kleine Fenster blendet sich vorher aus; geht es
/// nicht, kommt es mit dem Text zurück. Ohne Freigabe verwirft macOS den Tastendruck still, deshalb vorher prüfen.
#[tauri::command(async)]
pub fn anywhere_insert(app: tauri::AppHandle, state: tauri::State<'_, AnywhereState>, text: String) -> Inserted {
    let pid = state.pid.lock().map(|p| *p).unwrap_or(0);
    #[cfg(target_os = "macos")]
    {
        if pid <= 0 || !mac::trusted(false) {
            return Inserted::Failed;
        }
        let window = app.get_webview_window(WINDOW);
        if let Some(window) = &window {
            let _ = window.hide();
        }
        let done = match state.target.lock() {
            Ok(target) => mac::insert(pid, target.as_ref(), &text),
            Err(_) => Inserted::Failed,
        };
        if done != Inserted::Done {
            if let Some(window) = &window {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
        done
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, pid, text);
        Inserted::Failed
    }
}

/// Tastendruck: lesen, merken, das kleine Fenster zeigen. Steht es schon vorn, schließt derselbe Druck es wieder.
/// Es geht immer auf – auch ohne Freigabe und in Based selbst; dann sagt es, was fehlt.
fn open(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let state = app.state::<AnywhereState>();
        if let Some(window) = app.get_webview_window(WINDOW) {
            if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
                dismiss(app, &state);
                return;
            }
        }
        let Some((context, pid, target)) = mac::capture() else { return };
        if let Ok(mut c) = state.context.lock() {
            *c = context;
        }
        if let Ok(mut p) = state.pid.lock() {
            *p = pid;
        }
        if let Ok(mut t) = state.target.lock() {
            *t = target;
        }
        if let Some(window) = app.get_webview_window(WINDOW) {
            let _ = window.center();
            let _ = window.show();
            let _ = window.set_focus();
            let _ = app.emit_to(WINDOW, "anywhere://open", ());
            return;
        }
        let built = tauri::WebviewWindowBuilder::new(app, WINDOW, tauri::WebviewUrl::App("index.html?window=anywhere".into()))
            .title("Based")
            .inner_size(600.0, 340.0)
            .center()
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible_on_all_workspaces(true)
            .focused(true)
            .build();
        if let Err(e) = built {
            eprintln!("anywhere: window: {e}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

/// Tastenkürzel an- oder abmelden (Einstellung „Write anywhere on this Mac“). Gibt zurück, ob es jetzt gilt.
#[tauri::command(async)]
pub fn anywhere_enable(app: tauri::AppHandle, state: tauri::State<'_, AnywhereState>, shortcut: Option<String>) -> Result<bool, String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
    let mut current = state.shortcut.lock().map_err(|e| e.to_string())?;
    if *current == shortcut {
        return Ok(shortcut.is_some());
    }
    if let Some(old) = current.take() {
        let _ = app.global_shortcut().unregister(old.as_str());
    }
    let Some(keys) = shortcut else { return Ok(false) };
    app.global_shortcut()
        .on_shortcut(keys.as_str(), |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                let app = app.clone();
                // Nicht im Ereignis-Thread lesen: ein hängendes Programm darf Based nicht aufhalten.
                std::thread::spawn(move || open(&app));
            }
        })
        .map_err(|e| e.to_string())?;
    *current = Some(keys);
    Ok(true)
}
