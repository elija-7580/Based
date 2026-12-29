# Plattformen

Die Web-App und die nativen Clients nutzen den gemeinsamen TypeScript-Kern. Die [Architektur](architecture/README.md)
zeigt die Einstiegspunkte. Die Angaben zur Verteilung beschreiben den Entwicklungsstand im Dezember 2026.

| Plattform | Wie | Stand | Verteilung |
|---|---|---|---|
| Mac | Tauri 2 (`apps/desktop`), macOS 13+, Apple Silicon und Intel | täglich gebaut, mit Developer ID signiert und notarisiert, aktualisiert sich selbst | GitHub-Release „Based Next“; „Based Notes Beta“ nur mit Einladung |
| iPhone, iPad | SwiftUI und WebKit mit Share Extension (`apps/mobile/ios`), iOS 17+ | interner TestFlight-Test | noch nicht öffentlich |
| Apple Watch | nativ (`apps/watch`), watchOS 10+ | mit dem iPhone-Bau | wie iPhone |
| Browser | `apps/web` als installierbare Web-App ([INSTALL.md](../apps/web/INSTALL.md)) | läuft; selbst bereitstellen | kein fertiges Paket |
| Server | `apps/server` in Docker ([deploy/](../deploy/README.md)) | Linux; auch als lokaler Server in der Mac-App | bauen aus dem Repo, kein fertiges Image |
| Android | [Jetpack Compose und WebView](../apps/android/README.md), Android 9+ | Testversion | lokaler Build |
| Windows, Linux (Desktop) | über den Browser | keine eigene App | – |

Details: [desktop.md](desktop.md), [mobile.md](mobile.md), [watch.md](watch.md), [server.md](server.md),
[sync-protocol.md](sync-protocol.md), [data-format.md](data-format.md).
