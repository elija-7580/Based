# Based auf dem iPhone und iPad

Die SwiftUI-Ansichten liegen in `apps/mobile/ios/App/Screens`. Über die Brücke in `apps/web/src/mobile` greifen sie auf den Arbeitsbereich zu, den WebKit aus `apps/web/dist` lädt. Das [iOS-Projekt](../apps/mobile/ios/README.md) umfasst auch die Share Extension, die Live Activity für Aufnahmen, die native [Watch-App](watch.md) und ihre Komplikation. iOS 17 und watchOS 10 sind die Mindestversionen. Die Watch ist optional. Alle fünf Komponenten werden im selben Gerätearchiv signiert.

## Wechsel vom alten TestFlight-Build

Der bisherige Tauri-Build 0.1.0 (12) vom 13. Dezember 2026 gehört zum iOS-Eintrag **Based Notes** mit der Kennung `com.friedrich-ulrich.based.next`. Die neue App nutzt denselben Eintrag. Der Name auf dem Home-Bildschirm bleibt **Based**.

**Vor dem Update alle Änderungen auf einem zweiten Gerät prüfen und rein lokale Inhalte separat sichern.** Der Wechsel von `tauri://localhost` auf `http://127.0.0.1:54781` trennt den WebKit-Speicher einschließlich SQLite-WASM in OPFS, Einstellungen und Gerätetoken. Nach dem Update das iPhone mit einem frischen Einmal-Link neu koppeln. Die neue App verändert den alten Web-Speicher nicht. Ein leerer Workspace kann den bisherigen SQLite-Pool samt Verlauf und Anhängen übernehmen, wenn WebKit den alten Ursprung freigibt. Der Transfer läuft in zwei isolierten leeren Dokumenten. Nach jedem Abschnitt werden die geschriebenen Bytes geprüft. Bei Unterbrechung wird die Kopie fortgesetzt. Zugangsdaten und lokal geladene Modelle bleiben beim alten Ursprung. Eine Deinstallation kann den bisherigen Speicher löschen.

Der bisherige native Watch-Eingang in `Application Support/watch-inbox` wird ebenfalls übernommen. Nach dem Schreiben in die App Group wird die alte Metadatendatei als übertragen markiert. Die Originaldatei bleibt erhalten. Wiederholte Zustellung derselben UUID legt keine zweite Aufnahme in der Warteschlange an.

## Gesten auf dem iPhone

- **Suchen** – Von einem Tab nach oben wischen, auch mitten in einem Dokument. Am Seitenanfang kannst du auch nach unten ziehen.
- **Neu** – Das Plus halten, zum gewünschten Eintrag ziehen und loslassen: New page, New task, New event, New project, Quick note. Ein Tipp öffnet dasselbe Menü zum Antippen, ein zweiter schließt es. Alles Seltenere findest du in der Suche („new database“).
- **Schnellnotiz** – Vom Plus nach oben wischen. Die Textnotiz öffnet sich mit dem letzten Entwurf, sofern du einen hast.
- **Menüs** – Auch an Zeilen, Karten und Links gilt: halten, ohne abzusetzen zum Eintrag ziehen, loslassen.
- **Tab wechseln** – Den Finger über die untere Leiste führen und auf dem gewünschten Tab loslassen.
- **Home** – Seitlich über die Seite wischen, um zwischen Pages, Agenda und Ask zu wechseln.
- **Verlauf** – Vom linken Rand nach innen wischen, um zurückzugehen. Der rechte Rand führt wieder vor.
- **Schreiben** – Die Werkzeugleiste über der Tastatur rollt seitlich, nach unten gewischt schließt sie die Tastatur. „/“ öffnet Blöcke, „@“ Erwähnungen, beide als Liste direkt über der Leiste. Im Feld „Ask Based…“ öffnet „/“ am Anfang, was du anlegen kannst, und deine Skills.

Das Häkchen zeigt, dass du loslassen kannst. Zum Abbrechen den Finger vor dem Loslassen zum Startpunkt zurückführen. Unter **More → Gestures** kannst du die Wischgesten auf diesem Gerät abschalten. Prüfe beim ersten Wechsel zwischen den Tabs auf dem iPhone auch das haptische Feedback und wiederhole den Test mit „Bewegung reduzieren“.

## Bauen und prüfen

Auf dem Mac sind Xcode mit iOS- und watchOS-SDK, XcodeGen, Python 3, Node und pnpm erforderlich. Aus dem Repository-Stamm:

```sh
pnpm install --frozen-lockfile
BASED_AI_DEFAULT=on pnpm --filter @based/web build
swift test --package-path apps/watch
pnpm --filter @based/mobile ios:test
pnpm --filter @based/mobile ios:archive
```

`ios:archive` verwendet das zuvor gebaute Web-Frontend und erzeugt ein unsigniertes Gerätearchiv. `ios:source /absoluter/Pfad/Based-iOS.zip` verpackt das vollständige Xcode-Projekt einschließlich Frontend, Build-Skript und Anleitung. Für die Installation, die Kopplung mit dem Mac, das Teilen und die Watch siehe [Anleitung für den Geräteaufbau](../apps/mobile/ios/README.md).

### Leiste, Kopf und Menüs im Simulator prüfen

`apps/mobile/ios/ui-test.sh` baut die App mit `uitests.yml` (das normale Projekt plus UI-Tests, nie im Archiv), legt einen
eigenen Simulator an, füllt ihn mit Beispielen (`UITests/seed.js`), tippt sich hell und dunkel durch die App und legt von
jedem Schritt ein Bild ab (`$BASED_PHOTOS`). Ein offener Simulator bleibt unberührt. Ohne Mac: Workflow `mobile` mit
`simulator: true` starten; Bilder und Protokoll liegen danach auf dem Branch `ci-logs` unter `branch-<name>/simulator-light-1` bis `-light-3` und `simulator-dark-1` bis `-dark-3` (nur einzelne Tests: `tests: "testChat testMail"`).
Auf dem iPhone SE laufen mit `small: true` die Tests für die größte Schrift (`test…Largest`); im iPhone-Lauf werden sie zum Teil übersprungen.
Welche Elemente von iOS kommen, steht in `docs/design/elements.md`, „In der iPhone-App: Elemente von iOS“.

## Signatur und interne Verteilung

| Ziel | Kennung |
| --- | --- |
| iPhone und iPad | `com.friedrich-ulrich.based.next` |
| Share Extension | `com.friedrich-ulrich.based.next.share` |
| Live Activity | `com.friedrich-ulrich.based.next.activity` |
| Apple Watch | `com.friedrich-ulrich.based.next.watchkitapp` |
| Komplikation | `com.friedrich-ulrich.based.next.watchkitapp.widget` |

Nur `Based` und `BasedShare` benötigen die gemeinsame App Group `group.com.friedrich-ulrich.based.next`. Bei der ersten Einrichtung muss das Team für alle fünf Kennungen und diese Gruppe berechtigt sein. Änderungen der App-Gruppenzuordnung erfordern aktualisierte Profile.

- `pnpm --filter @based/mobile ios:export` erstellt ein signiertes Archiv und eine lokal geprüfte IPA. Xcode darf dabei Profile, Zertifikate und Kennungen anlegen oder aktualisieren.
- `pnpm --filter @based/mobile ios:testflight` baut erneut und lädt nach erfolgreicher Prüfung für interne Tests hoch. Die bestehende Gruppe **Intern** war beim ersten Upload auf automatische Verteilung eingestellt. Die Automatisierung ändert keine Testgruppen, lädt keine Tester ein und reicht nichts zum App Review ein.
- Das Skript nutzt den Xcode-Account und die Team-ID aus `APPLE_DEVELOPMENT_TEAM` oder einer eindeutigen lokalen Developer-ID-Identität. Alternativ akzeptiert es `APPLE_API_ISSUER`, `APPLE_API_KEY` und `APPLE_API_KEY_PATH` für einen App-Store-Connect-Schlüssel. Schlüssel und Logs gehören weder ins Repository noch in öffentliche Artefakte.
- In GitHub Actions baut [mobile.yml](../.github/workflows/mobile.yml) bei Pull Requests an der mobilen App ohne Signaturschlüssel. Der manuelle Start mit `testflight=true` nutzt die vorhandenen Secrets `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_P8` und die Team-ID in `APPLE_SIGNING_IDENTITY`. Nur geprüfte Branches ausführen.
- Mit `inspect_build` und einer vorhandenen iOS-Buildnummer liest der Workflow die Verarbeitung, den internen Teststatus und die Einstellungen der Gruppe **Intern** über den App-Store-Connect-Schlüssel. Diese Abfrage hat Vorrang vor `testflight` und lädt nichts hoch. Die Gruppeneinstellungen allein bestätigen keine Installation.
- Xcode kann beim Archivieren für die Watch ein allgemeines Entwicklungsprofil desselben Teams wählen. Beim Export für TestFlight müssen alle fünf Profile exakt zur jeweiligen App-Kennung passen. Für den Kopiervorgang verwendet Xcode die macOS-Version von rsync.

Die Cloud-Signatur kann wegen abweichender Unicode-Normalisierung des Zertifikatsnamens bei Apple scheitern, selbst wenn die lokale Signaturprüfung besteht. Der manuelle TestFlight-Lauf in GitHub Actions verwendet deshalb `ci/ios-appstore-signing.py` mit einem temporären Apple-Distribution-Zertifikat und fünf App-Store-Profilen. Er signiert auf dem Build-Mac, prüft die exportierte IPA und entfernt anschließend die für diesen Lauf erstellten Profile und das Zertifikat. Die App Group und die bisherigen Kennungen müssen im Team bereits eingerichtet sein. Das Skript kann die zusätzliche Kennung `.activity` registrieren.

## Nach dem Upload

1. In **App Store Connect → Based Notes → TestFlight** die Verarbeitung abwarten und eventuelle Fragen zur Exportkonformität klären.
2. Auf einem Testgerät erst die Sicherung und Kopplung überprüfen, anschließend Teilen, Aufnahme, Mikrofonberechtigung und die Zustellung einer Watch-Notiz bei geschlossener App.
3. Die erfolgreiche Archivprüfung dokumentiert Paketaufbau und Inhalte. Eine echte Zustellung auf iPhone und Watch muss am Gerät geprüft werden.

Apple beschreibt die [Aktivierung von Capabilities](https://developer.apple.com/help/account/identifiers/enable-app-capabilities/), [Cloud-Zertifikate](https://developer.apple.com/help/account/certificates/cloud-managed-certificates/) und das [Hochladen von Builds](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/).
