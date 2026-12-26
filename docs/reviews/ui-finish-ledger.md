<!-- SPDX-License-Identifier: AGPL-3.0-or-later
     SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# Feinschliff am Desktop

Ausgangspunkt ist `2c57fcfc6`. Der Chromium-Durchlauf bestand alle 41 Bereiche. Die Bilder zeigen trotzdem die folgenden Probleme. Die Messwerte stammen aus demselben Testbestand mit erfundenen Aufgaben, Seiten und Läufen. Die ausgelieferte Leiste wurde zusätzlich ohne `BASED_PAGE_TREE_DEFAULT` geprüft.

| Ursache | Betroffene Ansichten | Gemeinsame Stelle | Beleg | Stand |
| --- | --- | --- | --- | --- |
| Der Stand wird aus der Farbe der Option abgeleitet. | Runs, Tabelle, Board, Statusfelder | `circleOfOption`, `circleOf` | „Needs you“ hat einen Halbbogen, „Working“ einen leeren Ring. | Behoben, Browser- und Kontrasttests |
| Der Rand offener Aufgaben verschwindet auf der Auswahl. | Tasks, Inbox, Agenten, Kalender | `ring`, `tick`, `StatusCircle` | Ring auf dem Hintergrund nur 1,73∶1 hell und 2,65∶1 dunkel. | Behoben, Browser- und Kontrasttests |
| Die allgemeine Farbregel verdrängte die Kalendervorgabe vom 24. Dezember. | Tag, Woche, Monat, Liste | `planner.css`, `BasedCheck` | Auf `e0184a9c0` erschienen überfällige Kreise, Daten und die Jetzt-Linie neutral. | In #463 korrigiert. Kreis und Datum sind bei Überfälligkeit rot, Titel bleiben neutral. Linie und Uhrzeit sind wieder rot. Beide Farbschemata sind durch Tests abgedeckt. |
| Die Filter bestimmen jeweils selbst, wie viel Platz die Suche bekommt. | Library, People, Drive, Meetings, Mail | `BasedToolbar`, `BasedField` | Bei 1280 beginnt die Suche in Library und People links in einer eigenen Zeile, bei Meetings rechts. | Library, People, Drive und Meetings angeglichen. Mail belegt durch #455 |
| Die Orte wechseln zwischen Text und Symbol mit Text. Konto und Ordner sind gleichzeitig hervorgehoben. | Tasks, Inbox, Agents, Calendar, Mail, Library | `AreaSidebar`, `BasedNavRow` | „All inboxes“ und „Inbox“ sind beide gefüllt. | Mail hebt nur den Ordner mit einer Fläche hervor. Tasks zeigt Symbole. Inbox, Agents und Projects hängen an #455 und #461. |
| Standardbreiten reservieren Platz für kurze Werte und leere Spalten. | Tabellen, Tasks, Runs | `layout.ts`, `TableLayout`, `BoardLayout` | Bei 900 braucht die Tabelle 932 statt 580, Tasks 672 statt 612. Bei 1280 fehlt rechts eine Boardspalte. | Beispieltabellen und Board passen. Gespeicherte Breiten bleiben bestehen. Kartenrahmen, schmale Lauftexte und weitere Stile belegt durch #461. |
| Quelle und Titel teilen sich die schmale Agenda. Die Eingabe überdeckt den nächsten Abschnitt. | Home | `HomeList`, `overview.css` | „Projects“ liegt bei 1280 im Verlauf der Eingabe. Bei gleichen Titeln werden Titel und Quelle gekürzt. | Belegt durch #461, Gruppierung separat |
| Dekorative Flächen trennen zusammengehörige Dinge. | Analytics, Routines, Drive | `team.css`, `DriveSources` | Sechs graue Kennzahlen, Rahmen um Vorlagen und Speicheranbieter. | Drive als zwei Zeilen unter der Suche. Team-Stile nach Merge von #460 wieder frei |
| Kontoverwaltung steht neben täglicher Navigation. | Mail | `MailScreen` | Je Konto zwei dauerhafte Verwaltungszeilen und acht Symbole im Lesekopf. | Lesekopf belegt durch #455. Die vorhandenen Mail-Tests verlangen direkt sichtbare Verwaltungszeilen in fester Reihenfolge. |
| Bei 900 ersetzt das aktuelle Ziel den letzten Ort „More“. | Leiste, Library, People, Meetings, Drive | Sidebar | Wechsel zwischen den vier Suchfeldern, zweiter Bildvergleich | Belegt durch #455 und #461 |
| Gleichzeitig laufende Änderungen | Seite und Editor, Chat, Einstellungen, ⌘K, Inbox, erster Start | Seitenrahmen, Liste, Nachrichten, Einstieg | Dateien der offenen PRs #440, #455, #458, #459, #460 und #461 | Nur prüfen, belegte Dateien auslassen |

## Prüfhindernisse auf dem Ausgangsstand

- Dieselben zwölf lokalen Fehler in den Tests für Sicherung, Wiederherstellung und Update sowie zwei beanstandete Selektoren in `chat.css` (Zeilen 177 und 178, #458 und #461) treten auch mit den unveränderten Dateien von `2c57fcfc6` auf.
- Der Design-Wächter meldet in beiden Ständen `breadcrumbs.css` Zeile 46 (220 px, #459). Keine Ausnahme ergänzt. Seit #459 (`5bda7b9f1`) besteht die Designprüfung im gemeinsamen Stand.
- Der Test des ausgelieferten Website-Ordners erwartet einen anderen Dateinamen für das JavaScript-Bündel. Am unveränderten Ausgangsstand separat reproduziert. Die Website bleibt unverändert.
- WebKit hat mit derselben lokalen Adresse in getrennten Profilen doppelte Testeinträge angezeigt. Die erste Nachprüfung verwendete pro Fall einen eigenen Port. Für die Kalenderkorrektur läuft WebKit ausschließlich über GitHub Actions.
- Die vier Farbprüfungen in Hell und Dunkel scheiterten auf `e0184a9c0` und bestehen nach der Korrektur. In Chromium ohne Fenster bestanden 38 Kalender- und Runs-Tests sowie der Kalenderdurchlauf. Geprüft sind auch die neutrale Titelfarbe, eine regulär fällige Aufgabe sowie die sichtbare Uhrzeit und Linie bei normalem Zoom.

- Der Mail-Durchlauf auf dem Ausgangsstand reproduzierte fünf Fehler in Chromium und neun in WebKit. Betroffen waren Verknüpfungen, Tastaturfokus und Formatierung. Zwei weitere WebKit-Fälle mit einer Meldung des ResizeObserver bestanden im Einzellauf. Die zehn gezielten Prüfungen für Mail- und Tasks-Navigation bestanden in beiden Browsern zusammen.
- #467 erschien nach Beginn der Änderungen an der Suche und der Navigation. Auch dort ändern sich `elements.css` und `areaPlaces.tsx`, jeweils an anderen Stellen. Die betreffenden Dateien bleiben ab jetzt unberührt.
