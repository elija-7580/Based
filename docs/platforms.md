# Plattformen

Stand 24. 12. 2026. Eine Oberfläche (`apps/web`) für alle Geräte, je Plattform in einer dünnen Hülle (ADR 0011). Der
Plan aus der Swift-Zeit steht in der Git-Historie dieser Datei.

| Plattform | Wie | Stand | Verteilung |
|---|---|---|---|
| Mac | Tauri 2 (`apps/desktop`), macOS 13+, Apple Silicon und Intel | täglich gebaut, mit Developer ID signiert und notarisiert, aktualisiert sich selbst | GitHub-Release „Based Next“; „Based Notes Beta“ nur mit Einladung |
| iPhone, iPad | WebKit-Hülle mit Share Extension (`apps/mobile/ios`), iOS 17+ | interner TestFlight-Test | noch nicht öffentlich |
| Apple Watch | nativ (`apps/watch`), watchOS 10+ | mit dem iPhone-Bau | wie iPhone |
| Browser | `apps/web` als installierbare Web-App ([INSTALL.md](../apps/web/INSTALL.md)) | läuft; selbst bereitstellen | kein fertiges Paket |
| Server | `apps/server` in Docker ([deploy/](../deploy/README.md)) | Linux; auch als lokaler Server in der Mac-App | bauen aus dem Repo, kein fertiges Image |
| Windows, Linux (Desktop), Android | über den Browser | keine eigene App | – |

Details: [desktop.md](desktop.md), [mobile.md](mobile.md), [watch.md](watch.md), [server.md](server.md),
[sync-protocol.md](sync-protocol.md), [data-format.md](data-format.md).
