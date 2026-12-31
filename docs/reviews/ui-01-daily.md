<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# UI 01 · Tägliche Arbeit und Gespräche

Ziel ist, von einer Meldung zur richtigen Aufgabe oder Antwort zu gelangen, beim Wechsel den Adressaten zu erkennen
und Geschriebenes wiederzufinden. Basis ist `eeed9b73`. Das Inventar folgt den Routen in `shell/router.ts` und
`App.tsx` sowie den von den Ansichten selbst eingeblendeten Menüs. Die Liste beschreibt Erreichbarkeit im Web.
Ein Menüeintrag kann vom Kanal, der Verbindung, der Rolle oder eingeschalteter KI abhängen.

## Erreichbare Ansichten vor den Änderungen

| Einstieg und Aufgabe | Weitere Ansichten, Menüs und Dialoge |
|---|---|
| Inbox · `#notifications` und `#foryou` · Dringendes sichten | For you, All mit Kategorie oder Unread only, Needs you mit Projekt und Einzelprüfung, Ideas, Suggestions. Stapel früherer Meldungen, Vorschau oder Einzelansicht, Auswahl, Erledigen und Undo, Kontextmenü, New idea, Aufnahme, Ablage und Transkript. More mit Leeren, AI requests und Notification settings. Einzelne Anfrage über `#notifications/<id>`. |
| Suggestion lists · `#foryou~today` · nächste Handlung wählen | Today, To do, Suggestions, Done und dynamische Themen. Vorschlagsdialog mit Ziel, Ergebnis oder Zeitplan, Anweisung und Rechten. Dismiss, Undo, Mark done, Start, Stop, Open run und Turn on je nach Zustand. Refresh und Wege zu Routinen und Inbox. |
| Mail · `#mail` · Nachrichten prüfen und beantworten | Konto und Postfach, Inbox, Flagged, Drafts, Sent, Archive, Trash, VIP, Reminders, eigene Ordner und gespeicherte Suchen. Auswahl, Verschieben, Markierungen, Liste mit oder ohne Lesebereich, Thread, Anhänge, Einladung, Antwort, Weiterleitung und Zuweisung. Compose mit From, To, Cc/Bcc, Signatur, Format, Dateien, Sendezeit und Entwurf. More mit geplanter Post, Antwortprüfung, Konten, Ordnern, Bildern, Benachrichtigung und Import. |
| Tasks · `#tasks` · eigene Arbeit und Projektbestand trennen | Task list mit Projekt oder Timeline über `~project/…` bzw. `~timeline/…`. Tabelle, Liste, Board, Kalender und Timeline mit Ansichtseinstellungen, Gruppen, Filter, Sortierung, Suche, Auswahl, Zellenmenüs, Zeilenvorschau und vollständiger Aufgabe. GitHub issues mit Repositoryfilter, Zuweisung und Detailblatt. Requests mit Plan, Frage, Entscheidung, Ergebnis und Retry, Einzelziel über `#tasks/<id>`. More mit GitHub-Umfang, Open project, Workflow. |
| Agenda · Home · Tag planen | Sieben Tage, Today und All work, einzelne Aufgabe oder Termin mit Vorschau, Termin öffnen, Meeting notes, ausblenden und wiederherstellen, Calendar, Meetings und letzte Besprechung. Die Tagesauswahl ist Teil von Home. |
| Calendar · `#calendar` · Zeiten abstimmen | Tag, Woche, Monat, Jahr und Liste, Datumsnavigation, Kalenderwahl, Suche, Aufgaben, Schnelleingabe, Einzeltermin über `#calendar/<id>`, Zeit, Gäste, Konflikte, Erinnerungen, Wiederholungen und Löschen. More mit Share availability und Calendars and display samt Zeitzone, Import und Export. |
| Meetings und Voice notes · `#meetings`, `#calls`, `#voice-notes` · Mitschrift finden | Liste mit Suche, New meeting mit Notes, Aufnahme oder Datei, Sprachnotiz, Detail mit Notizen, Transkript, Zusammenfassung, Wiedergabe, Sprechern und Seite. Ohne Calls führt Meetings zur Notizliste. |
| Chat · `#chat`, `#chat/<id>` und `#chat-project/<id>` · im richtigen Verlauf fortsetzen | Hauptagent, Projekt, Einzelchat, Seitenpanel und Vollansicht. Suche, Pins, Anlegen, Umbenennen, Link, Export und Löschen. Antwortvarianten, Quellen, Werkzeuge, Freigaben, Rückfragen, Artefakt, Aufgaben und Ergebnisse. Kontext, Modell, Rechte, Skills, Zeitplan, Assistant mit Check-ins, Memory und Background work. More mit Vergleich, GitHub-Link, Übergabe, Nutzung und Einstellungen. |
| Projects · `#team-projects`, `#project-<id>` · nächsten Schritt erkennen | Tabelle, Liste, Board, Status, Sortierung und gespeicherte Ansichten. Neu, bearbeiten, verschieben, löschen mit Bestätigung und wiederherstellen. Projektseite mit Agent, Chat, Budget, Review, Notiz, aktueller Arbeit, Aufgaben, Meilensteinen, Verbindungen und Aktivität. |
| Agents · `#team` · Arbeit zuweisen und kontrollieren | Agents mit Auswahl, Vorschau, Zuweisung, Bearbeiten und Entfernen. Squads und Mitglieder, Routines mit Vorlagen, Zeitplan, Pause und Run now, Runs als Board und Tabelle, Skills, Memory, unter More Plans mit Schritten und Budget, Analytics mit Zeitraum und Messgröße, Runtimes. |
| Coding · `#coding`, `#coding/<id>`, `#coding/task/<id>` · Zuordnung prüfen | Sessions, CLI history und Setup mit Programmen, Konten und Geräten. Sitzung mit Transcript, Terminal, Changes, Agentenwechsel, Berechtigungen und zugeordneter Aufgabe. Nur simulierte Zustände, keine Sitzung gestartet. |
| Lauf · `#agent-<id>`, `#agentlog-<id>` · Ergebnis prüfen und nachfragen | Zeilenseite oder Vorschau mit Ergebnis, geschriebenen Seiten, Schritten, Freigabe und Nachfrage. Full log mit Stand, Ergebnis, Beteiligten, Herkunft, Verbindungen, Protokoll und Zeitleiste. Retry, Stop, Nachfrage, Open transcript, Open plan, Open task und Update external run hängen vom Lauf ab. |

## Befunde und Nachtests

Höchste Priorität hat der Wechsel während einer laufenden Nachfrage. Zur Reproduktion dienen ausschließlich
erfundene Daten in einer isolierten, flüchtigen Arbeitskopie im Speicher. Die Tabelle nennt beobachtete
DOM-Zustände oder ausdrücklich die Codeprüfung. Die Tests liegen unter `apps/web/src`. „C“ verweist auf
[die 13 Fälle für den Tagesablauf](../../apps/web/src/screens/dailyWork.test.tsx). Der Nachtest nennt jeweils
die Schritte und das erwartete Ergebnis. Die Bildprüfung steht aus.

| Priorität und Ansicht | Vorher und Folge | Änderung und Nachher | Nachtest und Beleg |
|---|---|---|---|
| P0 · Laufdetails, Nachfrage | Im vollständigen Protokoll „Review“ abschicken, ergänzen und vor der Antwort erneut „Review“ schreiben. Die alte Bestätigung löschte den nächsten Entwurf und wechselte den Lauf. Beim Wechsel zur Zeilenseite konnte dieselbe Nachfrage zweimal starten. | Vorschau, Zeile und Protokoll teilen den Sendevorgang pro Lauf und Client. Die Bestätigung gilt ausschließlich für die abgeschickte Fassung. Der nächste Text bleibt auch beim Wechsel in den Lesemodus und zurück bestehen. | C · „pending follow-up“ und „written again“. Mit verzögerter Antwort von Full log zur Zeile wechseln und erneut senden. Vorher zwei Aufrufe, danach einer. Nach dessen Erfolg verschwindet nur der bestätigte Text. |
| P1 · Tasks mit Projekt | Bei ausgeblendeter Bereichsspalte fehlte die Projektwahl. Der Zähler konnte trotz weiterer Projektaufgaben wie ein Gesamtbestand aussehen. Eine nicht mehr vorhandene Projektoption zeigte die allgemeine Liste. | Die Auswahl über der Tabelle nennt Personal, All tasks oder das Projekt. Für die Abgrenzung zählt auch der vollständige Index hinter dem gekürzten Ausschnitt. Bei fehlendem Projekt erscheint ein Rückweg, bis dahin ist Anlegen gesperrt. | C · „assigned issues“ und „missing project“. Zwei Aufgaben in Website anlegen, eine zuweisen. Personal zeigt 1, Website 2, Personal wieder 1. Mit leerem Ausschnitt und vorhandenen Zuordnungen zeigt All tasks 2. Beim ungültigen Projekt legt N keine Zeile an. |
| P1 · Inbox und Suggestion lists im Lesemodus | E, D und R lösten Änderungen oder eine Aktualisierung aus. Auch die Dialoge boten Änderungen an. | Beide Listen erlauben Lesen und Öffnen. Befehle, Tastenhinweise und Dialogaktionen folgen dem Schreibrecht. Der Dialogöffner und die Nebenaktion sind getrennte Bedienelemente. | C · „suggestion actions“ in beiden Listen. E, D und R führten vorher zu drei bzw. zwei Aufrufen, jetzt zu keinem. Enter zeigt den Auftrag ohne Run oder Mark done. |
| P1 · For you, leere Liste | Browse routines öffnete die Agentenübersicht. Ohne Bereichsspalte waren die anderen Listen nur über Tasten oder Adressen erreichbar. | Der Knopf öffnet Routines. Die schmale Ansicht zeigt die Listen und Themen an der Stelle der Überschrift. Bei wenig Platz stehen Titel und Beschreibung untereinander. | C · „list picker“. Browse routines führt zu `#team-routines`. Über den Picker Done wählen, mit 1 zu Today zurückkehren. Layout bei 375 px noch visuell prüfen. |
| P1 · Gespräch beim Wechsel | Bei gleicher Laufkennung und neuem Chat konnte während des Ladens die alte Mitschrift sichtbar bleiben. Teilergebnisse erschienen als unformatierter Text zwischen formatierten Antworten. | Die Mitschrift gehört zum Paar aus Lauf und Chat. Ergebnisse der Teammitglieder verwenden dieselbe Markdown-Darstellung wie die Antwort und führen zu ihrem eigenen Protokoll. | C · „previous transcript“ und „formatted findings“. Chat B verzögert laden. A verschwindet sofort, danach erscheint B. Hervorhebung im Teambeitrag lesen und die Kennung des geöffneten Laufs prüfen. Ergänzend `chat/ChatMessages.test.tsx` für die offene Entscheidung nach 30 Werkzeugschritten. |
| P1 · Termine in Chat, Agents und Laufdetails | Zwei Check-ins am gleichen Wochentag zur gleichen Uhrzeit hatten denselben zugänglichen Namen. Das erschwerte die Auswahl der richtigen Ausführung. | Datum und Uhrzeit stehen beim Check-in, bei anderen Jahren zusätzlich das Jahr. Die Anzeige folgt dem Geräteformat. Die Titel auf dem Board und der Stand in den Details nennen den Zeitpunkt. | C · „weekly check-ins“. 2. und 9. Januar um 9 Uhr mit unterschiedlichen Ergebnissen vergleichen. Beide sichtbaren Knöpfe und Namen unterscheiden sich. Jeder öffnet den zugehörigen Lauf. Auch Board und Protokoll unterscheiden die Termine. |
| P1 · Meetings ohne Calls | Gleiche Seiten- und Besprechungstitel belegten doppelt Platz. Der Wechsel der Quelle konnte veraltete Notizen zeigen. Im Lesemodus wurde eine neue Besprechung angeboten. | Datum und Dauer stehen vor dem Seitennamen. Gleiche Namen erscheinen einmal. Die Liste gehört zur aktiven Quelle. Fehler bieten Retry, ein leerer Lesemodus erklärt den Inhalt. | C · „read-only meetings“. Zwei gleichnamige Einträge verschiedener Jahre anzeigen. N legt nichts an. Zur zweiten Quelle wechseln, Fehler auslösen und Retry wählen. Erst nach erfolgreichem Laden der leeren Liste erscheint der Leerzustand. |
| P1 · Tasks, Requests und Papierkorb | Im Lesemodus blieben Entscheidung, Workflow und Wiederherstellung angeboten. Fragen und Antworten waren durch starke Umrandungen und gelbe Flächen hervorgehoben. | Der Text samt Datum bleibt erhalten, Aktionen folgen dem Schreibrecht. Eine Trennlinie ordnet die Antwort der Anfrage zu. | C · „original question“ und „restore a task list“. Schreibschutz an und aus, Option A erscheint erst mit Schreibrecht. Bei gelöschter Liste fehlen Restore und Workflow per W. |
| P2 · Laufdetails mit Ergebnis | Die Kennzahlen gingen der Entscheidung und dem Ergebnis voraus. | Die Kennzahlen stehen bei den Laufdetails im Nebenbereich. Die Hauptspalte beginnt mit ausstehenden Entscheidungen, Ergebnis und möglicher Nachfrage. | Codeprüfung in `home/AgentDetail.tsx`. Auf 900 × 600 und 1728 × 1000 mit langem Titel, Rückfrage und Ergebnis die Lesereihenfolge und Sichtbarkeit des ersten Schritts prüfen. Bildnachtest offen. |

## Kontrollen ohne eigene Änderung an der Ansicht

| Ansicht | Leer und gefüllt, mögliche Folge | Beibehaltener Ablauf und konkreter Nachtest |
|---|---|---|
| Mail | Leeres Postfach und ausgewählter Thread mit Entwurf. Eine späte Antwort darf die Weiterleitung oder einen angefangenen Empfänger nicht ersetzen. | `mail/latecomers.test.tsx`, Fälle 004 bis 007, und `mail/Composer.test.tsx`. R und F während des Ladens drücken, anschließend den Entwurf beim Kontowechsel prüfen. Der richtige Absender bleibt wählbar. Kein echter Versand. |
| Agenda | Tag ohne Einträge und Woche über den Jahreswechsel. Eine falsche Zahl oder ein verlorenes Ziel würde die Tageswahl erschweren. | `home/HomeAgenda.test.tsx`. In Deutsch und Englisch den 1. Januar wählen, den Kalender öffnen und zu All days zurückkehren. Auf dem Desktop All work und Today wechseln, getrennte Ziele von Aufgaben und Terminen prüfen. |
| Kalender | Leere Eingabe, ausgefüllter Termin und ausgefallener Kalender. Ein Fehler während des Schreibens darf den Text nicht löschen. | `calendar/quickDraft.test.tsx` und `calendar/EventDialog.test.tsx`. Eingabe schließen, Fehler auslösen, erneut öffnen. Serienausnahme bearbeiten und im Lesemodus Gäste, Notizen und Link lesen. |
| Projects | Kein aktives Projekt und mehrere gleichnamige Projekte. Der Anzeigename allein wäre kein eindeutiges Ziel. | `home/ActiveProjects.test.tsx`, `home/Projects.test.tsx`, `chat/projectDelivery.test.tsx`. Gleichnamige Projekte öffnen, Pins prüfen und eine Frage trotz neuerem Ergebnis dem ursprünglichen Auftrag zuordnen. Mehrdeutige Antworten bleiben gesperrt. |
| Coding | Leere Projektauswahl, geladene Ordner und fehlgeschlagener Neustart. Eine späte Vorgabe könnte die eigene Auswahl ersetzen. | `coding/coding-project.test.tsx` und `coding/coding-recovery.test.tsx`. Ordner wählen, danach die simulierte Vorgabe liefern. Die Auswahl bleibt. Wiederholung erst nach einem Fehler anbieten. Keine CLI-Sitzung gestartet. |

## Prüfstand und Grenzen

- Vor Änderungen scheiterten sieben gezielte Fälle. Nach den Korrekturen liefen alle 13 Fälle der erweiterten
  Datei durch. Lokale Protokolle unter `build/ui-01/C/baseline.log` und `build/ui-01/C/after5.log`.
  ESLint für die berührten TypeScript-Dateien und die Diff-Prüfung liefen ohne Beanstandungen.
  Der frühere Kontrolllauf traf auf Node 26 ohne Web Storage. Mit `NODE_OPTIONS=--no-experimental-webstorage`
  stellt jsdom seinen eigenen Speicher bereit. Der gezielte Nachlauf war grün.
- Im parallelen Bereichslauf während der Bearbeitung bestanden 1.389 von 1.391 Tests in insgesamt 211 Dateien.
  Beide Serverfälle in `tasks/runtime.test.ts` scheiterten vor dem eigentlichen Test an `listen EPERM` auf
  der lokalen Loopback-Adresse. Nachweis in `build/ui-01/C/areas.log`. Dieser Lauf belegt einen Zwischenstand.
- Die DOM-Tests montieren React-Komponenten und prüfen Klicks, Tastaturereignisse, Namen, Texte, Auswahl
  und Aufrufe mit simulierten Quellen. Sie messen weder Kontrast noch Pixelabstände. Die lokale Browserprüfung
  war durch die Start- und Netzwerkbeschränkungen blockiert. Für jede Ansicht bleiben Vorher- und Nachherbilder
  in Hell und Dunkel bei 900 × 600, 1280 × 820, 1728 × 1000 und 375 px Breite offen.
- **Feinschliff · Dichte und Bedienung** (UX/Polish). Im Browser zusätzlich lange Titel und Antworten, kompakte
  Dichte, Fokus nach dem Schließen des Dialogs, Touch-Ziele, vergrößerte Schrift, Vorlesen und reduzierte Bewegung
  prüfen. Für Kalender und Mail sind nur simulierte Verbindungsfehler belegt. Ein echter Offlinewechsel bleibt offen.

Checkliste: geprüft sind erreichbare Wege, Komponenten und die oben genannten Wechsel. Behoben sind die mit
Regressionstests belegten Navigations-, Schreibschutz-, Zuordnungs- und Entwurfsfehler. Offen sind Bildabnahme,
Gerätebedienung und die beiden lokalen Serverfälle.
