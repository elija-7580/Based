<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# Scan und Diktat in der Android-Schnellnotiz · Geräteabnahme

Anleitung vom 2. Januar 2027 für [#1026](https://github.com/elija-7580/Based/issues/1026). **Noch nicht durchgeführt.** Kein Schritt auf dieser Seite ist an einem echten Telefon belegt. Ergebnisse unten eintragen, mit Gerät, Android-Version und Commit.

Mikrofon und „Scan document“ erscheinen erst, wenn das Web die Angaben `dictate` und `scan` schickt. Sie kommen mit Pull Request 1067, ebenso `waits` für Knöpfe, die auf Diktat und Dateien warten. Die Abnahme braucht deshalb einen Build mit beiden Änderungen.

## Vorbereitung

- Ein Telefon mit Android 12 oder neuer und eines mit Android 9 bis 11, je mit einem leeren Test-Workspace. Keine echten Belege, keine privaten Konten.
- Zwei Blätter drucken, Schrift etwa 20 Punkt. Blatt 1 mit „Papierwerk“, „Rechnung 7319“, „Datum 15.12.2026“. Blatt 2 mit „Lieferung 4817“.
- Für D3 einen Testserver mit einem Testmodell verbinden.

## A · Diktat in der Notiz

| Nr. | Schritt | Erwartet | Ergebnis |
| --- | --- | --- | --- |
| A1 | Mikrofon unten halten, „Type an idea“. „Für Projekt Atlas“ tippen, das Mikrofon unter dem Feld antippen, „prüfen“ sprechen. | „Für Projekt Atlas prüfen“ im Feld. Nichts wird gesichert oder gesendet. | offen |
| A2 | Mikrofon in Android ablehnen, bis es nicht mehr fragt, dann diktieren. | Ein Satz zum Mikrofon und „Open settings“. Tippen geht weiter. | offen |
| A3 | Beim Diktat die App wechseln und zurückkommen. Danach beim Diktat einen Anruf annehmen und beenden. | Das Diktat ist beendet, das Gesprochene bis dahin steht im Feld. | offen |
| A4 | Mitten im Satz die Notiz schließen und sofort eine neue öffnen. | In der neuen Notiz erscheinen keine Worte aus der alten. | offen |
| A5 | Flugmodus an, diktieren. Einmal mit und einmal ohne geladenes Sprachpaket. | Mit Sprachpaket ab Android 12 steht der Text da. Sonst ein Satz, der den Grund nennt. Die Notiz bleibt. | offen |
| A6 | Beim Diktat auf „Save“ und „Give to main agent…“ tippen. Dann stoppen und sofort wieder tippen. | Beide sind grau, bis das letzte Wort im Feld steht. Danach fehlt in der gesicherten Notiz kein Wort. | offen |
| A7 | „Save“ schnell doppelt antippen. | Genau ein Eintrag in der Inbox. | offen |

## B · Scannen und sichern

| Nr. | Schritt | Erwartet | Ergebnis |
| --- | --- | --- | --- |
| B1 | „Add a photo or file“, „Scan document“. Beim ersten Mal die Kamera ablehnen. | Ein Satz zur Kamera und „Open settings“. Die Notiz bleibt offen und unverändert. | offen |
| B2 | Kamera erlauben, Blatt 1 aufnehmen, „Add page“, Blatt 2 aufnehmen. | „Page 1 of 2“ und „Page 2 of 2“ in dieser Reihenfolge, aufrecht und bis zum Rand vollständig. 7319 und 4817 sind lesbar. | offen |
| B3 | Im Menü von Seite 1 „Scan again“. Danach eine dritte Seite aufnehmen und mit „Remove page“ entfernen. | Die neue Aufnahme steht an erster Stelle, Blatt 2 bleibt dahinter. Zwei Seiten bleiben. | offen |
| B4 | „Add PDF“, den Namen ändern. | Der Scan zeigt „Reading the text of page 1 of 2…“. Danach steht ein PDF mit zwei Seiten in der Notiz. Der Vorschlag ist der heutige Tag mit „Scan“. Das Web meldet Text auf allen Seiten. | offen |
| B5 | Flugmodus an, Scan mit Notiz sichern, App beenden und neu öffnen. | Genau ein Eintrag in der Inbox mit PDF und Notiz. Das PDF öffnet sich. | offen |
| B6 | In der Kamera abbrechen, einmal bei der ersten und einmal bei der zweiten Seite. | Zurück in der Notiz oder im Scan mit der ersten Seite, ohne Fehlermeldung. | offen |
| B7 | Zwei Seiten aufnehmen, Zurück-Geste, „Keep“. Noch einmal, „Discard“. | Erst bleiben beide Seiten, dann ist der Scan weg. Die Notiz steht unverändert da. | offen |
| B8 | „Take photo“, „Photos“ und „Files“ je einmal nutzen. | Foto, Auswahl und Datei kommen an wie bisher. | offen |
| B9 | Blatt 1 schräg aufnehmen. Im Menü „Adjust corners“, die vier Griffe auf die Papierecken ziehen, „Done“. | Die Seite steht gerade und ohne Tisch im Scan. Das Seitenverhältnis wirkt wie beim Papier. | offen |
| B10 | Noch einmal „Adjust corners“, „Reset“, „Done“. | Das ganze Bild ist wieder da, auch der Tisch am Rand. | offen |
| B11 | Eine große Datei über „Files“ wählen und sofort auf „Save“ tippen. Danach dasselbe und die Notiz schließen. | „Save“ ist grau, bis die Datei da ist. Nach dem Schließen landet sie in keiner anderen Notiz. | offen |
| B12 | Das PDF aus B4 in einer anderen App öffnen, „7319“ und „4817“ suchen, eine Zeile markieren. | 7319 wird nur auf Seite 1 gefunden, 4817 nur auf Seite 2. Die Markierung liegt auf der gedruckten Zeile. Vom Text selbst ist nichts doppelt zu sehen. | offen |
| B13 | Blatt 1 und ein leeres Blatt scannen, „Add PDF“, dann noch einmal „Add PDF“. | Erst nennt ein Satz Seite 2 als Seite ohne Text, beide Seiten bleiben. Der zweite Tipp nimmt das PDF, wie es ist. | offen |
| B14 | Fünf Seiten scannen, „Add PDF“, während des Lesens „Skip text“. Noch einmal, während des Lesens die App kurz wechseln. | Nach „Skip text“ kommt das PDF sofort und enthält nur Bilder. Nach dem Wechsel geht das Lesen weiter oder endet mit einem Satz, die Seiten bleiben. | offen |
| B15 | Flugmodus an, App neu starten, B4 wiederholen. Dauer je Seite notieren. | Dasselbe Ergebnis ohne Verbindung. | offen |

## C · Wenig Speicher und Bedienhilfen

| Nr. | Schritt | Erwartet | Ergebnis |
| --- | --- | --- | --- |
| C1 | In den Entwickleroptionen „Don’t keep activities“ einschalten, Notiz tippen, eine Seite scannen. | Die Scan-Seite ist verworfen und landet in keiner Notiz. Der getippte Text steht beim nächsten Öffnen noch da. | offen |
| C2 | Zehn Seiten hintereinander scannen und hinzufügen. | Alle zehn Seiten sind im PDF, die App bleibt bedienbar. | offen |
| C3 | Mit TalkBack und 200 % Schrift einen Scan mit zwei Seiten erstellen und dabei einmal diktieren. | Jede Seite und jeder Knopf wird genannt, Fehler werden vorgelesen, kein Text ist abgeschnitten. | offen |
| C4 | Mit „Don’t keep activities“ über „Take photo“ ein einzelnes Foto aufnehmen, danach die Schnellnotiz öffnen. | Das Foto hängt nicht von selbst an. Die Notiz zeigt es und fragt „A photo you took wasn’t added. Is it for this note?“. „Add photo“ hängt es einmal an. | offen |
| C5 | Wie C4, aber „Delete photo“. Noch einmal wie C4, dann in einen anderen Workspace wechseln, dort die Notiz öffnen und zurückwechseln. | In beiden Fällen fragt keine Notiz mehr nach dem Foto. | offen |
| C6 | Wie C4, aber die App bei offener Kamera mit `adb shell am kill com.friedrichulrich.based.next` beenden (Testbuild mit `.debug` am Ende). | Dasselbe wie bei C4. | offen |
| C7 | Mit TalkBack „Adjust corners“ öffnen und eine Ecke über die Aktionen „Move left“, „Move right“, „Move up“ und „Move down“ verschieben. | Name und Lage der Ecke werden genannt, „Done“ übernimmt sie. | offen |

## D · Nachricht an den Main Agent

| Nr. | Schritt | Erwartet | Ergebnis |
| --- | --- | --- | --- |
| D1 | Einen Scan mit „Skip text“ hinzufügen und sichern. | Keine Übergabe an den Main Agent, weil das PDF keinen Text enthält. Sichern geht. | offen |
| D2 | Mit dem Scan aus B4 „Give to main agent…“, in „Message“ diktieren. | Die Worte stehen in der Nachricht. Gesendet ist noch nichts. | offen |
| D3 | „Send“. | Genau eine Nachricht mit den diktierten Worten. | offen |

## Was schon automatisch geprüft wird

Alle Tests verwenden künstliche Seiten und Worte. Der Stand der Läufe steht am Pull Request, nicht hier.

- [PDF, Reihenfolge, Ersetzen, Abbruch und verspätete Ergebnisse](../../apps/android/app/src/test/java/com/friedrichulrich/based/ScanTest.kt), [Ecken und Seitenverhältnis](../../apps/android/app/src/test/java/com/friedrichulrich/based/ScanCornersTest.kt).
- [Erneutes Öffnen derselben Notiz und Wechsel der Sitzung](../../apps/android/app/src/test/java/com/friedrichulrich/based/OpeningTest.kt), [Felder, `waits`, laufende Dateien und Doppeltipp](../../apps/android/app/src/test/java/com/friedrichulrich/based/FormTest.kt). Der Doppeltipp ist nur als Regel geprüft, nicht bis in die Inbox.
- [Liegen gebliebene Fotos](../../apps/android/app/src/test/java/com/friedrichulrich/based/ShotsTest.kt): Zuordnung zu Workspace, Formular und Feld, Ablauf, Löschen. Das Prozessende ist dort durch neues Einlesen des Ordners ersetzt.
- Texterkennung: [Zeilen, Drehung, Umlaute und €, fehlerhafte Antworten und der Text im PDF](../../apps/android/app/src/test/java/com/friedrichulrich/based/ScanTextTest.kt), [jede Seite einmal, Lücken, Überspringen, Verwerfen und eine hängende Erkennung](../../apps/android/app/src/test/java/com/friedrichulrich/based/ScanTextsTest.kt), [Worker](../../apps/android/app/src/test/ocr-worker.test.mjs) und [Brücke](../../apps/android/app/src/test/bridge.test.mjs).
- [scan-text.test.mjs](../../apps/android/app/src/test/scan-text.test.mjs) liest die PDFs mit PDF.js zurück, Seite für Seite wie das Web: einmal eines aus erfundenen Zeilen, einmal das aus `scanText`, das die App im Emulator aus schiefen künstlichen Belegen selbst erkannt hat. 7319 darf nur auf Seite 1 stehen, 4817 nur auf Seite 2, die leere Seite bleibt leer.
- Im Emulator `noteScan`, `notePhoto`, `scanPdf`, `scanText`, `scanGap` und `scanCut` in [BasedUITest.kt](../../apps/android/app/src/androidTest/java/com/friedrichulrich/based/BasedUITest.kt). Start über den Workflow `android` mit `tests="noteScan notePhoto scanPdf scanText scanGap scanCut"`. Kamera, Mikrofon und das Formular des Webs sind dort ersetzt. Ob ein Scan wirklich in der Inbox ankommt, prüft dieser Test nicht.

## Was das Telefon verlässt

- **Scan:** nichts, auch nicht für die Texterkennung. Sie läuft in der App, lädt nichts nach und schreibt weder Text noch Pfade ins Protokoll. Der erkannte Text liegt bis zum Hinzufügen nur im Speicher und steht danach im PDF. Seiten, ihre ganzen Bilder und das PDF liegen im Cache der App und werden nach dem Hinzufügen, beim Verwerfen und beim nächsten Start gelöscht, die Aufnahme der Kamera gleich nach dem Lesen. Beendet Android die App bei offener Kamera, kann diese eine Aufnahme im Cache liegen bleiben, bis Based später wieder eine Datei ablegt. Angaben der Kamera wie der Ort kommen weder ins PDF noch in die behaltenen Bilder. Ob die Kamera-App selbst eine Kopie behält, entscheidet sie. Erst das gesicherte PDF wird wie jeder Anhang synchronisiert.
- **Einzelnes Foto:** nichts, bis die Notiz gesichert ist. Es liegt in einem Ordner im Cache, auf den nur Based und für die Aufnahme die Kamera-App zugreifen, daneben stehen die Kennung des Workspaces, die Art des Formulars, das Feld und die Uhrzeit, kein Name und kein Text. Nach dem Anhängen und mit „Delete photo“ wird es gelöscht, sonst beim Wechsel des Workspaces oder nach 24 Stunden, sobald Based das nächste Mal startet, ein Foto aufnimmt oder eine Notiz öffnet. Anders als beim Scan behält das Foto die Angaben der Kamera, wie bisher.
- **Diktat:** ab Android 12 zuerst die Erkennung auf dem Gerät. Fehlt sie oder das Sprachpaket, übernimmt der Erkenner des Systems. Er kann den Ton an seinen Anbieter senden und braucht dann eine Verbindung. Das ist derselbe Weg wie beim Mikrofon im Chat, neu ist nur das Feld.
- **Rechte:** Kamera und Mikrofon werden erst beim Antippen angefragt. Ohne sie bleiben Tippen, „Photos“ und „Files“.

## Texterkennung

Geprüft am 2. Januar 2027. Android bietet Apps ohne Google-Dienste keine öffentliche Texterkennung.

| Möglichkeit | Befund |
| --- | --- |
| [ML Kit Document Scanner](https://developers.google.com/ml-kit/vision/doc-scanner/android) und ML Kit Text Recognition | Unter den [ML Kit Terms](https://developers.google.com/ml-kit/terms), nicht frei. Der Scanner lädt Teile über die Google Play-Dienste nach. Passt nicht zu `AGPL-3.0-or-later`. |
| [Tesseract4Android](https://github.com/adaptech-cz/Tesseract4Android) | Apache-2.0 und damit vereinbar, aber nur über JitPack. Das Repo lässt nur Google und Maven Central zu. Dort liegt nur eine fremde, ungeprüfte Abspaltung. |
| [tesseract.js-core](https://github.com/naptha/tesseract.js-core) 7.0.0 | **Genutzt.** Apache-2.0, läuft als WebAssembly in der mitgelieferten Seite unter der bestehenden Content Security Policy. |

| Bestandteil | Herkunft |
| --- | --- |
| Engine, `.js` und `.wasm` | `naptha/tesseract.js-core` am Commit `acffef2b`, byteweise gleich mit dem npm-Paket 7.0.0 |
| Sprachdaten Deutsch und Englisch | `tesseract-ocr/tessdata_fast` am Commit `2b4f5879`, Apache-2.0 |
| Eingebaute Bibliotheken | Tesseract, Leptonica, libjpeg, giflib, libpng, libtiff, libwebp, zlib, openlibm und die Laufzeit von Emscripten. Alle Lizenzen sind mit `AGPL-3.0-or-later` vereinbar und stehen in [ocr-licenses.txt](../../apps/android/app/ocr-licenses.txt) |

Der Build vergleicht jede Datei mit einer festen SHA-256 und bricht bei einer Abweichung ab. Im Repo liegt keine davon. Zusammen sind es etwa 8,6 MB vor dem Packen.

**Nicht belegt:** dass die fertige WASM-Datei genau aus den genannten Quellen gebaut ist. Dafür gibt es weder eine Signatur noch einen nachgebauten, gleichen Stand. Dafür sprechen die gleichen Bytes im Repo des Projekts und im npm-Paket, die eingebettete Versionsangabe von Tesseract und die öffentliche Bauanleitung. Wer das ausschließen will, baut die Engine selbst und trägt die neue Prüfsumme ein.

## Bekannte Grenzen

- Gelesen werden gedruckter deutscher und englischer Text. Wörter können fehlen oder falsch sein, vor allem bei kleiner Schrift, Schatten, Falten und Handschrift. Gelesen wird die verkleinerte Seite, die auch im PDF steht (höchstens 3 Megapixel).
- Buchstaben außerhalb Westeuropas stehen im Text des PDFs als Fragezeichen, das Bild zeigt sie richtig.
- Eine Seite, die nicht gelesen werden konnte, wird erst nach „Scan again“ oder „Adjust corners“ noch einmal versucht. Nach 90 Sekunden ohne Antwort geht es mit der nächsten weiter.
- Kein Namensvorschlag aus dem Inhalt. Ob ein Scan an den Main Agent gehen kann, entscheidet das Web am Text im PDF.
- Keine automatische Kantenerkennung und kein Ausgleich von Schatten. Ohne „Adjust corners“ ist die Seite so gerade wie das Foto. Das Seitenverhältnis nach dem Entzerren ist aus den längeren Kanten geschätzt, gewölbtes Papier bleibt gewölbt.
- Jede Seite öffnet die Kamera-App neu.
- Beendet Android die App, während die Kamera offen ist, sind die Seiten dieses Scans und die laufende Aufnahme weg.
- Ein einzelnes Foto wird nur in der Schnellnotiz wieder angeboten. In anderen Formularen und ohne Workspace-Kennung (etwa bei Gästen) ist es nach einem Prozessende verloren, weil sich das richtige Blatt nicht sicher bestimmen lässt. Räumt Android den Cache auf, ist es ebenfalls weg.
- Über 80 Seiten oder 12 MB prüft das Web ein PDF nicht mehr auf Text und sagt das. Sichern geht trotzdem.
