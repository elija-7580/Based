// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// The page window shares the workspace writer and its offline journal with main.
/// There is no accessibility permission and no reading from the foreground app.
pub fn register(app: &tauri::AppHandle) {
    let held = AtomicBool::new(false);
    let result = app.global_shortcut().on_shortcut("CmdOrCtrl+Alt+Shift+I", move |app, _, event| {
        if event.state != ShortcutState::Pressed {
            held.store(false, Ordering::Relaxed);
            return;
        }
        if held.swap(true, Ordering::Relaxed) { return; }
        if let Some(window) = app.get_webview_window("page-capture") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            return;
        }
        let url = tauri::WebviewUrl::App("index.html?window=page&capture=idea".into());
        let result = tauri::WebviewWindowBuilder::new(app, "page-capture", url)
            .title("Capture an idea")
            .inner_size(660.0, 180.0)
            .center()
            .resizable(false)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .focused(true)
            .build();
        if let Err(error) = result {
            eprintln!("Ideenfenster konnte nicht geöffnet werden: {error}");
        }
    });
    if let Err(error) = result {
        eprintln!("Kürzel für Ideen nicht verfügbar: {error}");
    }
}
