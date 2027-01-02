# Based auf Android

Stand 31. Dezember 2026, erste Testversion. Die Schirme sind in Jetpack Compose geschrieben, nach dem Vorbild der
iPhone-App (`apps/mobile/ios/App/Screens`). Daten und Regeln bleiben im Web: Die App enthält den Arbeitsbereich aus
`apps/web/dist` und läuft ohne Server. Android 9 oder neuer, mit „Android System WebView“ ab Version 114
(Mitte 2023). Mit einer älteren sagt die App, dass sie eine neuere braucht.

## Aufbau

| Teil | Aufgabe |
|---|---|
| `assets/bridge.js`, `Bridge.kt` | Der einzige Weg zwischen Web und App, nur für die mitgelieferte Seite. Das Web sieht dieselben Anschlüsse wie am iPhone |
| `Host.kt` | Liefert die Dateien aus der App unter `http://127.0.0.1:54781` aus. Dort hört niemand zu, die App antwortet selbst |
| `Store.kt`, `model/` | Was das Web mit `useNativePart` beschreibt. Unbekannte Angaben werden überlesen |
| `ui/` | Die Schirme. Farben in `Look.kt`, geprüft gegen `tokens.json`. Zeichen, Figuren und den ersten Start (`StartPaths.kt`) erzeugt `node apps/mobile/ios/signs.mjs` |
| `PageDoc.kt`, `ui/Page….kt` | Seiten mit Text: ein Textfeld, das nur Änderungen meldet und annimmt, dazu Leiste, Suche und Eigenschaften |
| `PageDrafts.kt` | Lokale Entwürfe für Felder, Kommentare, Unteraufgaben und neue Zeilen. Beim Wechsel in den Hintergrund beginnt das Schreiben ohne Tippverzögerung. Nach einem Schreibfehler bleibt die letzte Fassung im Speicher und die App versucht es erneut |
| `SystemDialogs.kt`, `MainActivity.kt` | Dateiauswahl und Kamera- oder Mikrofonfreigabe der WebView. Eine verspätete Antwort nach Abbruch oder Neustart des Renderers gilt nie für ein neues Feld |
| `CaptureQueue.kt`, `ShareActivity.kt` | „Teilen“ aus anderen Apps |
| `RecordingService.kt` | Hinweis mit „Stop“ während einer Aufnahme |

Was gezeichnet wird und wie es sich verhält, steht in `docs/design/elements.md` („In SwiftUI“ und „In Compose“).

## Was anders ist als am iPhone

- Zeilen und Karten verschiebt man über das Menü der Zeile, nicht durch Ziehen.
- Die Zurück-Geste von Android ersetzt das Wischen vom linken Rand.
- Auf dem ersten Schirm eines Tabs wechselt seitliches Wischen zum Tab daneben (`Shell.push`, `Shell.drop`). Was selbst
  quer rollt, geht vor. Es gilt auch auf den Zeilen, deren Aktionen stehen im Menü (`LocalStill`). „Swipe gestures“ aus schaltet es ab.
- Kein Widget und keine Uhr-App.
- Die Karte einer Datenbank kommt aus `assets/land.txt`. Ändert sich `land.ts` im Web, erzeugt `node apps/android/land.mjs` sie neu.
- Den QR-Code zum Verbinden liest das Web (`bridge.js` drückt dessen Knopf „Scan QR code“).
- Ein Tipp auf einen Schirm in Compose gilt der WebView nicht als Geste. Links, Dateiauswahl und Kopieren übernimmt
  deshalb die App (`bridge.js`). Anmeldungen, die an `127.0.0.1` zurückkommen müssten, gehen nur am Computer.

Wie auf dem iPhone kann man in Formularen ein Bild aufnehmen oder Fotos und Dateien auswählen. Dazu nutzt
`FormAttach.kt` die Android-Systemdialoge, `FormAttach.swift` die Foto- und Dateiauswahl von iOS.

Wo das Web es mit `dictate` oder `scan` verlangt, kann man in ein Feld diktieren und mehrere Seiten scannen
(`ui/FormScan.kt`, `ScanPdf.kt`). Jede Seite nimmt die Kamera-App auf, das PDF schreibt Based selbst und ohne
zusätzliche Bibliothek. Über jedem Bild liegt der erkannte Text, unsichtbar und an seiner Stelle (`ScanText.kt`).
Die Ecken einer Seite setzt man von Hand
(`ScanCorners.kt`, `ui/ScanCornerSheet.kt`), das ganze Bild bleibt daneben liegen, bis der Scan fertig ist. Knöpfe mit
`waits` warten wie „Save“ auf Diktat und Dateien.

Den Text liest Tesseract auf dem Telefon, als WebAssembly in einem Worker der mitgelieferten Seite
(`assets/web/ocr/worker.js`, gestartet von `bridge.js`). Jede Seite bekommt dafür eine Adresse, die genau eine Anfrage lang gilt
(`ScanReader.kt`). Der Worker endet nach dem letzten Blatt. Engine und Sprachdaten (Deutsch, Englisch) liegen nicht im
Repo: `fetchReader` in `app/build.gradle.kts` holt sie beim Bauen aus den Repos der Hersteller, an festen Commits und mit
geprüfter SHA-256. Die App lädt zur Laufzeit nichts nach. Der erste Build braucht dafür eine Verbindung, Web, Desktop und iPhone
bekommen nichts davon. Lizenzen: `app/ocr-licenses.txt`, in der App am Ende der Liste unter „About“
([Herkunft und Grenzen](../../docs/features/android-schnellnotiz-abnahme.md#texterkennung)).

Ein einzelnes Foto liegt bis zum Anhängen in `cacheDir/shots` (`Shots.kt`), daneben nur Workspace-Kennung, Art des
Formulars, Feld und Uhrzeit. Kam es nicht an, bietet die nächste Schnellnotiz desselben Workspaces es an. Nach 24 Stunden
oder beim Wechsel des Workspaces wird es gelöscht.

Die Systemoption zum Reduzieren von Bewegung lässt auf beiden Plattformen den automatischen Seitenwechsel
ohne Animation ablaufen. Die Wischgeste selbst folgt dem Finger.

## Bauen und prüfen

Java 17, Gradle 8.14.3 und das Android-SDK 36. Einen Gradle-Wrapper gibt es nicht, damit keine Binärdatei im Repo liegt.

```sh
BASED_AI_DEFAULT=on pnpm --filter @based/web build
cd apps/android
node --test app/src/test/bridge.test.mjs app/src/test/ocr-worker.test.mjs  # Brücke und Texterkennung mit nachgebildeter Umgebung
gradle :app:testDebugUnitTest :app:assembleRelease
./ui-test.sh                              # nur auf einem separaten Testemulator
BASED_TESTS="chat mail" BASED_LOOKS=dark ./ui-test.sh
```

Für `ui-test.sh` einen neuen Emulator ohne persönliche Daten starten und mit `ANDROID_SERIAL` auswählen.
Das Skript leert vor jedem Fall die Debug-App und das Geräteprotokoll. Die Tests verändern auch Einstellungen des Geräts.
Die JVM-Tests prüfen die Wiederherstellung lokaler Entwürfe und ausstehender Zeilen. Ob nach einem Prozessende
die Änderung auch auf einem zweiten Gerät ankommt, ist separat im gekoppelten Test-Workspace zu prüfen.

Der Workflow `android` baut bei Pull Requests, die `apps/android` ändern, und bedient die App im Emulator hell und dunkel.
Auf einem Branch ohne Pull Request startet man ihn von Hand („Run workflow“).
Der Emulator hat dort Android 15. Ältere Stufen startet man von Hand, zum Beispiel Android 14:
`gh workflow run android.yml --ref <branch> -f api=34-ext12 -f tests=webView`. Die Bilder liegen dann unter `api-34-ext12-light` und
`api-34-ext12-dark`. Die WebView aktualisiert sich im Emulator nicht: `34` bringt 113 mit, `31` bringt 91 mit, und
auch `34-ext12` liegt noch unter den nötigen 114. Auf allen dreien läuft nur der Test `webView`, der den Hinweis auf die
zu alte WebView prüft. Den Arbeitsbereich selbst belegt der Emulator erst ab Android 15. Die App liest die
Chromium-Version aus dem User-Agent, nicht aus der Paketversion: Huawei zählt seine WebView eigenständig.

Die Testversion heißt `com.friedrichulrich.based.next.test`. Ohne eigenen Schlüssel (`BASED_ANDROID_KEYSTORE`,
`BASED_ANDROID_PASSWORD`, `BASED_ANDROID_ALIAS`) signiert der Debug-Schlüssel des jeweiligen Rechners. Eine neue Version
lässt sich dann erst nach dem Entfernen der alten installieren, und dabei gehen lokale Inhalte verloren, die nicht
synchronisiert sind.
