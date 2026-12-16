# Based auf der Apple Watch

Die native Watch-App ab watchOS 10 erfasst Gedanken per Mikrofon, Diktat oder Tastatur. Die Komplikation, die Aktionstaste und der Kurzbefehl „Record a Thought“ öffnen die Aufnahme. Unter der Aufnahmetaste steht die Zahl der heutigen Notizen und der noch wartenden Übertragungen.

## Von der Uhr in den Workspace

1. Die Watch schreibt eine Textdatei oder eine AAC-Aufnahme mit UUID, Aufnahmezeit und Dauer in den lokalen Ausgang. Die Übertragung über `WCSession.transferFile` läuft auch dann später weiter, wenn das iPhone beim Aufnehmen außer Reichweite war. Der Ausgang bleibt bis zum erfolgreichen Transport erhalten.
2. Auf dem iPhone übernimmt `apps/mobile/ios/App/NativeInbox.swift` die Datei direkt im Empfangs-Callback in die App Group. Ein fertiger Datensatz wird durch eine atomare Umbenennung sichtbar. Die frühere Tauri-App legte solche Dateien in `Application Support/watch-inbox` ab. Offene Einträge aus diesem Ordner importiert die App unter derselben UUID.
3. Beim Öffnen der App und nach dem Ereignis `based:capture-inbox` liest `apps/web/src/mobile/nativeInbox.ts` die Warteschlange aus. Erst wenn der Workspace den Eintrag gespeichert hat, bestätigt die Oberfläche mit `done`. Fehler lassen den Eintrag für den nächsten Versuch stehen.

Die Watch braucht ein gekoppeltes iPhone mit installierter Based-App. Die Aufnahme gelangt über den Workspace-Sync auf weitere Geräte. Für die Transkription wird ein verfügbarer Transkriptionsdienst benötigt.

## Bauen und testen

Die [iOS-Anleitung](mobile.md) beschreibt das gemeinsame Gerätearchiv. XcodeGen erzeugt aus `apps/mobile/ios/project.yml` und `apps/watch/project.yml` ein Projekt, in dem die Watch-App unter `Based.app/Watch/BasedWatch.app` und die Komplikation im Ordner `PlugIns` der Watch-App liegen.

```sh
swift test --package-path apps/watch
pnpm --filter @based/mobile ios:test
pnpm --filter @based/mobile ios:archive
```

Für eine separat gestartete Watch-Simulation kannst du in `apps/watch` mit `xcodegen generate` das Projekt `BasedWatch.xcodeproj` erzeugen. Das Signieren und Hochladen für TestFlight erfolgt gemeinsam über die iOS-App.

Auf echten Geräten bleiben die Aufnahme bei gesenktem Handgelenk, die Übertragung bei geschlossener iPhone-App und die Darstellung der Komplikation auf verschiedenen Zifferblättern zu prüfen.
