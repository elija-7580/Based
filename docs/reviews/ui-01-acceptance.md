<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# Based Next · Oberfläche und Abnahme

**Stand der Abnahme** · Teilweise geprüft. Ausgangspunkt ist [eeed9b73](https://github.com/elija-7580/Based/commit/eeed9b73f29ad1d89ba8f1fd79ce444542552e08).
Der [volle Lauf auf main](https://github.com/elija-7580/Based/actions/runs/52959689592/job/163988839319) ist grün.
Er belegt den Stand vor diesen Änderungen. Die Abnahme dieses Diffs mit beiden Browsern und auf Geräten steht aus.

## Wege durch die App

Ausgangspunkt sind die Hash-Ziele in `apps/web/src/shell/router.ts` und `drive/route.ts`, die je nach Rechten,
KI-Schalter und Pins sichtbaren Ziele in `shell/sidebarNav.ts`, die Einstellungen in `shell/settings.ts` und die
Telefonleiste in `phone/navigation.ts`. Es gibt mehr Zustände als eigene Adressen. Ein Dialog, eine offene Zeile und
ein Wechsel im geteilten Fenster können dieselbe Adresse haben.

| Bereich | Was der Einzelbericht enthält |
|---|---|
| [Einstieg und Orientierung](ui-01-orientation.md) | Start, Home, Sidebar, Seitenbaum, Tab, Split, Suche, Konten, Einrichtung, Verbindungen, Einstellungen, Hilfe und Systemzustände. [Drei Varianten der Sidebar](ui-01-sidebar.html) mit demselben Beispieldatensatz. Die Anordnung bleibt offen. |
| [Inhalte und Daten](ui-01-content.md) | Bibliothek, Seite, Editor, Kommentare, Vorlagen, Tabellen und weitere Datenbankansichten, Datensätze, Felder, Dateien, Graph, People und CRM, Apps, Papierkorb. |
| [Tägliche Arbeit](ui-01-daily.md) | Inbox und For you, Mail, Aufgaben und Projektfilter, Agenda, Kalender, Meetings, Chat, Projekte, Agents, Coding und Laufdetails. |
| Eingabe und Geräte | Gemeinsames Feld, Modellanzeige, Anhänge, native Oberflächen und Nachtests in diesem Bericht. |

## Lokal aufgerufene Ansichten

Ein isolierter Durchgang mit React, der regulären History, StoreClient, StoreHost und SQLite im Speicher hat die
App in jsdom geöffnet. Externe Verbindungen blieben gesperrt. Navigiert wurde über die geparsten Hash-Ziele.
Erfasst wurden Ziel, tatsächlich aktive Route, Bereitschaft, Text, Beschriftungen, Testkennungen und Fehlerereignisse.
Die Einträge umfassen auch Text aus eingeklappten Menüs. Mehrere Adressen führen zur selben Ansicht.
Eine Zielprüfung im DOM belegt weder Sichtbarkeit im Fenster noch eine manuelle Bedienung aller Untermenüs.

| Profil | Ergebnis und Grenze |
|---|---|
| Frisch, Desktop | 61 aufgerufene Adressen mit Inhalt. Ohne eigene Daten bleiben die mitgelieferten Startseiten und automatisch angelegte Ansichten erhalten. |
| Frisch, Telefon | 71 Adressen im Telefonzweig, dunkles kompaktes Erscheinungsbild. Simulierte Medienabfrage und 375 CSS-Pixel Fensterbreite, keine Layoutberechnung. |
| Gefüllt, Desktop | 97 Adressen mit Inhalt in Hell, darunter alle 26 Routentypen, Privatseite, Datenbank, Person, Firma, Projekt, Ordner, eigene App, Aufnahme und Lauf. 92 Aufrufe im vorherigen dunklen Durchgang, bei Home war der erste Messpunkt zu früh. |
| Testdaten | Die Gartenplanung aus `e2e/full-workspace.ts` mit 60 Aufgaben, 80 Datenbankzeilen, 12 Seiten und 16 Läufen. Dazu erfundene Person und Firma, ein Projekt, ein Ordner und eine Aufnahme. Keine verbundenen Konten. |

Der Aufruf einer Laufkennung führte zur zugehörigen Seite. Die Protokolladresse öffnete das Protokoll.
Im allgemeinen Chat war bei vorhandenem Projekt die Kontextauswahl verfügbar. Der Projektchat meldete den fehlenden
verifizierten Arbeitsbereich. Der Versand über einen echten Dienst ist kein Bestandteil dieser Prüfung.

In den instrumentierten Läufen öffnete Import die Seite General, Memories die Seite Skills, Language die Seite Editor
und Updates sowie Billing die Seite About. Activity, People, Teamspaces, Security und Mac permissions führten im
Testprofil zur Übersicht. Die jeweils geschützten Inhalte und die genaue Scrollposition bleiben offen.
Für die Verbindungsassistenten belegt das Protokoll die Connections-Ansicht. Zur Abnahme muss auch der jeweils
aktive Dialog sichtbar sein. Die nur bei echtem Zugang verfügbaren Ansichten brauchen ein autorisiertes Testkonto.

## Gemeinsames Eingabefeld und PR 889

Der Vergleich von [PR 889](https://github.com/elija-7580/Based/pull/889) mit dem Ausgangsstand ergibt einen
zusätzlichen Commit (`6c2996ff`) bei vier fehlenden Commits. Die zusätzliche volle Zeile für den Kontext und die
geänderte Kurzform der Modellwahl berühren drei bestehende Zusagen. Diese bleiben in den Tests unverändert.

| Fall | Befund im PR | Lösung und Nachtest |
|---|---|---|
| Langer Entwurf auf Home | [Feld zu hoch](https://github.com/elija-7580/Based/actions/runs/52959201022/job/163969485265) bei 900 × 600 in beiden Farben. Ein zu hohes Feld verdeckt Aufgaben. | Das Formular reserviert die gemessene Höhe außerhalb des Texts auch nach einem Umbruch der Werkzeuge. Der Text wächst um ganze Zeilen, bis zu acht. `ComposerLayout` prüft den Höhenwechsel ohne Breitenänderung und das Aufräumen. `based-field.spec.ts:62` prüft weiter maximal 45 Prozent Fensterhöhe, also 270 px bei 600 px. |
| Position von Senden | [41 px Höhenversatz](https://github.com/elija-7580/Based/actions/runs/52959201022/job/163969485255) zwischen Modell und Senden. | Ohne Modell bleibt der Auslöser in der Werkzeugzeile. Die Projektauswahl steht im Kontext über dem Feld. `polish.spec.ts:1254` fordert bei 900 und 880 px weiter weniger als 6 px Differenz zwischen den Mittelpunkten. |
| Modell ohne Details | [ChatGPT · Standard](https://github.com/elija-7580/Based/actions/runs/52959201022/job/163969485452) nahm Platz für die Denkstufe ein. | Die bestehende Kurzform zeigt nur den Namen. `preview-match.spec.ts:55` prüft die Anzeige vor und nach Show agent details. |
| Bilder und Dokumente | Zwei Einstiege am Hauptagenten. Vor dem Auswählen war der Dateityp am Symbol zu unterscheiden. | Ein Attach-Menü führt zu Bildern oder Dokumenten und nennt Formate und Grenzen. Bei nur einer Bildaktion bleibt der direkte Weg erhalten. `AttachmentRecipients` prüft unter anderem die späte Dateiwahl nach dem Zielwechsel. Die bisherigen Dateiauswahltests öffnen zuerst das Menü. |
| Kontext ohne Projekt | Das Feld nannte das allgemeine Gespräch bei fehlenden Projekten nicht. | Auf dem Desktop ist General chat eine Beschriftung. Am Telefon entfällt sie ohne Auswahl. Beim Laden wird keine falsche Zuordnung angezeigt. Die echte Auswahl und ein fehlendes Projekt werden im DOM geprüft. |

Die drei unveränderten Geometrie- und Namenstests liefen auf dem Ausgangsstand in Chromium und WebKit erfolgreich.
Die historischen Bilder [Home hell](../design/screens/web-based-field-long-light-900.png) und
[Home dunkel](../design/screens/web-based-field-long-dark-900.png) zeigen identischen Inhalt bei 900 × 600.
Die zweite Werkzeugzeile lässt dort nur den oberen Teil der zweiten offenen Aufgabe frei.
Bei [Chat hell](../design/screens/web-based-field-chat-light-900.png) und
[Chat dunkel](../design/screens/web-based-field-chat-dark-900.png) bleiben die Symbole unten rechts zusammen,
während Modell und Denkstufe eine separate Zeile einnehmen. Diese Beispiele erklären, warum die Höhe des gesamten
Formulars und der konkrete Modellzustand zählen. Sie zeigen einen älteren Stand. Für den neuen Stand fehlen Bilder.

**Schnittstellen** · Team 2 behält Dateiverarbeitung, Diktat, Konten und Modellzugang. Das Menü ruft die vorhandenen
Dateifelder auf. Ein vor dem Wechsel gewähltes Ziel bleibt für die Rückgabe maßgeblich. Team 3 und 4 liefern
Gespräch, Berechtigungen und Ausführungszustand. Die UI speichert keine neuen Record-Felder. Bei der Integration
von 889 Modellwahl und Werkzeugzeile gemeinsam prüfen. PR 889 wurde weder übernommen noch geschlossen.

## Native Ansichten für Team 5

Geprüft ist die Zuordnung im Quelltext. Für jede Zeile fehlen Vorher- und Nachherbilder sowie ein Test am Gerät.
Die Webansicht ist kein Ersatz für SwiftUI, UIKit oder Compose. Gemeinsame Quelle ist `apps/web/src/mobile/nativeScreens.ts`,
die Auswahl erfolgt in `apps/mobile/ios/App/Screens/ScreenStage.swift` und
`apps/android/app/src/main/java/com/friedrichulrich/based/ui/Frame.kt`.

| Geräteansicht | Aufgabe und zu prüfendes Risiko | Abnahme mit identischem Beispiel |
|---|---|---|
| Start, Frame, Leisten, Navigation | Einstieg und aktiven Bereich erkennen. Leisten können Aktionen verdecken. | Leeren Start und Rückkehr nach Kopplung, Abbruch, großes Schriftbild, Querformat und Zweispaltenansicht prüfen. |
| Home, Inbox, Waiting, Approval, Request | Die nächste Entscheidung finden. Mehrere gleichnamige Läufe sind verwechselbar. | Zwei Check-ins in zwei Wochen, Zeitangaben und gesperrte Freigaben vorlesen lassen. Zur richtigen Zeile zurückkehren. |
| Suche, Liste, Mehrfachauswahl | Ziele mit langen Namen und wechselndem Suchstand öffnen. | Gleichnamige Ordner, Seiten und Projekte, keine Treffer, erneute Suche und Auswahl nach Rückkehr prüfen. |
| Tabelle, Spalten, Kalenderliste, Diagramm, Karte, Formular und Dashboard | Datensätze sicher erkennen und bearbeiten. | Lange Feldnamen, sichtbare Auswahl, leere Werte, große Tabellen und Scrollposition vor und nach einer Änderung vergleichen. |
| Seite, Peers, Fields, Run, Subtasks, GitHub und Connected | Seite bearbeiten, Bezug und Auswahl behalten. | Titel und Text ändern, Eingabemethode wechseln, Sprung zu verknüpften Inhalten, Offline-Rückkehr und Schreibschutz prüfen. |
| Kalender, Tage, Monat und Liste | Termine unterscheiden und öffnen. | Gleichzeitige Termine und Jahreswechsel, Vergrößerung, Suchergebnis, Auswahltag und Zurück prüfen. |
| Thread und Compose | Empfänger und Antwort prüfen. | Zwei lokale Entwürfe mit unterschiedlichen Absendern. Tastatur, Anhangswahl, Abbruch und Wiederöffnen ohne Versand prüfen. |
| Chat, Ask, Asked und Talk | Nachricht, Rückfrage und Ergebnis in Reihenfolge lesen. | Langer Entwurf, Tastatur, Kontextwechsel, ein Mikrofon und eine Sendeaktion. Diktat abbrechen und Text erhalten. |
| Form, Panel und Bestätigungen | Ohne versehentliches Speichern zurückkehren. | Abbruch per Geste, Fokus und nur lesbare Felder mit VoiceOver und TalkBack prüfen. |
| Graph und Board | Ziele finden, Karte auswählen und zur Quelle wechseln. | Leere und große Ansicht, Zoom, Drag, Auswahl ohne Ziehen und Rückkehr zum Ausgangspunkt prüfen. |
| Tauri-Menüs, Schnellnotiz, systemweiter Aufruf und Druck | Fokus zwischen System und App wiederherstellen. | `apps/desktop/src-tauri/src/menu.rs` und `capture.rs`. Auf macOS Tastenkürzel, Fensterwechsel, Druckabbruch und reduzierte Bewegung prüfen. |
| Watch-Aufnahme, Textnotiz, Ausgang, Inbox und Review | Kleine Anzeige, ausstehende Übertragung und Bestätigung unterscheiden. | `apps/watch/App/BasedWatchApp.swift` und `WatchInboxView.swift`. Kleine Uhr, offline wartende Aufnahme, Abbruch einer Freigabe und Zurück mit Vorlesehilfe prüfen. |

## Reproduzierbare Bildabnahme

Mit isoliertem Profil, demselben Datensatz und gleicher Schrift bei 100 Prozent Zoom jeweils auf Basis und Änderung
prüfen. Die getrennten Ausgabeverzeichnisse verhindern, dass die zweite Serie die erste überschreibt.
`BASED_SWEEP_DIR` aktiviert zusätzlich 375 × 812 sowie beide Farbschemata pro Größe. Der Durchlauf verwendet
reduzierte Bewegung. Auf dem Telefon zusätzlich echte Tastatur und Touch prüfen. Das normale schnelle CI-Profil
behält seine vier bisherigen Größen. `composer-controls` ergänzt die Tastatur- und Touchfälle.

```sh
export BASED_E2E_PORT=48801
BASED_SWEEP_DIR="$PWD/build/review/after" pnpm --filter @based/web exec playwright test --trace off --project=chromium --workers=1 sweep.spec
BASED_SCREENSHOTS=1 pnpm --filter @based/web exec playwright test --trace off --workers=1 'composer-controls|based-field|chat-continuity|main-conversation|preview-match|polish.spec'
```

**Checkliste: geprüft** sind die Wege im Code, die protokollierten DOM-Aufrufe, Fokus- und Zustandswechsel in den
Komponententests sowie die historischen Vergleichsbilder. **Behoben** sind die in den Einzelberichten mit Tests
belegten Fehler und der doppelte Einstieg für Anhänge. **Offen** bleiben Live-Bilder in beiden Farben bei
900 × 600, 1280 × 820, 1728 × 1000 und ab 375 px, Browsergeometrie, Touch, Vorlesen, echte Offline-Wechsel,
Geräteprüfung und die CI am veröffentlichten Commit.
