# Based auf dem iPhone · 17. Dezember 2026

**0 von 8 Wegen vollständig freigegeben.** Nach jeweils drei fehlgeschlagenen Freigabeprüfungen habe ich alle fünf Telefon-PRs ohne Merge geschlossen. Für Heute, Navigation und Kommunikation gab es keine Code-PRs.

**Heute auf dem Hauptstand** — Bei eingeschalteter KI öffnest du „More“ → „Search“ → Treffer. Für eine Idee öffnest du „+“ und wählst „Save to Inbox“ oder „Record a voice note“. Beim Zurückgehen kann die Lesestelle verloren gehen. Bei breiten Tabellen verschwindet der Name links aus dem Bild. Die Aufnahme mit einem Tipp ist nur im Entwurf vorhanden.

Die Tippzahlen vergleichen denselben Schritt auf dem Hauptstand und im Entwurf. Text, Scrollen, Systemfreigaben und Aktionen auf dem Hauptgerät zählen separat. Bei unverändertem Stand zeigen die Bilder zwei Schritte oder Ansichten. Die Vergleichsbilder der geschlossenen PRs zeigen Funktionen, die auf `main` fehlen.

| Weg | Stand und Nachweis | Tipps vorher → nachher | PR | Vorher / nachher | nur am echten Gerät prüfbar |
| --- | --- | --- | --- | --- | --- |
| P1 · Nachschlagen | **offen** · Auf dem Hauptstand sprang die Seite von 700 auf 0 px. Im Entwurf stellte `phone-lookup.spec.ts` die Position wieder her. 98 Bereichstests bestanden, drei Schnellläufe scheiterten. | „More“ → „Search“ → Treffer 3 → 3. Zurück 1 → 1, im Entwurf auch per Wischgeste. | [#234](https://github.com/elija-7580/Based/pull/234) geschlossen | [Tag 0](../design/screens/phone-P1-back-before.png) / [Tag 10 im Entwurf](../design/screens/phone-P1-back-after.png) | In einer langen Seite bis Tag 10 rollen, Zeile öffnen, vom linken Rand zurückwischen. Die Seite soll bei Tag 10 bleiben. Im Tabelleninneren seitlich wischen. |
| P2 · Datenbanken | **offen** · Beim Scrollen um 1.200 px entfernte die Tabelle die Namenszelle. Native Datumseingabe und gemeinsames Blatt für Ansicht, Filter und Sortierung fehlen. `phone-properties.spec.ts` prüfte Zeilenseite und Wertauswahl. Drei Schnellläufe scheiterten. | Zeile 1 → 1, Auswahl setzen 2 → 2, Mehrfachauswahl schließen zusätzlich 1. | [#237](https://github.com/elija-7580/Based/pull/237) geschlossen | [Schmales Blatt](../design/screens/phone-P2-detail-before.png) / [Ganze Breite im Entwurf](../design/screens/phone-P2-detail-empty-after.png) | Tabelle weit seitwärts rollen, Zeile öffnen, Datum mit Uhrzeit setzen, Relation wählen. Im Querformat dürfen Aussparung und Home-Indikator kein Ziel verdecken. |
| P3 · Ideen | **offen** · `phone-capture.spec.ts` prüfte Text, simuliertes Mikrofon, Wiedergabe und Warteschlange. Offline-Neustart und spätere Ablage mit Testserver separat belegt. Drei Schnellläufe scheiterten, der Bereichslauf blieb ohne Abschluss. | Einstieg Text oder Sprache 2 → 1. Im Entwurf Speichern, Stopp und Wiedergabe je 1. | [#244](https://github.com/elija-7580/Based/pull/244) geschlossen | [Menü](../design/screens/phone-P3-create-before.png) / [Stift und Mikrofon im Entwurf](../design/screens/phone-P3-bar-after.png) | Mikrofon erst verweigern, dann freigeben. Im Flugmodus aufnehmen und nach Neustart abspielen. Link aus Safari teilen und Watch-Notiz senden. Nach Netzrückkehr jedes Stück genau einmal suchen. |
| P4 · Heute | **offen** · In der Vorschau fehlt das Ändern des Datums. Eine Zustimmung führte die Testaktion sofort aus. Eine sichere Rücknahme der Entscheidung fehlt. | Abhaken 2 → 2, Undo 1 → 1, Freigabe und Ergebnis öffnen je 2 → 2. | Kein PR | [Anfrage](../design/screens/phone-P4-approval-before.png) / [Ergebnis](../design/screens/phone-P4-result-before.png) | Fällige Testaufgabe abhaken und zurücknehmen. Haptik und Doppelreaktion prüfen. Für Freigabe und Ablehnung je eine folgenlose Testanfrage benutzen. |
| P5 · Schreiben | **offen** · 24 Fälle in `phone-writing.spec.ts` am Build bestanden. Drei Freigabeprüfungen scheiterten. Die Leiste über der Tastatur fehlt auf dem Hauptstand. | Leere Zeile zur Aufgabe machen 1 plus „/“ → 1 ohne „/“. Haken 1 → 1. | [#252](https://github.com/elija-7580/Based/pull/252) geschlossen | [Eingabe](../design/screens/phone-P5-edit-before.png) / [Werkzeuge im Entwurf](../design/screens/phone-P5-edit-after.png) | In langer Seite unten tippen, Tastatur wechseln, drehen, Text mit den Griffen auswählen und Systemmenü öffnen. Cursor, Zoom und flüssiges Rollen prüfen. |
| P6 · Navigation | **offen** · 12 Touch-Proben. Der Baum bleibt 256 px breit, die Zeilen sind 32 px hoch. Ein gemeinsames Blatt für alle Menüs und Dialoge fehlt. Einige Ziele sind kleiner als 44 × 44 pt. | Baum → Seite 2 → 2. „More“ → Einstellungen 2 → 2. | Kein PR | [Baum hell](../design/screens/phone-P6-sidebar-before.png) / [Gegenprobe dunkel](../design/screens/phone-P6-tree-main.png) | Baum, „More“ und Einstellungen hoch und quer öffnen. Erste und letzte Zeile mit einem Daumen treffen. Mit VoiceOver Fokus und Rückkehr nach dem Schließen prüfen. |
| P7 · Mail, Kalender, Personen | **offen** · 12 Proben mit Testpostfach. Archivknopf und Undo kamen an. Sechs Wischgesten in Chromium archivierten nichts. Kein direkter Anruf oder SMS-Link auf der Kontaktseite. | Mail öffnen 3 → 3, Archiv und Undo je 1 → 1. Tagesansicht hochkant 2 → 2, quer 3 → 3. Kontakt 3 → 3. | Kein PR | [Postfach](../design/screens/phone-P7-inbox-main.png) / [Nach Undo](../design/screens/phone-P7-undo-main.png) | Testmail wischen und zurückholen, Kalender über Mitternacht prüfen. Bei einem Testkontakt Übergabe an Telefon und Nachrichten prüfen und vor Anruf oder Senden abbrechen. |
| P8 · Beitritt und Rückkehr | **offen** · `phone-joining.spec.ts` bestand 16/16. Mit WLAN und schweigendem Server erschien der lokale Titel erst nach 7,1 s in Chromium und 6,7 s in WebKit. Drei lokale Prüfungen scheiterten an Core-Zeitmessungen. | Nach QR-Übergabe „Connect“ 1 → 1, am Telefon keine Eingabe. Freigabe mit sechs Ziffern am Hauptgerät. Wiederöffnung und Abgleich je 0 → 0. | [#255](https://github.com/elija-7580/Based/pull/255) geschlossen | [Ohne Hinweis](../design/screens/phone-P8-reopen-before.png) / [Offline](../design/screens/phone-P8-reopen-after.png) | Auf frischem Testgerät QR-Code mit der Systemkamera scannen, am Hauptgerät bestätigen. Seite im Flugmodus erneut öffnen, ändern, Netz einschalten und Eintrag auf dem zweiten Gerät prüfen. |

## Systemursachen

1. **Verlauf.** Der Verlauf speichert die Position innerhalb einer Seite oder Tabelle unvollständig. Das betrifft Rücktaste, Randgeste und Systemverlauf.
2. **Tastatur.** Bei verschobenem sichtbarem Fenster konkurrieren Suche, Schreibzeile, Menü und Status um dieselbe Höhe.
3. **Geometrie.** Baum und Tabelle berechnen ihre sichtbaren Zeilen aus Desktopmaßen. Dazu kommen Seitenfenster, Bereichslisten und Dialoge mit unterschiedlichen Regeln.
4. **Direkte Aktionen.** Aufnahme, Fälligkeit, Freigabe, Archiv und Kontaktaktionen fehlen an der Stelle, an der man sie braucht. Bei einer sofort ausgeführten Freigabe kann die Oberfläche allein kein Undo garantieren.
5. **Speicher und Netz.** Der Gerätestatus, der erfolgreiche Abgleich und die inhaltliche Ablage einer Idee sind drei verschiedene Zusagen. Die Abfrage des Serverprotokolls kann sogar den lokalen Start verzögern.

## Entscheidungen, die du umkehren kannst

Diese Entscheidungen betreffen die fünf Entwürfe. Das fett gedruckte Wort benennt jeweils die Wahl.

- **Rand** — Im Suchentwurf beginnt „Zurück“ am linken Rand. Eine seitlich gescrollte Tabelle und offene Dialoge haben Vorrang.
- **Blatt** — Zeilen füllen den Bildschirm, Auswahl und Relation öffnen unten. Im Querformat stehen Eingabe und Treffer bei wenig Platz nebeneinander.
- **Direkt** — Stift und Mikrofon neben den täglichen Zielen. Eine Sprachnotiz bleibt bis zur bestätigten Zielseite in der Warteschlange.
- **Schreiben** — Bei wenig Höhe nutzt die Vorschlagsliste den Platz der Werkzeuge. Nach manuellem Rollen folgt die App der nächsten Eingabe.
- **Offline** — Ein kurzer Text oberhalb der Navigation bleibt auch beim Tippen sichtbar. Er beschreibt die Netzmeldung des Geräts. Den Serverzustand findest du unter „Sync & server“.

## Braucht dich

- Nach dem nächsten TestFlight-Build die rechte Spalte mit Testdaten durchgehen, soweit die jeweilige Funktion enthalten ist.
- Vor dem Wechsel von einer älteren Hülle rein lokale Inhalte separat sichern und den Stand auf einem zweiten Gerät vergleichen. [Hinweise zum Speicherwechsel](../mobile.md)

## Nicht geschafft

Bei keinem der fünf App-Entwürfe waren die lokale Schnellprüfung, der vollständige Bereichslauf und der CI-Merge-Check zusammen grün. Bei P1 scheiterten zuerst Serverfälle der Testumgebung und dann zweimal die ID-Spalte im Core. Bei P2 scheiterte dreimal das Löschen von 20.000 Zeilen. Bei P3 scheiterten zweimal die Löschung und einmal das Anlegen der ID. Bei P5 scheiterten eine Core-Messung, ein inzwischen behobener Fehler mit ResizeObserver in jsdom und die Löschmessung im Bereichslauf. Bei P8 scheiterten die ID-Spalte mit 2.533 ms und zweimal die Löschung mit 838 und 881 ms. Die Grenzen blieben unverändert.

Im getrennten Browserlauf zu P8 bestanden 92 Tests. Vier optionale Fotoexporte entfielen laut Voreinstellung. Für P4, P6 und P7 gab es Erprobung und Übergabe, keinen vollständigen Einbau.

Die Browserproben liefen mit Touch in Chromium und WebKit. In einem Zusatzversuch in beiden Browsern wurde das QR-Bild aus der Desktopansicht im Arbeitsspeicher gelesen und der Beitritt über das Hauptgerät bestätigt. Danach standen die Seite auf dem Telefon und der Gerätename am Hauptgerät. Die Kameraübergabe, die Bildschirmtastatur, das Mikrofon und die nativen Eingänge waren simuliert. Beim Offline-Neustart kamen die App-Dateien aus dem lokalen Build. Ein Kaltstart im normalen Browser ohne geladenes Paket bleibt unbelegt.

Es gab keinen Mac, kein echtes iPhone und keinen Zugriff auf deine Konten. Ich habe Swift unverändert gelassen und keinen TestFlight-Upload gestartet. Bei 320 px und 200 % Schrift kürzt der Seitenkopf „Actions“. AccessLint beanstandet aria-description am Öffner des Seitenbaums.

[Rundgang H01–H09](2026-12-17-phone-journeys.md) · [Prüfverlauf](2026-12-17-astra-phone-ledger.md) · [Übergabe mit Dateipfaden](2026-12-17-astra-phone-handover.md)
