<!-- SPDX-License-Identifier: AGPL-3.0-or-later
     SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# Feinschliff am Desktop · 26. Dezember 2026

Im 900er Fenster passen die vier Spalten der Beispieldatenbank und die fünf der Aufgabenliste ohne seitliches Rollen. Bei 1280 sind alle fünf belegten Laufspalten sichtbar. Im kleinen Fenster steht bei einer Freigabe jetzt auch, **was passieren würde**. Die Suche sitzt in fünf Ansichten an derselben Kante. Mail hebt nur den geöffneten Ordner mit einer Fläche hervor.

## Stand der Ansichten

„Teilweise“ bedeutet, dass es eine Änderung mit Rückfalltest gibt. „Offen“ bezeichnet Ansichten ohne eigene Korrektur. Für „Fertig“ fehlt überall mindestens ein Teil der vollständigen Abnahme. Die letzte Spalte nennt eigene PRs und ausdrücklich gekennzeichnete parallele Arbeiten.

| Ansicht | Stand | Änderung oder Restarbeit | PR |
| --- | --- | --- | --- |
| Home, Agenda | Offen | Eingabe verdeckt „Projects“, Quellen verdrängen Titel | belegt durch #461, #467 |
| Inbox | Offen | Orte und Gewichtung der Meldungen | belegt durch #461, #467 |
| Seite, Editorleiste | Offen | Kopf, Fokus und lange Seiten | belegt durch #440, #461 |
| Datenbank, Tabelle, Board | Teilweise | Standardbreiten passen sich an. Sehr viele oder manuell verbreiterte Spalten können weiter rollen. | #463, #470 |
| Tasks | Teilweise | Längere Namen, ausgerichtete Ziele. Sehr lange Titel kürzen weiter. | #463, #468, #470 |
| Projekte, Projektdetail | Offen | Dichte und zweite Spalte | parallel #461, #467 |
| Agents, Squads, Plans, Memory, Skills | Offen | Weitere Zustände mit laufenden Aufträgen und Freigaben fehlen | nach #460, parallel #467, #471 |
| Runs, Board und Liste | Teilweise | Konsistente Zeichen, alle belegten Spalten, Zusammenfassung unter dem Titel | #463, #470, #477 |
| Analytics, Routines | Teilweise | Zahlen und Vorlagen ohne Kacheln, Nullwerte und Fehleranteile eindeutig | #474 |
| Calendar | Teilweise | Bei Überfälligkeit sind Kreis und Datum rot. Die Jetzt-Linie ist rot, die Titel bleiben neutral. | #463 |
| Meetings, Voice notes | Teilweise | Gemeinsame Suche | #464 |
| Mail | Teilweise | Konto und Ordner unterscheidbar. Lesekopf, Suche und Verwaltungszeilen bleiben offen. | #468, parallel #455 |
| Chat | Offen | Modelllos geprüft. Antworten im laufenden Gespräch fehlen. | belegt durch #455, #458, #461, #467 |
| Library, People, Drive | Teilweise | Einheitliche Werkzeugleiste, Speicheranbieter als Zeilen | #464 |
| Graph, Papierkorb | Offen | Sichtprüfung, keine vollständige Abnahme der Interaktionen | parallel #467 |
| ⌘K, Leiste, erster Start | Offen | Wechsel von „More“ bei 900 und Fokus beim Schließen | belegt durch #455, #458, #461, #467 |
| Connections, Einrichtung, Begrüßung | Offen | Dialogumbau und Verbindungen separat | parallel #465, #467 |
| Einstellungen, Design-Kit | Offen | Übersicht, Sync, Agents, Benachrichtigungen, Workspace, Import, Erscheinungsbild, Editor, Meetings, Sprache, Konto, AI Apps, Updates, Diagnose und Info gesichtet | parallel #455, #458, #469 |

## Entscheidungen und offene Frage

- Bei wenig Platz weicht die Suche unter die Filter aus. In der Laufansicht steht die Zusammenfassung im schmalen Fenster unter dem Titel, der Agent bleibt rechts.
- Die ausgeblendeten Gruppen stehen unter dem Laufboard. Gespeicherte Spaltenbreiten behalten Vorrang.
- Das gewählte Mailkonto bleibt fett. Sollen Einstellungen und Signaturen künftig ins Kontomenü? Die bestehenden Tests verlangen beide direkt sichtbar.
- Im Kalender gilt die Vorgabe vom 24. Dezember für Überfälliges. Die allgemeine Farbregel in `elements.md` ist noch widersprüchlich und durch parallele PRs belegt. [Bilder](../design/screens/ui-finish/) und [Prüfprotokoll](ui-finish-ledger.md) liegen bei.

## Prüfung und Grenzen

Chromium mit Testdaten, hell und dunkel, in 900 × 600, 1280 × 820 und 1728 × 1000. Zusätzlich gab es Stichproben ohne voreingestellten Seitenbaum, bei 200 % Browserzoom und mit reduzierter Bewegung. 28 Messungen vom Klick bis zum ersten Animationsframe mit geändertem Seiteninhalt lagen unter 39 ms. Geprüft wurden Favoriten, Mailordner, Zeitraum, Duplizieren und der Einstieg in eine Routine.

Die Zustände wurden nur in Auswahl verglichen. Darunter waren ein frischer Workspace, eine und 1.001 Tabellenzeilen, lange Titel, kompakte Darstellung, Offlinebetrieb nach dem Öffnen, kein Modell sowie Laden und Fehler bei Mail. Es fehlen insbesondere alle Kombinationen je Ansicht, Nur-Lesen und fehlende Rechte, lückenlose Tastatur-, Drag-, Undo- und Kontrastprüfungen, echtes Streaming und ein Zeitnachweis für jede Aktion. 64 gezielte Chromium-Fälle und 39 Smoke-Tests bestanden. Im Durchlauf aller Bereiche bestanden 40 von 41. Der Test für das Duplizieren einer Tabellenzeile scheiterte auch ohne die Änderungen. Der schnelle lokale Prüflauf bleibt bei 13 bereits vorhandenen Fehlern rot. Einzelheiten und Gegenproben stehen im Prüfprotokoll.

Nach der Kalenderkorrektur bestanden 38 Kalender- und Runs-Tests. Zusammen mit `5bda7b9f1` bestanden die Designprüfung, 19 gezielte Fälle sowie die Durchläufe für Runs und Kalender.

Die letzten Änderungen wurden lokal nur in Chromium ohne Fenster geprüft. Der WebKit-Nachweis über GitHub Actions steht aus. In der echten Mac-App bleiben Fensterrahmen und Skalierung, Systemtasten, VoiceOver, Fokus nach Fensterwechsel und Ziehen zwischen Fenstern zu prüfen. Die installierte App und Nutzerdaten blieben unberührt. Coding, Runtimes, Modellwahl, Notion und mobile Oberflächen waren ausgenommen.
