# Based auf der Apple Watch

Die native Watch-App ab watchOS 10 erfasst Gedanken per Mikrofon, Diktat oder Tastatur. Die Komplikation, die Aktionstaste und der Kurzbefehl „Record a Thought“ öffnen die Aufnahme. Unter der Aufnahmetaste steht die Zahl der heutigen Notizen und der noch wartenden Übertragungen.

## Von der Uhr in den Workspace

1. Die Watch schreibt eine Textdatei oder eine AAC-Aufnahme mit UUID, Aufnahmezeit und Dauer in den lokalen Ausgang. Die Übertragung über `WCSession.transferFile` läuft auch dann später weiter, wenn das iPhone beim Aufnehmen außer Reichweite war. Der Ausgang bleibt erhalten, bis das iPhone die Ablage in seiner Warteschlange bestätigt. Nach 60 Minuten geht eine Aufnahme in einer zweiten Notiz weiter, weil das iPhone höchstens 32 MB je Notiz annimmt. Beendet ein Anruf oder ein voller Speicher die Aufnahme, bleibt das bis dahin Gesagte und die Uhr sagt es. Eine Datei ohne Eintrag im Verzeichnis findet der nächste Start wieder.
2. Auf dem iPhone übernimmt `apps/mobile/ios/App/NativeInbox.swift` die Datei direkt im Empfangs-Callback in die App Group. Eine atomare Umbenennung macht den fertigen Datensatz sichtbar. Erst danach sendet das iPhone die UUID über `WCSession.transferUserInfo` zurück. Bei verlorener Bestätigung kann die Watch dieselbe Datei erneut senden. Die frühere Tauri-App legte solche Dateien in `Application Support/watch-inbox` ab. Offene Einträge aus diesem Ordner importiert die App unter derselben UUID.
3. Beim Öffnen und bei der Rückkehr zur App, nach dem Ereignis `based:capture-inbox` und sobald der Speicher wieder beschreibbar ist, liest `apps/web/src/mobile/nativeInbox.ts` die Warteschlange aus. Erst wenn der Workspace den Eintrag einschließlich etwaiger Anhänge dauerhaft gespeichert hat, bestätigt die Oberfläche mit `done`. Bei einem Abbruch zwischen Speichern und Bestätigen findet der nächste Versuch über dieselbe UUID die vorhandene Seite und den Eingangsbeleg.
4. Jede gespeicherte Aufnahme geht danach zur Spracherkennung (`saveCapture` in `apps/web/src/inbox/capture.ts`, derselbe Weg wie „Record“ am Handy und die Sprachnotiz am Mac). Die Notiz heißt zuerst „Voice note — Datum“ und nach dem Transkript nach dem Gesagten. Ist kein Server erreichbar, der transkribieren kann, bleibt die Aufnahme abspielbar und vorgemerkt („Recording saved · transcript comes later“); beim nächsten Öffnen, bei wieder vorhandenem Netz oder nach einer geänderten Serververbindung wird sie nachgeholt. Scheitert die Spracherkennung, steht die Meldung mit „Try again“ an der Aufnahme. Seit 22.12.2026 braucht es dafür keine offene App mehr: sobald die Datei am Server liegt, dekodiert er sie selbst (ffmpeg) und transkribiert sie (`apps/server/src/voice-transcripts.ts`); alte Notizen „Watch recording.m4a“ bekommen beim nächsten Serverstart ihren Namen. Neue Sprachnotizen liegen als Unterseiten in „Voice notes“.

Die Watch braucht ein gekoppeltes iPhone mit installierter Based-App. Die Aufnahme gelangt über den Workspace-Sync auf weitere Geräte. Für die Transkription wird ein verfügbarer Transkriptionsdienst benötigt: whisper.cpp auf dem verbundenen `based-server` (`/local/transcribe`) oder der lokale Server der Mac-App.

## Inbox und Freigaben

Das Ablagefach neben der Tastatur öffnet die Inbox. Unter „On this watch“ stehen bis zu fünf ausstehende Aufnahmen und Notizen mit Uhrzeit. Nach drei automatischen Sendeversuchen bleiben unbestätigte Notizen dort liegen. „Retry transfer“ stößt den Versand erneut an, sobald keine Übertragung derselben Datei mehr läuft. Das hilft auch nach einem Update des iPhones, wenn die vorherige App noch keine Speicherbestätigung senden konnte. Neue Aufnahmen sind auch ohne Verbindung möglich.

Für „Refresh“ muss Based auf dem gekoppelten iPhone im Vordergrund sein. Die Uhr lädt dann bis zu acht aktuelle Inbox-Einträge und vier offene Anfragen aus dem dauerhaft gespeicherten Workspace. Die Uhr speichert diese Vorschau nicht auf dem Gerät. Wenn eine Anfrage zu lang für die vollständige Prüfung auf der Uhr ist, zeigt sie dort nur den Titel und verweist auf das iPhone.

Bei unterbrochenem oder unvollständigem Abgleich zeigt die Uhr den letzten lokal gespeicherten Stand mit einem Hinweis an. Entscheidungen sind gesperrt. Sobald das iPhone wieder synchronisiert ist, lädt „Refresh“ die aktuellen Anfragen. Ein rein lokaler Workspace braucht dafür keine Serververbindung.

„Allow once“ erfordert eine zweite Bestätigung. „Decline“ lehnt die Anfrage ab. Die Freigabe gilt für genau die angezeigte Fassung. Eine Aktualisierung oder der Ablauf von zwei Minuten macht den bisherigen Verweis ungültig. Bei einem Verbindungsabbruch nach dem Antippen zuerst auf dem iPhone prüfen, ob die Entscheidung angekommen ist.

## Bauen und testen

Die [iOS-Anleitung](mobile.md) beschreibt das gemeinsame Gerätearchiv. XcodeGen erzeugt aus `apps/mobile/ios/project.yml` und `apps/watch/project.yml` ein Projekt, in dem die Watch-App unter `Based.app/Watch/BasedWatch.app` und die Komplikation im Ordner `PlugIns` der Watch-App liegen.

```sh
swift test --package-path apps/watch
pnpm --filter @based/mobile ios:test
pnpm --filter @based/mobile ios:archive
```

Für eine separat gestartete Watch-Simulation kannst du in `apps/watch` mit `xcodegen generate` das Projekt `BasedWatch.xcodeproj` erzeugen. Das Signieren und Hochladen für TestFlight erfolgt gemeinsam über die iOS-App.

Auf echten Geräten bleiben die Aufnahme bei gesenktem Handgelenk, die Übertragung bei geschlossener iPhone-App und die Darstellung der Komplikation auf verschiedenen Zifferblättern zu prüfen.
