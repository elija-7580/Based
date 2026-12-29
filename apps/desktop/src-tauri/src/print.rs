// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//! Drucken am Mac: `print()` eines Rahmens tut in der WKWebView nichts (Astra, 28.12.2026, M302 und M303). Deshalb lädt
//! die Hülle dasselbe Blatt in eine eigene, unsichtbare WebView und öffnet darüber den Druckdialog von macOS am Fenster,
//! aus dem gedruckt wird. Das Blatt führt keine Skripte aus (Mail) und erreicht keinen Befehl der App.
//! Ablauf auf der Seite der Oberfläche: apps/web/src/shell/print.ts.

/// Öffnet den Druckdialog für `html`. Kommt erst zurück, wenn er wirklich da ist; sonst mit dem Grund als Fehler.
#[tauri::command(async)]
pub fn print_html(window: tauri::WebviewWindow, html: String, title: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        mac::print(&window, html, title)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, html, title);
        Err("Printing isn't available here.".into())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::encode::{Encode, Encoding};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{class, msg_send};
    use std::cell::RefCell;
    use std::ffi::CString;
    use std::sync::mpsc::channel;
    use std::time::{Duration, Instant};

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGPoint {
        x: f64,
        y: f64,
    }
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGSize {
        width: f64,
        height: f64,
    }
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGRect {
        origin: CGPoint,
        size: CGSize,
    }
    unsafe impl Encode for CGPoint {
        const ENCODING: Encoding = Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]);
    }
    unsafe impl Encode for CGSize {
        const ENCODING: Encoding = Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]);
    }
    unsafe impl Encode for CGRect {
        const ENCODING: Encoding = Encoding::Struct("CGRect", &[CGPoint::ENCODING, CGSize::ENCODING]);
    }

    thread_local! {
        /// Das Blatt, das gerade gedruckt wird (nur im Hauptthread). Es muss leben, solange macOS druckt, also auch nach
        /// dem Schließen des Dialogs; das nächste Blatt ersetzt es.
        static SHEET: RefCell<Option<Retained<AnyObject>>> = const { RefCell::new(None) };
    }

    const FAILED: &str = "The print dialog didn't open.";
    /// So lange darf das Blatt laden (Bilder aus dem Netz); danach wird gedruckt, was da ist.
    const LOAD: Duration = Duration::from_secs(15);
    const OPEN: Duration = Duration::from_secs(5);
    const STEP: Duration = Duration::from_millis(50);

    fn ns(s: &str) -> Option<Retained<AnyObject>> {
        // Ein Nullzeichen beendete den Text mitten im Blatt.
        let c = CString::new(s.replace('\0', "")).ok()?;
        unsafe { msg_send![class!(NSString), stringWithUTF8String: c.as_ptr()] }
    }

    /// `f` im Hauptthread ausführen und auf das Ergebnis warten: AppKit und WebKit gehören ihm allein.
    fn on_main<T: Send + 'static>(window: &tauri::WebviewWindow, f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
        let (tx, rx) = channel();
        window
            .run_on_main_thread(move || {
                let _ = tx.send(f());
            })
            .map_err(|e| e.to_string())?;
        rx.recv().map_err(|_| FAILED.to_string())
    }

    /// Alle `STEP` fragen, bis `f` ja sagt; `false` nach `limit`.
    fn wait(window: &tauri::WebviewWindow, limit: Duration, f: impl Fn() -> bool + Clone + Send + 'static) -> Result<bool, String> {
        let end = Instant::now() + limit;
        loop {
            if on_main(window, f.clone())? {
                return Ok(true);
            }
            if Instant::now() >= end {
                return Ok(false);
            }
            std::thread::sleep(STEP);
        }
    }

    /// Hängt am Fenster schon ein Dialog (Drucken, Ordnerwahl)?
    fn has_sheet(window: usize) -> bool {
        let sheet: *mut AnyObject = unsafe { msg_send![window as *mut AnyObject, attachedSheet] };
        !sheet.is_null()
    }

    fn load(html: &str) -> Option<()> {
        unsafe {
            let config: Retained<AnyObject> = msg_send![class!(WKWebViewConfiguration), new];
            let page: *mut AnyObject = msg_send![&*config, defaultWebpagePreferences];
            let _: () = msg_send![page, setAllowsContentJavaScript: Bool::NO];
            // Größe eines A4-Blatts in Punkten; der Druck bricht danach selbst auf das gewählte Papier um.
            let frame = CGRect { origin: CGPoint { x: 0.0, y: 0.0 }, size: CGSize { width: 595.0, height: 842.0 } };
            let raw: *mut AnyObject = msg_send![class!(WKWebView), alloc];
            let raw: *mut AnyObject = msg_send![raw, initWithFrame: frame, configuration: &*config];
            let view = Retained::from_raw(raw)?;
            let text = ns(html)?;
            let base: *const AnyObject = std::ptr::null();
            let _: *mut AnyObject = msg_send![&*view, loadHTMLString: &*text, baseURL: base];
            SHEET.with(|s| *s.borrow_mut() = Some(view));
            Some(())
        }
    }

    fn loaded() -> bool {
        SHEET.with(|s| s.borrow().as_ref().is_some_and(|view| {
            let busy: Bool = unsafe { msg_send![&**view, isLoading] };
            !busy.as_bool()
        }))
    }

    fn open(window: usize, title: &str) -> Option<()> {
        SHEET.with(|s| unsafe {
            let sheet = s.borrow();
            let view = sheet.as_ref()?;
            let shared: *mut AnyObject = msg_send![class!(NSPrintInfo), sharedPrintInfo];
            // Kopie: Papier und Ränder dieses Blatts sollen nicht für die ganze App gelten.
            let info: Retained<AnyObject> = msg_send![shared, copy];
            let margin = 45.0f64;
            let _: () = msg_send![&*info, setTopMargin: margin];
            let _: () = msg_send![&*info, setBottomMargin: margin];
            let _: () = msg_send![&*info, setLeftMargin: margin];
            let _: () = msg_send![&*info, setRightMargin: margin];
            let job: *mut AnyObject = msg_send![&**view, printOperationWithPrintInfo: &*info];
            if job.is_null() {
                return None;
            }
            if let Some(name) = ns(title) {
                // Zugleich der Vorschlag für den Dateinamen bei „Als PDF sichern“.
                let _: () = msg_send![job, setJobTitle: &*name];
            }
            // Ohne eigene Größe druckt WebKit leere Seiten.
            let paper: *mut AnyObject = msg_send![job, view];
            if !paper.is_null() {
                let bounds: CGRect = msg_send![&**view, bounds];
                let _: () = msg_send![paper, setFrame: bounds];
            }
            let none: *const AnyObject = std::ptr::null();
            let _: () = msg_send![
                job,
                runOperationModalForWindow: window as *mut AnyObject,
                delegate: none,
                didRunSelector: None::<objc2::runtime::Sel>,
                contextInfo: std::ptr::null_mut::<std::ffi::c_void>()
            ];
            Some(())
        })
    }

    pub fn print(window: &tauri::WebviewWindow, html: String, title: String) -> Result<(), String> {
        // Als Zahl, damit der Zeiger in den Hauptthread mitgeht; benutzt wird er nur dort.
        let target = window.ns_window().map_err(|e| e.to_string())? as usize;
        if on_main(window, move || has_sheet(target))? {
            return Err("Another dialog is still open in this window.".into());
        }
        on_main(window, move || load(&html))?.ok_or(FAILED)?;
        wait(window, LOAD, loaded)?;
        on_main(window, move || open(target, &title))?.ok_or(FAILED)?;
        if wait(window, OPEN, move || has_sheet(target))? { Ok(()) } else { Err(FAILED.into()) }
    }
}
