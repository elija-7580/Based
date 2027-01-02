# Arbeitsliste · 01.01.2027

[Vierte Abnahme](abnahme-4-2027-01-01.md) · [Dritte Runde der fünf P0-Issues](p0-runde-3-2027-01-01.md) · [Zweite Abnahme der fünf P0- und 39 P1-Issues](restabnahme-2027-01-01.md) · [Erste Runde](prioritaeten-2027-01-01.md) · Entwicklungsbranch, noch nicht ausgeliefert.

[Funktionskatalog](README.md) · [Prüfprotokoll](pflege.md) · [Heute offen auf GitHub](https://github.com/elija-7580/Based/issues?q=is%3Aissue%20is%3Aopen)

[Vier Umsetzungen auf dem Entwicklungsbranch](umsetzung-2027-01-01.md) · **185 offen, 28 geschlossen.** [Einzelabnahme der 151 Prüfaufträge](einzelabnahme-151.md) mit Belegen, Grenzen und Ergebnissen je Ticket. Die letzte Spalte nennt den nächsten Schritt, nicht die gesamte Abnahme. Die vollständigen Kriterien und späteren Ergänzungen stehen im verlinkten Ticket. „Teilstand“ enthält einen konkreten Beleg oder Befund. „Geschlossen“ gibt den GitHub-Status wieder.

## Reihenfolge

1. **Daten und Entwürfe.** #665, #781, #602, #604, #613 und #679. Erst den lokalen Schreibort klären, dann Sync, Offline-Verhalten und Neustart vergleichen.
2. **Alltag und Geräte.** #627 mit #579, #811, #685, #680 bis #682, #718, #606 und #610. Danach den echten 24-Stunden-Lauf aus #667 abnehmen.
3. **Durchgängige Bedienung.** #700 bündelt Navigation, Gespräch und Übergaben. Den persönlichen Aufgabenbestand mit #822 und dem geplanten Briefing vergleichen.
4. **Team-Pilot.** Die P0-Angaben aus #726 gelten innerhalb dieses Vorhabens. #728, #729, #730 und #731 vor #727 und #733 prüfen.
5. **Erweiterungen.** Bei Messenger zuerst #831, dann die Lesepfade und Entwürfe, erst danach #839. Experimente getrennt vom Betriebsnachweis führen.

Der Prüfpfad führt zur betroffenen oder fachlich nächsten Stelle. Bei geplanten Funktionen zeigt er den vorhandenen Ausgangspunkt und ist kein Implementierungsnachweis.

Die Gruppen legen die Reihenfolge innerhalb der jeweiligen Abhängigkeiten fest. Nicht zugeordnete Erweiterungen bleiben im Produktbacklog. Die ursprünglichen P0-, P1- und P2-Angaben sind unverändert.

## Start und Navigation

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#624](https://github.com/elija-7580/Based/issues/624) Checkliste für die ersten Tage einschalten | [first-days.spec.ts](../../apps/web/e2e/first-days.spec.ts) | Entscheidung | Aktivierung der vorhandenen Einführung entscheiden und Fortschritt über Neustart prüfen. |
| [#664](https://github.com/elija-7580/Based/issues/664) Zwischen offenen Tabs mit der Tastatur wechseln | [tabs.spec.ts](../../apps/web/e2e/tabs.spec.ts) | Teilnachweis | Reihenfolge der zuletzt genutzten Tabs per Tastatur prüfen. |
| [#688](https://github.com/elija-7580/Based/issues/688) Navigation: Chat und Agents klar trennen und den aktiven Bereich korrekt anzeigen | [sidebar-steady.spec.ts](../../apps/web/e2e/sidebar-steady.spec.ts) | Teilstand | Der aktive Bereich wird unabhängig vom angehefteten Eintrag ermittelt. (#765, #861, #875) Chat und Agents bei laufender Antwort mit Zurück, Vorwärts und Split prüfen. Entwurf, Scrollposition und aktives Gespräch vergleichen. Allgemeine Leiste unter #699. |
| [#689](https://github.com/elija-7580/Based/issues/689) Navigation: Projects als Projektübersicht von der Tasks-Ansicht trennen | [navigation-work.spec.ts](../../apps/web/e2e/navigation-work.spec.ts) | Teilstand | Projektfilter, Navigation und persönliche Aufgaben wurden getrennt weiterentwickelt. (#764, #765, #830) Rückweg mit erhaltenen Filtern sowie eindeutige Zählung nach Umbenennen und GitHub-Abgleich prüfen. Persönliche Zuordnung in #822 und Projektansichten in #825 abnehmen. |
| [#699](https://github.com/elija-7580/Based/issues/699) Seitenleiste zuerst aufräumen und danach die Untermenüs pro Bereich vereinfachen | [sidebar-nav.spec.ts](../../apps/web/e2e/sidebar-nav.spec.ts) | Teilstand | Die Zuordnung der Bereiche und das aktive Ziel wurden korrigiert. (#764, #765, #861, #875) Die im Mac-Kommentar bemängelte Dichte der ersten Spalte prüfen. Chat und Projects unter #688 und #689 abnehmen. |
| [#700](https://github.com/elija-7580/Based/issues/700) Based Next – 25 Issues mit Priorität auf Seitenleiste, Untermenüs und Projektchat | [chat-journey.spec.ts](../../apps/web/e2e/chat-journey.spec.ts) | Teilstand | Die Integration umfasst Navigation, Eingabe, Projektübergaben und Gerätewechsel. Die Einzelabnahme bleibt in den jeweiligen Tickets. (#801, #892) Als Übersicht führen. Zuerst Navigation #699 mit #688 und #689, dann Gespräch #708 mit #703 und #819, anschließend Übergaben #692, #693 und #695 prüfen. Ergebnisse dort pflegen und hier nur den durchgängigen Ablauf abnehmen. |
| [#718](https://github.com/elija-7580/Based/issues/718) WebKit am Telefon – Zurück lässt die Schnellnotiz auf Home gelegentlich offen | [phone-back.spec.ts](../../apps/web/e2e/phone-back.spec.ts) | Teilstand | Die mobile Browserprüfung mit drei leeren Notizen und Rückweg zu Tasks sowie der Schutz eingegebener Texte bestanden in Chromium und WebKit wiederholt. (#724, #762) Den getrennt geforderten Safari-Test am echten iPhone zusammen mit #610 durchführen und das Ergebnis hier vermerken. |

## Home

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#643](https://github.com/elija-7580/Based/issues/643) Offene To-dos aus Seiten auf Home | [home-tasks-acceptance.spec.ts](../../apps/web/e2e/home-tasks-acceptance.spec.ts) | Geschlossen | Offene Kästchen aus Seiten sind auf Home sichtbar, lassen sich abhaken und als Aufgabe übernehmen. Am 31.12. in Chromium und WebKit bestanden. Fast start zusätzlich in Chromium bestanden, in WebKit übersprungen. (apps/web/e2e/home-tasks-acceptance.spec.ts:208) |
| [#656](https://github.com/elija-7580/Based/issues/656) Startseite frei gestalten | [home-start.spec.ts](../../apps/web/e2e/home-start.spec.ts) | Teilnachweis | Freies Anordnen von Inhalten getrennt von der Auswahl einer Startseite abnehmen. |
| [#702](https://github.com/elija-7580/Based/issues/702) Home – welche Inhalte wann erscheinen, wie sie aussehen und wann sie verschwinden | [home-priorities.test.ts](../../packages/brain/test/home-priorities.test.ts) | Teilnachweis | Tagesprioritäten mit privaten Aufgaben, importierten Issues und ausgefallener Quelle vergleichen. |
| [#705](https://github.com/elija-7580/Based/issues/705) Home-Timeline – Projektnamen öffnen und bei „A project“ das konkrete Projekt wählen | [home-start.spec.ts](../../apps/web/e2e/home-start.spec.ts) | Teilstand | Projektauswahl und Zeitachse wurden überarbeitet. (#744, #764) Gleichnamige Projekte per Tastatur öffnen, Ziel auswählen und zur vorherigen Woche zurückkehren. Auswahl und Öffnen getrennt prüfen. |
| [#707](https://github.com/elija-7580/Based/issues/707) Home-Agenda – Termine und Fälligkeiten lesbar machen und „To review“ aus dem Tagesplan nehmen | [home-dated.test.ts](../../packages/brain/test/home-dated.test.ts) | Teilstand | Datum, Kalenderzugang, schmale Spalten und verspätete Auswahl wurden korrigiert. (#757, #778) Leeren, ladenden und ausgefallenen Kalender unterscheiden. Undatierte Reviews dürfen den gewählten Tag nicht verdrängen. |
| [#709](https://github.com/elija-7580/Based/issues/709) Home – festlegen, wann eine Nachricht zum Projekt, zur Seite, Aufgabe oder Erinnerung wird | [run-outcome.test.ts](../../packages/brain/test/run-outcome.test.ts) | Teilnachweis | Nachricht, verbindlichen Auftrag und dauerhaftes Ergebnis getrennt nachvollziehen. |
| [#819](https://github.com/elija-7580/Based/issues/819) P1 · Home öffnet nach einem Chat wieder das Gespräch statt der gewählten Startansicht | [ChatDock.test.tsx](../../apps/web/src/chat/ChatDock.test.tsx) | Geschlossen | Auf adbe7224c verdeckte ein gespeichertes schwebendes Chatfenster beim Einstieg die Startseite, weil nur der direkte Wechsel aus dem Chat berücksichtigt wurde. Bei 900 Pixeln scheiterten zwei von sieben Fällen. Jetzt bestehen alle sieben sowie Startziele, Split View, Zurück, verspätete Antwort und Browserneustart. Die ursprüngliche Meldeversion ist unbekannt. Anhang und Leseposition bleiben bei Navigation im Fenster erhalten, der Textentwurf auch beim Neustart. |
| [#821](https://github.com/elija-7580/Based/issues/821) P1 · „Needs you“ – irrelevante Rückfragen ausblenden und später wiederfinden | [home-assign-approve.spec.ts](../../apps/web/e2e/home-assign-approve.spec.ts) | Geschlossen | Ausblenden und Rücknahme umgesetzt. Geräteübergreifende Wirkung ist durch den lokalen Test nicht belegt. |

## Eingang und Erfassung

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#563](https://github.com/elija-7580/Based/issues/563) Web-Clipper: Webseiten mit einem Klick in Based speichern | [clipper.spec.ts](../../apps/web/e2e/clipper.spec.ts) | Teilstand | Erweiterung für Chrome vorhanden: Auswahl, Artikel oder ganze Seite in Eingang, Seite oder Datenbank, am 01.01. in Chromium gegen einen lokalen Server bestanden. Offen sind die echte Tastenkombination und die Zugriffsfrage des Browsers, ein Lauf in Safari (nur die Umwandlung ist geprüft) und die Veröffentlichung in den Stores. |
| [#591](https://github.com/elija-7580/Based/issues/591) Bitten um Zugänge aus Hintergrundläufen im Eingang zeigen | [requests-list.test.ts](../../packages/brain/test/requests-list.test.ts) | Teilnachweis | Eine Hintergrundanfrage aus den Einstellungen in den Eingang übernehmen und auflösen. |
| [#597](https://github.com/elija-7580/Based/issues/597) Agents: Anfragen direkt in der Zeile entscheiden | [home-assign-approve.spec.ts](../../apps/web/e2e/home-assign-approve.spec.ts) | Teilnachweis | Anfrage in Agents direkt entscheiden und Verschwinden in der Inbox bestätigen. |
| [#658](https://github.com/elija-7580/Based/issues/658) Smart Inbox: Fotos, Scans und Notizen automatisch einordnen | [capture-filing.test.ts](../../apps/server/test/capture-filing.test.ts) | Teilnachweis | Foto, Scan und Text mit falscher Zuordnung einreichen und manuell berichtigen. |
| [#694](https://github.com/elija-7580/Based/issues/694) Inbox: alles sammeln und standardmäßig „For you“ mit persönlichem Handlungsbedarf anzeigen | [inbox-unified.test.ts](../../packages/brain/test/inbox-unified.test.ts) | Teilstand | For you ist die erste Ansicht. Der Routinefall und alte Links wurden berücksichtigt. (#723, #776) Zähler und Status nach Zurückstellen, Erledigen und Wiederöffnen auf einem zweiten Gerät prüfen. Direkte Entscheidungen in Agents unter #597. |
| [#792](https://github.com/elija-7580/Based/issues/792) P1 · Offene Agentenentscheidungen auf Mac und iPhone einzeln durchgehen | [DecisionReview.test.tsx](../../apps/web/src/inbox/DecisionReview.test.tsx) | Teilstand | Die Entscheidungsansicht wurde mit zwölf Fragen aus drei Projekten im Swift-Test geprüft. Touch-Eingabe am physischen iPhone fehlt. |
| [#848](https://github.com/elija-7580/Based/issues/848) P2 · Erstkontakte in der Inbox prüfen und wichtige neue Absender sichtbar halten | [capture-triage.test.ts](../../apps/server/test/capture-triage.test.ts) | Teilnachweis | Erstkontakt von Rundmail unterscheiden und Fehlentscheidung korrigieren. |

## Seiten

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#642](https://github.com/elija-7580/Based/issues/642) „Verlinkt von“ an jedem Objekt zeigen | [Backlinks.tsx](../../apps/web/src/components/Backlinks.tsx) | Teilnachweis | Rückverweise auch für Aufgaben, Personen, Mails und Dateien prüfen. |
| [#657](https://github.com/elija-7580/Based/issues/657) Formelblock mit LaTeX | [history-katex.spec.ts](../../apps/web/e2e/history-katex.spec.ts) | Geschlossen | Block- und Inline-Gleichungen sind im Editor verfügbar. Die Offline-Prüfung mit KaTeX einschließlich Bearbeitung bestand am 31.12. in Chromium und WebKit. (apps/web/e2e/history-katex.spec.ts:73) |
| [#677](https://github.com/elija-7580/Based/issues/677) Einfache Tabelle in eine Datenbank umwandeln | [simple-table.spec.ts](../../apps/web/e2e/simple-table.spec.ts) | Geschlossen | „Turn into database“ im Blockmenü. Kopfzeile, Formatierung, Links, Erwähnungen, leere Zellen, doppelte Namen und Undo am 1.1.2027 im Kern sowie in Chromium und WebKit geprüft. Mac und iPhone am Gerät offen. |

## Zusammenarbeit

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#603](https://github.com/elija-7580/Based/issues/603) Gäste: Text ohne Netz auf dem Gerät behalten | [collab-guests.test.ts](../../apps/server/test/collab-guests.test.ts) | Entscheidung | Speicherregel für Gastentwürfe vor Umsetzung entscheiden. Widerruf berücksichtigen. |
| [#665](https://github.com/elija-7580/Based/issues/665) Web: Gäste ohne Konto mitarbeiten lassen | [guest.spec.ts](../../apps/web/e2e/guest.spec.ts) | Teilstand | Auf macOS ließ Home den Cursor am Zeilenende. Die Tests setzen und prüfen den Cursor vor dem Tippen. 40 Browserfälle in Chromium und WebKit bestanden. Testkorrektur. Reale Gastgeräte und Offline-Fälle bleiben separat. |

## Datenbanken

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#644](https://github.com/elija-7580/Based/issues/644) Datenbanken aus Feeds und anderen Quellen füllen | [database-create.spec.ts](../../apps/web/e2e/database-create.spec.ts) | Zielablauf unbelegt | Denselben Feed zweimal einlesen und doppelte Zeilen ausschließen. |
| [#645](https://github.com/elija-7580/Based/issues/645) Persönliche Ansichten in geteilten Datenbanken | [database-views.spec.ts](../../apps/web/e2e/database-views.spec.ts) | Teilnachweis | Zwei Nutzer mit unabhängigen Filtern in derselben Datenbank prüfen. |
| [#666](https://github.com/elija-7580/Based/issues/666) Karten als Stapel durchgehen | [database-views.spec.ts](../../apps/web/e2e/database-views.spec.ts) | Zielablauf unbelegt | Karten einer Datenbank nacheinander durchgehen und an derselben Stelle fortsetzen. |
| [#980](https://github.com/elija-7580/Based/issues/980) „Lock database“ verhindert das Umbenennen auf der Vollseite nicht | [PageView.tsx](../../apps/web/src/screens/PageView.tsx) | Entscheidung offen | Klären, ob die Sperre auch den Namen schützt, dann alle Wege zum Umbenennen angleichen. |
| [#959](https://github.com/elija-7580/Based/issues/959) Unterzeilen: Undo und frühere Löschung des Spaltenpaars bei zwei Geräten | [sub-items-sync.test.ts](../../packages/sync/test/sub-items-sync.test.ts) | Teilstand | Gleichzeitiges Einschalten ergibt ein Paar. Undo auf einem Gerät und eine nur einem Gerät bekannte Löschung sind nachgestellt und offen. |
| [#902](https://github.com/elija-7580/Based/issues/902) Datenbank-Performance · Erstaufruf, Wiederaufruf und Zellbearbeitung getrennt messen | [database-perf.spec.ts](../../apps/web/e2e/database-perf.spec.ts) | Zielablauf unbelegt | Erstaufruf, Wiederaufruf und Zellbearbeitung je Tabellengröße messen. Ergänzt #628. |

## Formulare und Vorlagen

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#614](https://github.com/elija-7580/Based/issues/614) Formulare: am iPhone teilen und bei neuer Antwort benachrichtigen | [form-link.spec.ts](../../apps/web/e2e/form-link.spec.ts) | Praxisnachweis offen | Link auf dem iPhone teilen und Eingang neuer Antworten bestätigen. |
| [#615](https://github.com/elija-7580/Based/issues/615) Vorlagen: per Link teilen, Teamspace wählen, Werkzeug für Agenten | [templates.spec.ts](../../apps/web/e2e/templates.spec.ts) | Teilnachweis | Dateiexport, teilbaren Link und Verwendung durch Agenten getrennt bewerten. |

## Eigene Apps

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#592](https://github.com/elija-7580/Based/issues/592) App-Baukasten: Telefon, große Listen und echte Daten | [apps.test.ts](../../packages/brain/test/apps.test.ts) | Praxisnachweis offen | Eine selbst gebaute App mit langer Liste am Telefon bedienen. |
| [#593](https://github.com/elija-7580/Based/issues/593) Diagramme: Tausendertrennzeichen und negative Werte | [chart.ts](../../packages/database-ui/src/logic/chart.ts) | Teilnachweis | Positive und negative Werte mit Tausendergruppen in beiden Sprachformaten prüfen. |
| [#827](https://github.com/elija-7580/Based/issues/827) P2 · Eigene Apps mit Rechtsklick verwalten und aus der Seitenleiste entfernen | [apps.spec.ts](../../apps/web/e2e/apps.spec.ts) | Teilstand | Kontextmenü und umkehrbares Ausblenden je Gerät sind integriert. (#829) Am Mac Ctrl-Klick, Tastatur und Menü bei gleichnamigen Apps prüfen. Ausblenden, Löschen und Erhalt der Datenbanken getrennt nachweisen. |

## Suche und Bibliothek

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#631](https://github.com/elija-7580/Based/issues/631) Suche: Gelerntes löschen und abgleichen, systemweit suchen | [find-habits.spec.ts](../../apps/web/e2e/find-habits.spec.ts) | Teilnachweis | Gelernte Suchsignale löschen und Abgleich mit einem zweiten Gerät prüfen. |
| [#632](https://github.com/elija-7580/Based/issues/632) Eine Suche über alles, auch Mailinhalte | [semantic-search.spec.ts](../../apps/web/e2e/semantic-search.spec.ts) | Teilnachweis | Einen eindeutigen Begriff nur im Mailtext suchen und Zugriff nach Kontowechsel prüfen. |
| [#789](https://github.com/elija-7580/Based/issues/789) P1 · Globale Suche nach Inhaltstyp filtern und „Nur Titel“ konsistent anwenden | [quickFindFilters.ts](../../apps/web/src/shell/quickFindFilters.ts) | Geschlossen | Sechs Inhaltstypen, Titelfilter vor dem Trefferlimit, Tastatur, verspätete Antworten, Fehler, Gastmodus und reine Seitenauswahl sind in Chromium und WebKit geprüft. Die Vollständigkeit des Mailindexes wird separat in #632 geprüft. |

## Graph und Whiteboard

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#652](https://github.com/elija-7580/Based/issues/652) Graph übersichtlicher und beständig anordnen | [graph-layout.spec.ts](../../apps/web/e2e/graph-layout.spec.ts) | Teilnachweis | Große Graphen nach Neustart auf Anordnung und Lesbarkeit prüfen. |
| [#654](https://github.com/elija-7580/Based/issues/654) Whiteboard: die letzten beiden Ausbaustufen | [board.spec.ts](../../apps/web/e2e/board.spec.ts) | Teilnachweis | Abgleich der Stufen steht in PR #943 (Import einzelner Dateien) und #941 (Tastatur, „Open as board“). Lasso-Menü (#952), Handschrifterkennung (#954) und Stift in Textblöcken (#956) sind gebaut; Stift, Sheet und Lesequalität auf echtem iPhone und iPad prüfen. |
| [#987](https://github.com/elija-7580/Based/issues/987) Feinschliff · Board-Import verliert Inhalte ohne Hinweis, Zoomknöpfe verdecken am Telefon den ersten Zettel | [board.spec.ts](../../apps/web/e2e/board.spec.ts) | Konkreter Befund | Stille Verluste bei Excalidraw, Canvas und `.docx` melden oder übernehmen. Zoomknöpfe bei 390 px prüfen. Zweites Fenster: Verbindung zur neuen Karte und liegen gebliebene Tinte. |

## Dateien und Drive

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#600](https://github.com/elija-7580/Based/issues/600) Große Dateien und große Importe | [assets.test.ts](../../apps/server/test/assets.test.ts) | Teilnachweis | Transfer über 32 MB und großen Import mit Unterbrechung prüfen. |
| [#655](https://github.com/elija-7580/Based/issues/655) Weitere Dateiformate in Based öffnen | [preview-match.spec.ts](../../apps/web/e2e/preview-match.spec.ts) | Teilnachweis | Weitere Vorschauformate einzeln neben Bild und PDF prüfen. |
| [#660](https://github.com/elija-7580/Based/issues/660) Ordner aus iCloud Drive in Based einbinden | [folder-sync.test.ts](../../apps/server/test/folder-sync.test.ts) | Teilnachweis | iCloud-Ordner auf dem Mac mit lokal und nur online verfügbaren Dateien prüfen. |
| [#701](https://github.com/elija-7580/Based/issues/701) Drive: „Computer folders“ bleibt leer und zeigt keine Mac-Ordner an | [drive.spec.ts](../../apps/web/e2e/drive.spec.ts) | Teilstand | Drive benennt die Quelle und öffnet lokale Mac-Freigaben unabhängig vom Sync-Ziel. (#742) Am Mac Freigabe und Widerruf sowie Unterordner nach Neustart mit lokalem und entferntem Server prüfen. |

## Datenaustausch

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#899](https://github.com/elija-7580/Based/issues/899) Notion-Datenbankvorlagen übernehmen | [notion-templates.test.ts](../../packages/core/test/notion-templates.test.ts) | Geschlossen | Praxisnachweis offen · Mit einem echten Notion-Workspace prüfen: Vorlagen, Standard, Bericht und erneuter Import. |
| [#900](https://github.com/elija-7580/Based/issues/900) Offene Notion-Kommentare übernehmen | [notion-comments.test.ts](../../packages/brain/test/notion-comments.test.ts) | Geschlossen | Praxisnachweis offen · Mit einem echten Notion-Workspace prüfen: Leserecht, Antworten, Textstellen und erneuter Import. |
| [#898](https://github.com/elija-7580/Based/issues/898) Notion-Import: Vorschau und verlinkter Bericht | [notion-preview.spec.ts](../../apps/web/e2e/notion-preview.spec.ts) | Geschlossen | Praxisnachweis offen · Mit einem echten Notion-Workspace und in der Desktop-App prüfen: Zahlen, Abbrechen, Ziele im Bericht. |
| [#622](https://github.com/elija-7580/Based/issues/622) Notion-Workspace vollständig übernehmen | [notion-hybrid.spec.ts](../../apps/web/e2e/notion-hybrid.spec.ts) | Praxisnachweis offen | Vollständigen Beispielimport mit Ansichten, Dateien und Relationen vergleichen. |
| [#648](https://github.com/elija-7580/Based/issues/648) Seiten nach GitHub oder WordPress veröffentlichen | [sharing.md](../../docs/sharing.md) | Zielablauf unbelegt | Vorschau und bestätigte Veröffentlichung je Ziel getrennt planen. |

## Aufgaben und GitHub

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#639](https://github.com/elija-7580/Based/issues/639) GitLab und Linear wie GitHub anbinden | [github.test.ts](../../apps/server/test/github.test.ts) | Zielablauf unbelegt | GitLab und Linear einzeln gegen die GitHub-Zuordnung aus #822 abgrenzen. |
| [#822](https://github.com/elija-7580/Based/issues/822) P1 · Persönliche Aufgaben vom GitHub-Backlog eines Projekts trennen | [github-assignment-sync.test.ts](../../apps/server/test/github-assignment-sync.test.ts) | Geschlossen | 100 gespiegelte Test-Issues ergeben zwei eigene Zuweisungen und eine manuelle Übernahme. Neuzuordnung, Schließen, Wiederöffnung und Briefing behalten die korrekte persönliche Auswahl. Die GitHub-Antworten stammen aus einem lokalen Testdienst. |

## Projekte

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#692](https://github.com/elija-7580/Based/issues/692) Projekte: einen verantwortlichen Agenten mit eigenem Kontext und Team festlegen | [project-lead.test.ts](../../packages/brain/test/project-lead.test.ts) | Teilstand | Projektgespräche sind mit der Leitung verknüpft. Entwürfe und wartende Aufträge behalten ihr Ziel. (#749, #754, #759) Zwei gleichnamige Projekte und Wechsel der Leitung über Neustart prüfen. Übergabe an Unteragenten in #693. |
| [#825](https://github.com/elija-7580/Based/issues/825) P1 · Projects als Datenbank mit eigenen Projekten und gespeicherten Ansichten | [project-page.spec.ts](../../apps/web/e2e/project-page.spec.ts) | Teilstand | Projektfilter, Boardbewegungen und angeheftete Ansichten überstehen einen Browserneustart. Weitere Datenbankfelder und gemeinsame Nutzung fehlen. |

## Mail

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#601](https://github.com/elija-7580/Based/issues/601) Mail: Hinweis, wenn nur ein Teil der Empfänger angenommen wurde | [mail-routes.test.ts](../../apps/server/test/mail-routes.test.ts) | Geschlossen | Auf Branch geprüft · Tests mit und ohne Anhang, Cc, Bcc, Teilannahme und vollständiger Ablehnung. Vier Browserfälle bestanden. Kein echter Versand. Nach einem Serverneustart kann das Versandjournal zwar den Abschluss, aber nicht die Liste abgelehnter Adressen wiedergeben. |
| [#630](https://github.com/elija-7580/Based/issues/630) Mail: was gegenüber Apple Mail noch fehlt | [mail-extras.test.ts](../../apps/server/test/mail-extras.test.ts) | Teilnachweis | Mail-Lücken je Funktion abnehmen. Teilzustellung unter #601 führen. |
| [#787](https://github.com/elija-7580/Based/issues/787) P1 · Mail – Fälligkeit und Priorität direkt beim Anlegen einer Aufgabe setzen | [mail-task-set.test.ts](../../apps/server/test/mail-task-set.test.ts) | Geschlossen | Zwei Mailkonten mit gleichem Betreff, Standardwerte, Zusatzfelder, Zeitzonenwechsel, Neustart und Rückweg zur richtigen Unterhaltung sind geprüft. Speicherfehler und Wiederholung erzeugen keine zweite Aufgabe. Testpostfächer in Chromium und WebKit, lokale Serverprüfung. |
| [#835](https://github.com/elija-7580/Based/issues/835) P1 · Offene Zusagen und ausstehende Antworten aus Beeper-Chats nachverfolgen | [commitments.test.ts](../../packages/brain/test/commitments.test.ts) | Teilstand | Nachrichtenrichtung lässt sich korrigieren. Erledigte verknüpfte Aufgaben unterdrücken offene Hinweise. Erkennung an realen Gesprächsverläufen prüfen. |
| [#843](https://github.com/elija-7580/Based/issues/843) P1 · Kontakte kanalübergreifend nachverfolgen und den nächsten Entwurf vorbereiten | [mail-followup.test.ts](../../apps/server/test/mail-followup.test.ts) | Teilstand | Ein Entwurf lässt sich unabhängig von der Erinnerung verwerfen. Ein fremdes Postfach mit derselben URL gilt nicht als Antwort. Vorlagen sowie Einrichtung über Personen und Deals fehlen. |

## Kalender

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#675](https://github.com/elija-7580/Based/issues/675) Kalenderkonten, die nur am Mac liegen, auf allen Geräten nutzen | [mail-mac-accounts.spec.ts](../../apps/web/e2e/mail-mac-accounts.spec.ts) | Teilnachweis | Am Mac verbundenen Kalender auf dem zweiten Gerät öffnen und aktualisieren. |
| [#685](https://github.com/elija-7580/Based/issues/685) iCloud: Mail ist verbunden, Kalender fehlt trotz grünem „Connected“ | [caldav.test.ts](../../apps/server/test/caldav.test.ts) | Teilstand | Kalenderzugang und Fortschrittsanzeige wurden überarbeitet. Laut Rückmeldung reichte die Anzeige „Mail only“ allein nicht aus. (#743, #879) Mit einem bestehenden iCloud-Mailkonto den Kalender tatsächlich aktivieren und einen Termin laden. Allgemeine Einrichtung unter #823, Geräteübernahme unter #675. |
| [#686](https://github.com/elija-7580/Based/issues/686) Home: Öffnen eines Kalendereintrags erzeugt ungefragt Meeting-Notizen | [home-calendar-open.spec.ts](../../apps/web/e2e/home-calendar-open.spec.ts) | Teilstand | Normales Öffnen und ausdrückliche Meeting-Notizen sind getrennt. Der Browserfall prüft Erinnerung, Ganztag, Serie und wiederholtes Öffnen der Notiz. (#725) Mobil öffnen und eine versehentliche Notiz entfernen. Termin und bereits vorhandene andere Notizen müssen erhalten bleiben. |
| [#788](https://github.com/elija-7580/Based/issues/788) P1 · Eigene Based-Kalendertermine per @ in Chat und Kommentaren verlinken | [calendar-workspace-tools.test.ts](../../packages/brain/test/calendar-workspace-tools.test.ts) | Geschlossen | Eigene Based-Termine bleiben nach Verschieben und Umbenennen verlinkt. Instabile IDs werden ausgefiltert. Escape, gleichnamige Einträge, reine Textnennung, Löschung und simulierte Zugriffsverweigerung sind im Web geprüft. Geteilte Kalender und native Apps liegen außerhalb des geprüften Umfangs. |
| [#823](https://github.com/elija-7580/Based/issues/823) P1 · Kalender manuell verbinden – Anbieter und CalDAV im ersten sichtbaren Bereich zeigen | [calendar-busycal-caldav.spec.ts](../../apps/web/e2e/calendar-busycal-caldav.spec.ts) | Teilstand | Die manuelle CalDAV-Einrichtung wurde in beiden Browsern bei 900 und 1440 Pixeln und mit einer Liste von 60 Kalendern in der Komponentenprüfung getestet. Native Mac-Abnahme fehlt. |

## Besprechungen und Sprache

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#584](https://github.com/elija-7580/Based/issues/584) Sprachanruf mit dem Main Agent, auch von der Apple Watch | [watch.md](../../docs/watch.md) | Praxisnachweis offen | Vorarbeit #570 vom Telefonat mit Unterbrechung auf Mac, Handy und Uhr trennen. |
| [#633](https://github.com/elija-7580/Based/issues/633) Meetings: Sprecher erkennen und Notizen automatisch anlegen | [meeting.test.ts](../../packages/brain/test/meeting.test.ts) | Teilnachweis | Zwei Sprecher unterscheiden und Notizen nur nach der in #686 festgelegten Aktion erzeugen. |
| [#674](https://github.com/elija-7580/Based/issues/674) Diktieren mit echter Stimme an iPhone, Android und Mac prüfen | [chatDictation.test.tsx](../../apps/web/src/chat/chatDictation.test.tsx) | Praxisnachweis offen | Dasselbe gesprochene Beispiel am Mac, iPhone und Android prüfen. |
| [#687](https://github.com/elija-7580/Based/issues/687) Chat-Diktat: Deutsch zuverlässig erkennen und Sprache unabhängig von der App wählen | [chatDictation.test.tsx](../../apps/web/src/chat/chatDictation.test.tsx) | Teilstand | Sprachwechsel nach Pausen, Wiederholen und Aufnahmezustand wurden überarbeitet. (#745, #766, #785, #851) Deutsch und Sprachwechsel bei längeren Eingaben mit echter Stimme prüfen. Gerätematrix unter #674, Bewegungen unter #850. |
| [#818](https://github.com/elija-7580/Based/issues/818) Meetings auf dem Mac: schwebende Aufnahmeleiste mit „Catch me up“ und weniger Fehlalarmen | [meeting-follow-up.spec.ts](../../apps/web/e2e/meeting-follow-up.spec.ts) | Geschlossen | Weniger Aufnahmehinweise durch #871. Echten Anruf und ergänzende Kriterien bei Bedarf separat nachweisen. |

## Kontakte und CRM

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#588](https://github.com/elija-7580/Based/issues/588) People: weitere Felder für Personen und Geschäfte | [person-context.test.ts](../../packages/brain/test/person-context.test.ts) | Teilnachweis | Vorhandene Kontaktfelder mit fehlenden Geschäfts- und Personenfeldern abgleichen. |
| [#589](https://github.com/elija-7580/Based/issues/589) Kontakte-Abgleich mit echten Konten prüfen | [contacts-sync.test.ts](../../apps/server/test/contacts-sync.test.ts) | Praxisnachweis offen | Änderungen auf zwei Clients mit iCloud, Google, Outlook und CardDAV vergleichen. |
| [#727](https://github.com/elija-7580/Based/issues/727) P0 · CRM pflegt sich aus Kommunikation und Kalender: nachvollziehbare Vorschläge statt Datenpflege | [crm.test.ts](../../packages/brain/test/crm.test.ts) | Teilstand | Kontakt-, Phasen-, Betrags- und Zuständigkeitsvorschläge zeigen Quelle und Zeitpunkt. Nur ein eindeutiger offener Deal mit passender Währung oder bekannter Zuständigkeit wird vorgeschlagen. Manuelle Daten bleiben geschützt. Mobile Rechteprüfung und visuelle Abnahme fehlen. |
| [#732](https://github.com/elija-7580/Based/issues/732) P1 · Durchgängiger CRM-zu-Projekt-Workflow für Freelancer und Teams | [task-workflow.test.ts](../../packages/brain/test/task-workflow.test.ts) | Teilstand | Die Projektübergabe unterstützt eine optionale Startvorlage mit einer einmaligen Folgeaufgabe. Team- und Offlineablauf durchgängig prüfen. |
| [#734](https://github.com/elija-7580/Based/issues/734) P1 · Sales- und Operations-Dashboards auf dem bestehenden Datenmodell | [sales.ts](../../packages/brain/src/crm/sales.ts) | Teilstand | Benannte Vertriebsansichten speichern Filter lokal je Workspace. Gemeinsame Ansichten und Rechte prüfen. |
| [#735](https://github.com/elija-7580/Based/issues/735) P1 · CRM-Migration und Rückexport aus gängigen Unternehmenssystemen | [csv-relation-import.test.ts](../../packages/core/test/csv-relation-import.test.ts) | Teilstand | Deal-CSV unterstützt Feldzuordnung, Konfliktbericht, erneuten Export und Rückgängig. Anbieterspezifische Dateien abnehmen. |
| [#791](https://github.com/elija-7580/Based/issues/791) P1 · CRM – Firmenliste nach der Phase einer gewählten Pipeline gruppieren | [people-list.spec.ts](../../apps/web/e2e/people-list.spec.ts) | Teilstand | Die Gruppierung ist je Workspace getrennt. Geänderte Phasen und große Bestände wurden geprüft. Native Geräte und gemeinsame Anpassungen prüfen. |

## Verbindungen

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#586](https://github.com/elija-7580/Based/issues/586) Connections: eigene und häufige Dienste mit echten Konten prüfen | [own-services.test.ts](../../apps/server/test/own-services.test.ts) | Praxisnachweis offen | Anbieter mit freigegebenen Konten verbinden, neu starten und erneut lesen. |
| [#587](https://github.com/elija-7580/Based/issues/587) Connections: fehlende Logos und Logo-Regeln | [ai-logos.spec.ts](../../apps/web/e2e/ai-logos.spec.ts) | Praxisnachweis offen | Logos auf dem iPhone gegen tatsächliche Anbieter und Fallbacks vergleichen. |
| [#629](https://github.com/elija-7580/Based/issues/629) Microsoft 365 anbinden | [microsoft-contacts.ts](../../apps/server/src/microsoft-contacts.ts) | Teilnachweis | Mail, Kalender und Dateien getrennt von bereits vorhandenen Outlook-Kontakten prüfen. |
| [#731](https://github.com/elija-7580/Based/issues/731) P0 · Eigene Mail-, Kalender-, Kontakte- und AI-Verbindungen je Teammitglied | [shared-accounts.spec.ts](../../apps/web/e2e/shared-accounts.spec.ts) | Teilstand | Laufende Kalender- und Mailanfragen prüfen das aktuelle Konto. Simulierte Google-Konten behalten getrennte Freigaben. Durchgängige persönliche Anbieterzugänge, echte Testkonten und delegierte gemeinsame Verbindungen fehlen. |
| [#824](https://github.com/elija-7580/Based/issues/824) P1 · Google und weitere Dienste über einen klaren Anmeldeweg verbinden | [google-kalender.spec.ts](../../apps/web/e2e/google-kalender.spec.ts) | Teilstand | Ein Google-Kontowechsel verwirft veraltete Konfiguration und Freigaben. Zwei Konten wurden simuliert. Drive und Docs lassen sich im Web mit einer Freigabe über den eingerichteten Server ohne Postfach verbinden. Teilfreigabe und erneuter Versuch mit simuliertem Google geprüft. Serveranmeldung für Slack, Asana, Dropbox, Box und HubSpot simuliert, Asana mit zwei Browserprofilen geprüft. Google-Kontoauswahl für beide Web-Clients erreicht. Datenfreigabe, Abbruch, spätere Erweiterung und Kalenderwahl mit echten Konten prüfen. |
| [#840](https://github.com/elija-7580/Based/issues/840) P1 · In Verbindungen je Konto zeigen, was Based und Agenten wirklich dürfen | [connections.spec.ts](../../apps/web/e2e/connections.spec.ts) | Teilstand | Zugangswechsel entwerten verspätete Werkzeuglisten und Kontobeschriftungen. Anzeigen mit realen Anbietern und Geräten abgleichen. |

## Chat und Anhänge

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#679](https://github.com/elija-7580/Based/issues/679) Chat findet neu angelegte Seiten vor dem Abgleich nicht und verwirft lokale Seitenlinks | [pageRead.test.ts](../../apps/web/src/chat/pageRead.test.ts) | Geschlossen | Auf Branch geprüft · Mit lokalem Based-Server und 60 Sekunden automatischer Verzögerung war die neue Seite zunächst unbekannt. Nach dem erzwungenen Abgleich lieferten read_page und open_link ihren Titel. Bei unbestätigtem Stand startete die Engine im Test nicht. Die Gegenprobe verwendete Beispieldaten und keine echten Abo-Konten. |
| [#684](https://github.com/elija-7580/Based/issues/684) Chat: Screenshots und Bilder mit ⌘V einfügen und ans Modell senden | [agentPictures.test.ts](../../apps/web/src/chat/agentPictures.test.ts) | Teilstand | Einfügen, Reihenfolge und Empfängerbindung von Bildern wurden umgesetzt. (#748, #779, #782, #785) Einfügen am Mac in Home, Hauptgespräch und Projektchat prüfen, auch bei schnellem Wechsel. Versand nach Ablehnung ausschließlich in #811 abnehmen, Dokumente in #820. |
| [#690](https://github.com/elija-7580/Based/issues/690) Chat: Technische Agentenschritte zusammenfassen und die eigentliche Antwort sichtbar halten | [ChatMessages.test.tsx](../../apps/web/src/chat/ChatMessages.test.tsx) | Teilstand | Abgeschlossene Prüfungen und Befehle werden zusammengefasst. (#739) Lange Ausgaben, laufende Schritte und Fehler gemäß ergänzendem Kommentar prüfen. Kontextverbrauch separat in #826. |
| [#691](https://github.com/elija-7580/Based/issues/691) Main Agent: ein dauerhaftes persönliches Gespräch für alle Projekte | [main-conversation.test.ts](../../apps/server/test/main-conversation.test.ts) | Teilnachweis | Dauerhaftes Gespräch nach Neustart mit offenem und abgeschlossenem Auftrag unterscheiden. |
| [#703](https://github.com/elija-7580/Based/issues/703) Home-Chat: Anschlussfragen im Hauptgespräch beantworten, ohne neue Aufträge anzulegen | [agents-follow-up.test.ts](../../packages/brain/test/agents-follow-up.test.ts) | Teilstand | Entwürfe und Gesprächsziel werden über Wechsel hinweg erhalten. (#768, #863) Statusfrage und ausdrücklichen Folgeauftrag nach einem Neustart unterscheiden. Keine zweite Aufgabe oder unnötige Entscheidung erzeugen. |
| [#704](https://github.com/elija-7580/Based/issues/704) Chat und Home – per @ ausgewählte Seiten schon im Entwurf öffnen | [compose-mention.spec.ts](../../apps/web/e2e/compose-mention.spec.ts) | Teilstand | Ausgewählte Seiten lassen sich im Entwurf anhand der Kennung voranzeigen. (#741) Den im Kommentar ergänzten Rückweg aus dem gesendeten Gespräch und geänderte Leserechte prüfen. Verzögerter Sync gehört zu #679. |
| [#708](https://github.com/elija-7580/Based/issues/708) Home und KI-Chat – dieselben Funktionen und denselben Projektzugriff im Gespräch anbieten | [chat-continuity.spec.ts](../../apps/web/e2e/chat-continuity.spec.ts) | Teilstand | Home und Chat erhalten Gespräch, Empfänger und Entwurf bei Wechseln. (#750, #768, #863, #864) Die gemeinsame Bedienung am Mac und iPhone samt verzögerter Antwort prüfen. Anhänge unter #684 und #820, Rückweg unter #819. |
| [#716](https://github.com/elija-7580/Based/issues/716) Chat auf Mac und iPhone – Kontextbelegung am Modell anzeigen und verständlich erklären | [ContextRing.test.tsx](../../apps/web/src/chat/ContextRing.test.tsx) | Praxisnachweis offen | Kontextstand am Modell auf Mac und iPhone vergleichen. Detailansicht unter #826. |
| [#811](https://github.com/elija-7580/Based/issues/811) Bug · Mac 0.1.738 – Bildvorschau erscheint, Versand in Main Agent und neuem Chat scheitert | [agentPictures.test.ts](../../apps/web/src/chat/agentPictures.test.ts) | Teilstand | Die Korrektur unterscheidet Ablehnung und verlorene Bestätigung. Sie erlaubt erneutes Senden mit passender Auftragskennung. (#863, 3eae1bb49) Installierte Mac-App und Server mit Versionsnummern dokumentieren. Ablehnung und verlorene Bestätigung getrennt reproduzieren und genau einen Auftrag nachweisen. |
| [#820](https://github.com/elija-7580/Based/issues/820) P1 · Main Agent nimmt Dokumente an und erklärt je Datei, warum ein Upload scheitert | [DocumentMessage.test.tsx](../../apps/web/src/chat/DocumentMessage.test.tsx) | Geschlossen | Ein fehlgeschlagener Dateiersatz erhält das Original. Tests prüfen Text-PDF, Scan, unbekannte Typen, 33 KB, Mischsendungen sowie vier Bilder und die Grenze von 6 MiB. Originaldatei, native App und externe Modellanbieter sind nicht geprüft. |
| [#826](https://github.com/elija-7580/Based/issues/826) P1 · Chat-Kontext nach Quellen und Verlauf aufschlüsseln und im Gespräch lesbar halten | [contextReading.test.ts](../../apps/web/src/chat/contextReading.test.ts) | Teilstand | Der Kontext unterscheidet Text aus Nachrichten, Dokumenten und Werkzeugen. Unbekannte Tokenanteile bleiben offen. Live-Modell und tatsächlich berechneten Verbrauch abgleichen. |
| [#841](https://github.com/elija-7580/Based/issues/841) P1 · Im Chat Daten vergleichen und kurze Formulare direkt in der Antwort ausfüllen | [chat-artifacts.spec.ts](../../apps/web/e2e/chat-artifacts.spec.ts) | Teilstand | Vor dem Versand wird die Formularversion geprüft. Neue Antwortblöcke übernehmen weder Eingaben noch Sortierzustand. Live-Modell, Screenreader und beide Themes visuell prüfen. |

## Briefing

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#579](https://github.com/elija-7580/Based/issues/579) Main Agent: meldet sich selbst mit einem Briefing | [check-in.test.ts](../../packages/brain/test/check-in.test.ts) | Teilstand | Der lesende Check-in ist integriert. Mail, Kalender und Agentenergebnisse fließen ins Briefing ein. (#574, #828, #816, #872) Die ergänzende Abnahme im Kommentar durchführen. Zwei Briefings mit verschobener Frist, beantworteter Frage, Ruhezeit und einer ausgefallenen Quelle vergleichen. Messenger separat in #833 prüfen. |
| [#583](https://github.com/elija-7580/Based/issues/583) Main Agent per eigener Mailadresse anschreiben | [agent-address.test.ts](../../apps/server/test/agent-address.test.ts) | Teilstand | Der optionale Maileingang des Main Agent ist integriert. (#574) Mit einem freigegebenen Konto prüfen. Vor ausgehenden Antworten den gewünschten Kanal entscheiden. |
| [#802](https://github.com/elija-7580/Based/issues/802) Roadmap · Based als persönlicher Orchestrator mit Aufgabenüberblick und anpassbarer Startseite | [daily-overview.test.ts](../../packages/brain/test/daily-overview.test.ts) | Geschlossen | Roadmap geschlossen. Detailabnahme unter #700 und #579 fortführen. |
| [#842](https://github.com/elija-7580/Based/issues/842) P1 · Widersprüche zwischen Projektwissen, Mail und Chat mit beiden Quellen auflösen | [decisions.test.ts](../../packages/brain/test/decisions.test.ts) | Teilstand | Das Briefing unterscheidet bestätigte Quellen von Vorschlägen. Änderungen an Titel oder Zeit entwerten die Entscheidung. Projektübergreifender Abgleich und MCP fehlen. |

## Modelle und Gedächtnis

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#580](https://github.com/elija-7580/Based/issues/580) Main Agent: Merken aus dem Gespräch mit echtem Modell prüfen | [agent-memory.test.ts](../../apps/server/test/agent-memory.test.ts) | Praxisnachweis offen | Mit echtem Modell späteren Abruf über eine zweite Unterhaltung nachweisen. |
| [#635](https://github.com/elija-7580/Based/issues/635) KI-Zugriff je Seite oder Objekt festlegen | [mcp-rights.spec.ts](../../apps/web/e2e/mcp-rights.spec.ts) | Zielablauf unbelegt | Dieselbe gesperrte Seite in Suche, Kontext und Werkzeugzugriff prüfen. |
| [#636](https://github.com/elija-7580/Based/issues/636) Chat ohne Speichern | [conversation.test.ts](../../apps/web/src/chat/conversation.test.ts) | Zielablauf unbelegt | Aufbewahrung von Verlauf und Gedächtnis für das temporäre Gespräch klären. |
| [#638](https://github.com/elija-7580/Based/issues/638) Gedächtnis: täglich zusammenfassen und verdichten | [memory-import.test.ts](../../packages/brain/test/memory-import.test.ts) | Zielablauf unbelegt | Mehrere Erinnerungen verdichten und Quellen sowie Korrekturen erhalten. |
| [#651](https://github.com/elija-7580/Based/issues/651) Lokale Modelle: Auswahl für Transkription und schnellere Laufzeit | [whisper-transcriber.test.ts](../../packages/brain/test/whisper-transcriber.test.ts) | Teilnachweis | Lokale Transkriptionsmodelle nach Hardware, Laufzeit und Auswahl vergleichen. |
| [#676](https://github.com/elija-7580/Based/issues/676) Gedächtnis: aus Freigaben, Kommentaren und Rückmeldungen lernen | [decisions.test.ts](../../packages/brain/test/decisions.test.ts) | Teilnachweis | Korrektur aus einer Freigabe in einem späteren Vorschlag wiederfinden. |
| [#794](https://github.com/elija-7580/Based/issues/794) P1 · Bei automatischer Modellwahl Abo-Limits und nächste Verfügbarkeit berücksichtigen | [routine-quota.test.ts](../../apps/server/test/routine-quota.test.ts) | Teilstand | Ein ausdrücklich erlaubter Abowechsel zeigt Wartegrund und Prüfzeit. Ein Test trennt zwei Workspaces. Anbieterlimits an echten Konten und weitere Auftragsarten prüfen. |
| [#844](https://github.com/elija-7580/Based/issues/844) P1 · Modellfähigkeiten und Kostenschätzungen je Anbieter mit aktuellem Datenstand anzeigen | [modelCatalog.test.ts](../../apps/web/src/chat/modelCatalog.test.ts) | Teilstand | Die Modellauswahl zeigt Fähigkeiten, Limits und Kostengrundlage einschließlich Cache. Weitere Anbieterpreise und native Ansichten prüfen. |
| [#849](https://github.com/elija-7580/Based/issues/849) P2 · Zwei Modell- oder Promptvarianten mit denselben Prüffällen vergleichen | [chat-compare.spec.ts](../../apps/web/e2e/chat-compare.spec.ts) | Teilnachweis | Varianten mit denselben Fällen und festgelegten Qualitätskriterien vergleichen. |
| [#888](https://github.com/elija-7580/Based/issues/888) Experiment · Prime Agent / RLM: persistenter Agent-Kontext und überprüfbare Harness-Lernschritte | [agent-memory.test.ts](../../packages/brain/test/agent-memory.test.ts) | Zielablauf unbelegt | Dauerhaften Kontext mit kontrollierbaren Lernschritten an festen Beispielen bewerten. |

## Agenten und Teams

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#641](https://github.com/elija-7580/Based/issues/641) Chat zwischen Menschen im Team | [team.spec.ts](../../apps/web/e2e/team.spec.ts) | Zielablauf unbelegt | Menschlichen Teamchat vor der gezielten Agentenansprache aus #790 prüfen. |
| [#662](https://github.com/elija-7580/Based/issues/662) Orchestrierung: passende Agenten wählen und live zusehen | [squad-map.spec.ts](../../apps/web/e2e/squad-map.spec.ts) | Teilnachweis | Verteilung und Live-Karte gegen reale Zuständigkeiten der Squads vergleichen. |
| [#693](https://github.com/elija-7580/Based/issues/693) Agenten: Teilaufträge verteilen und Rückfragen und Ergebnisse an die Leitung zurückgeben | [agents-delegation.test.ts](../../packages/brain/test/agents-delegation.test.ts) | Teilstand | Übergaben, Antworten und Freigaben bleiben bei Wiederholung zusammen. (#746, #755, #862) Abbruch und verspätete Rückmeldung aus dem Kommentar prüfen. Bei zwei Leitungen darf nur das richtige Gespräch fortgesetzt werden. |
| [#698](https://github.com/elija-7580/Based/issues/698) Agents: Zuständigkeiten, laufende Arbeit und Konfiguration verständlich gliedern | [team.spec.ts](../../apps/web/e2e/team.spec.ts) | Teilnachweis | Leitung, laufende Arbeit und Konfiguration getrennt auffindbar machen. |
| [#706](https://github.com/elija-7580/Based/issues/706) Rückfragen in Home und Chat – verständliche Auswahl, eigene Antwort und sichtbares Ergebnis | [RequestEntry.test.tsx](../../apps/web/src/chat/RequestEntry.test.tsx) | Teilstand | Gemeinsame Antwortoptionen und Vorschau der offenen Frage sind integriert. (#744, #767) Mehrfachauswahl ausdrücklich absenden und nach verzögerter Rückmeldung prüfen, dass nur eine Antwort ankommt. |
| [#790](https://github.com/elija-7580/Based/issues/790) P1 · Im Teamchat einen Agenten gezielt ansprechen und im selben Thread weiterarbeiten | [team.spec.ts](../../apps/web/e2e/team.spec.ts) | Teilstand | Die Auswahl prüft die Agenten-ID auch bei gleichen Namen und prüft vor der Veröffentlichung erneut den Zugriff. Eigenständige Aufträge durch Mitglieder fehlen. |
| [#836](https://github.com/elija-7580/Based/issues/836) P1 · Main Agent zeigt Fortschritt und Rückfragen direkt an derselben Auftragskarte | [ProjectActivity.test.tsx](../../apps/web/src/chat/ProjectActivity.test.tsx) | Teilstand | Auftragskarten zeigen den Verlauf und sperren Entscheidungen bei ungeklärten externen Aktionen. Gleichzeitige Aufträge auf Mac und iPhone prüfen. |
| [#882](https://github.com/elija-7580/Based/issues/882) Experiment · Selbstorganisierende Projektagenten nach SMAT mit Orchestrator-Teams vergleichen | [squads.test.ts](../../packages/brain/test/squads.test.ts) | Zielablauf unbelegt | Projektteams unter denselben Aufgaben und Abnahmekriterien vergleichen. |
| [#917](https://github.com/elija-7580/Based/issues/917) P1 · „Mark complete“ darf keine geänderten Ergebnisse hinter einer identischen Vorschau abnehmen | [agents-delegation.test.ts](../../packages/brain/test/agents-delegation.test.ts) | Konkreter Befund | In beiden Datenformaten reproduziert. Geänderte Ausgaben hinter Zeichen 160 oder im vierten Ergebnis können trotz alter Abnahme zum Abschluss führen. Auch nach Rückfall auf manuelle Prüfung testen. |

## Pläne und Routinen

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#585](https://github.com/elija-7580/Based/issues/585) Eingehende Webhooks als Auslöser für Routinen | [routines.spec.ts](../../apps/web/e2e/routines.spec.ts) | Zielablauf unbelegt | Einen eingehenden Auslöser bis zur einmaligen Ausführung einer Routine verfolgen. |
| [#661](https://github.com/elija-7580/Based/issues/661) Factory: Aufträge laufen durch Agenten, Menschen geben frei | [agents-run-preview.spec.ts](../../apps/web/e2e/agents-run-preview.spec.ts) | Teilnachweis | Warteschlange bis zur menschlichen Abnahme testen. Nachweise unter #793 führen. |
| [#667](https://github.com/elija-7580/Based/issues/667) Automationen im Hintergrund dauerhaft verlässlich machen | [automation-soak.test.ts](../../apps/server/test/automation-soak.test.ts) | Praxisnachweis offen | 24 Stunden isoliert mit realer Uhr laufen lassen. Neustart und ausgefallene Quelle einschließen. |
| [#793](https://github.com/elija-7580/Based/issues/793) P1 · Pro Abnahmekriterium zeigen, was ein Agent tatsächlich geprüft hat | [AcceptanceChecks.test.tsx](../../apps/web/src/team/AcceptanceChecks.test.tsx) | Teilstand | Ein Rechteentzug blendet Belege auch im Verlauf aus. Eine neue Revision entwertet die Bestätigung bei identischem Text. Externe Versionen werden noch manuell geprüft. |
| [#795](https://github.com/elija-7580/Based/issues/795) P1 · Erfolgreichen Agentenplan als versionierten Projektablauf wiederverwenden | [workflows.test.ts](../../packages/brain/test/workflows.test.ts) | Geschlossen | Planvorschau, Zielprojekt, fehlende Skills, Zyklen, Versionswechsel während eines Laufs und feste Routinenbindung sind geprüft. Deaktivierte Fassungen verhindern neue Starts und lassen alte Pläne bestehen. Eine Routine verwendet nur kompatible Rechte. Abweichende Rechte erfordern einen Plan. |
| [#845](https://github.com/elija-7580/Based/issues/845) P2 · Projektabläufe im Plangraphen bearbeiten und gefahrlos mit Beispieldaten testen | [PlanGraphSteps.tsx](../../apps/web/src/tasks/PlanGraphSteps.tsx) | Teilnachweis | Parallele Schritte und fehlende Eingaben vor Aktivierung im Plangraph prüfen. |
| [#918](https://github.com/elija-7580/Based/issues/918) P1 · Projektpläne durch einen unabhängigen Agenten prüfen lassen und am Auftrag abnehmen | [workflows.test.ts](../../packages/brain/test/workflows.test.ts) | Teilnachweis | Der gespeicherte Ablauf übernimmt Rollen, die Schritte können aber dieselbe Agentenkennung erhalten. Eine unabhängige Prüfung und die menschliche Abnahme am Auftrag nachweisen. |
| [#919](https://github.com/elija-7580/Based/issues/919) P1 · Folgeschritte bei offener Prüfung sperren und Nacharbeit auf betroffene Planzweige begrenzen | [agent-graph.test.ts](../../packages/brain/test/agent-graph.test.ts) | Konkreter Befund | Ein negativer Prüftext mit Laufstatus done erlaubt Einplanung und direkte Übernahme. Bei ausdrücklich verlangter Prüfung beide Wege an das aktuelle Urteil binden und nur betroffene Zweige nacharbeiten. |

## Freigaben und Werkzeuge

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#581](https://github.com/elija-7580/Based/issues/581) Main Agent: Anmeldung der ChatGPT-App und neue MCP-Fassung | [mcp-modern.test.ts](../../apps/server/test/mcp-modern.test.ts) | Teilstand | Der Server unterstützt die ChatGPT-Anmeldung und die zusätzliche MCP-Fassung. (#574) Claude und ChatGPT mit echten Apps prüfen und den Stand des ausgehenden Based-Clients separat belegen. |
| [#634](https://github.com/elija-7580/Based/issues/634) Änderungen von Agenten nachvollziehen und begrenzen | [undoSteps.test.tsx](../../apps/web/src/chat/undoSteps.test.tsx) | Teilnachweis | Einen Lauf mit mehreren Änderungen nachvollziehen und vollständig zurücknehmen. |
| [#650](https://github.com/elija-7580/Based/issues/650) Agenten können alles, was Menschen in Based können | [agent-parity-matrix.md](../../docs/agent-parity-matrix.md) | Teilnachweis | Restpunkte der Agenten-Paritätsmatrix gegen verfügbare Werkzeuge nachführen. |
| [#695](https://github.com/elija-7580/Based/issues/695) Freigaben: wiederholte Rückfragen je Auftrag bündeln und Entscheidungen synchronisieren | [approval-sync.test.ts](../../apps/server/test/approval-sync.test.ts) | Teilstand | Identische Wiederholungen und offline getroffene Entscheidungen wurden berücksichtigt. (#756, #763, #784) Eine unveränderte und eine inhaltlich geänderte Anfrage nach Gerätewechsel vergleichen. Die Anzeige wiederholter Ablehnungen gehört zu #855. |
| [#730](https://github.com/elija-7580/Based/issues/730) P0 · Organisationsrichtlinien und sichere Agentenarbeit pro Workspace | [company-policy.test.ts](../../packages/brain/test/company-policy.test.ts) | Teilstand | Anbieter, Modelle und Monatsbudgets lassen sich verwalten. Überholte Antworten und Änderungen werden verworfen. Vererbte Regeln und sämtliche Ausführungswege in mehreren Organisationen prüfen. |
| [#847](https://github.com/elija-7580/Based/issues/847) P1 · Für einen Auftrag gezielt zwischen Based-Funktion, Browser und freigegebener Mac-App wählen | [agent-devices.test.ts](../../packages/brain/test/agent-devices.test.ts) | Teilstand | Die Ausführung prüft bestätigte Argumente, Konto, Gerät und Versuch. Die Mac-Freigabe bindet den Vordergrundprozess. Echter Mac-Test, ausgetauschtes Einzelfenster, Sprache und Auftragskarte fehlen. |
| [#855](https://github.com/elija-7580/Based/issues/855) P1 · Wiederholte abgelehnte Werkzeuganfragen eines Agenten erkennbar machen | [approval-history.test.ts](../../packages/brain/test/approval-history.test.ts) | Teilstand | Das Protokoll trennt bestätigte Richtlinienblockaden von manuellen Ablehnungen und erkennt wiederholte Übertragungen. Nachweisbare Zuordnung und Verlinkung von Unteraufträgen fehlen. |

## Browser und Rechner

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#582](https://github.com/elija-7580/Based/issues/582) Browser am Server für alle Agenten | [agent-browser.test.ts](../../apps/server/test/agent-browser.test.ts) | Teilstand | Der optionale Serverbrowser mit Chromium ist integriert. (#574) Den Docker-Dienst im vorgesehenen Profil starten und die Bedienung mit einer Testseite bestätigen. Automatischen Rückgriff bei leeren Seiten als Erweiterung behandeln. |
| [#637](https://github.com/elija-7580/Based/issues/637) Mac: auf Wunsch laufend mitlesen, was am Bildschirm wichtig ist | [desktop-control.md](../../docs/desktop-control.md) | Entscheidung offen | Vor einer Umsetzung Einwilligung, Pause und Löschfrist festlegen. |
| [#796](https://github.com/elija-7580/Based/issues/796) P2 · Neue Hintergrundaufträge gezielt auf geeignete eigene Rechner verteilen | [pinned-peer.test.ts](../../apps/server/test/pinned-peer.test.ts) | Geschlossen | Auf Branch geprüft · Zwei simulierte Peer-Server, drei Aufträge und zwei Plätze. Geprüft wurden unter anderem veraltete Meldungen, entzogener Zugriff, fehlendes Werkzeug, Abbruch, neue Aufträge aus dem Hauptchat und Wiederholung vor der ersten Zuteilung. Der Projekteditor bestand in Chromium und WebKit. Keine physische Rechnergruppe. Der Werkzeugtest prüft die ausführbare Datei, keine Anmeldung. Alle teilnehmenden Rechner müssen die Neuerung unterstützen. |

## Entwicklung

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#594](https://github.com/elija-7580/Based/issues/594) Coding-Agenten mit echten Anmeldungen am Mac prüfen | [agent-programs.test.ts](../../apps/server/test/agent-programs.test.ts) | Praxisnachweis offen | Je Programm eine echte Anmeldung und einen bestätigten Testauftrag dokumentieren. |
| [#595](https://github.com/elija-7580/Based/issues/595) Hintergrund-Agenten arbeiten im Code-Ordner des Projekts | [project-handoff.test.ts](../../apps/server/test/project-handoff.test.ts) | Geschlossen | Geschlossen. In beiden Datenformaten bestanden je 18 Fälle zur Sitzungsbindung und ein Übergabetest mit zehn Aufträgen, zwei gleichnamigen Projekten und zwei Neustarts. Der Testagent startete jeweils im korrekten Projektordner und durfte dort arbeiten. Ein geänderter Ordner wird neu geprüft. |
| [#616](https://github.com/elija-7580/Based/issues/616) Antigravity als Coding-Programm verbinden | [agent-programs.test.ts](../../apps/server/test/agent-programs.test.ts) | Teilstand | Die Anbindung von Antigravity über ACP ist integriert. (#566) Manage-Menü, installiertes und tatsächlich verbundenes Programm sowie Anmeldung und Gespräch am Mac prüfen. Gemeinsamen Gerätetest unter #594 festhalten. |
| [#663](https://github.com/elija-7580/Based/issues/663) Coding-Agenten vom Handy aus steuern | [phone-native-requests.spec.ts](../../apps/web/e2e/phone-native-requests.spec.ts) | Praxisnachweis offen | Einen Auftrag vom Handy starten, am Rechner verfolgen und mobil entscheiden. |
| [#696](https://github.com/elija-7580/Based/issues/696) Agentenwerkzeuge – CLI-Updates im Hintergrund prüfen und auf Wunsch installieren | [cli-checks.test.ts](../../apps/server/test/cli-checks.test.ts) | Teilstand | Manuelle und freiwillige tägliche Versionsprüfungen je Rechner sind integriert. (#758, #771) Installation separat abnehmen. Laufende Sitzungen schonen, Ablehnung und fehlendes Netz erklären und die installierte Version danach erneut prüfen. |
| [#697](https://github.com/elija-7580/Based/issues/697) Eigenen Coding-Bereich entfernen und Entwicklungsarbeit direkt im Projektchat ermöglichen | [coding.spec.ts](../../apps/web/e2e/coding.spec.ts) | Konkreter Befund | Alte Sitzungslinks, Terminal und Diffs nach Wechsel in den Projektchat prüfen. |
| [#797](https://github.com/elija-7580/Based/issues/797) P2 · Im Projektchat eine Stelle in der Vorschau markieren und gezielt ändern lassen | [PreviewNotes.test.tsx](../../apps/web/src/chat/PreviewNotes.test.tsx) | Teilnachweis | Zwei Vorschaukommentare an verschiedene Stellen binden und nach Änderung prüfen. |
| [#798](https://github.com/elija-7580/Based/issues/798) P2 · Eigene Live-Ansichten neben dem Projektchat anheften | [ProjectActivity.test.tsx](../../apps/web/src/chat/ProjectActivity.test.tsx) | Teilnachweis | Live-Ansicht im Projektchat speichern, neu öffnen und Daten aktualisieren. |
| [#799](https://github.com/elija-7580/Based/issues/799) P2 · Gemeinsam geplante Pull Requests vor dem Merge zusammen prüfen | [pull-combination.test.ts](../../apps/server/test/pull-combination.test.ts) | Geschlossen | Auf Branch geprüft · Temporäres Repository und simulierte GitHub-Antworten. Getestet wurden unter anderem gemeinsam fehlschlagende Änderungen, Konflikte, Abbruch und geänderte Basis. Für einen grünen Status braucht der Server die Commits lokal und ein ausdrücklich freigegebenes Prüfprogramm. Dessen Betreiber muss die Ausführung fremden Codes isolieren. Ohne Programm ist nur eine Konfliktprüfung möglich. Keine Live-Prüfung mit einem GitHub-Konto. |

## Messenger

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#640](https://github.com/elija-7580/Based/issues/640) Telegram und Slack anbinden | [connections.md](../../docs/connections.md) | Zielablauf unbelegt | Direktanbindungen von Telegram und Slack gegen den Vermittler aus #831 abgrenzen. |
| [#831](https://github.com/elija-7580/Based/issues/831) P1 · Beeper als optionale, zunächst nur lesende Nachrichtenquelle auf Mac und Server verbinden | [connections.md](../../docs/connections.md) | Teilstand | Der Abruf aktualisiert den geladenen Bereich und zeigt nach einer Unterbrechung einen neuen Verbindungsversuch. Kein dauerhafter Hintergrundabgleich. Echter Beeper-Zugang fehlt. |
| [#832](https://github.com/elija-7580/Based/issues/832) P1 · Beeper-Nachrichten gemeinsam mit Mail in Inbox und Suche anzeigen | [inbox-unified.test.ts](../../packages/brain/test/inbox-unified.test.ts) | Teilstand | Nach ausdrücklicher Freigabe durchsucht der Hauptchat lokal Nachrichten nach Datum, Person, Projekt und Inhalt. Geräteübergreifende Suche und freie Agentenabfragen fehlen. |
| [#833](https://github.com/elija-7580/Based/issues/833) P1 · Gelesene und gesendete Beeper-Nachrichten im Tagesbriefing berücksichtigen | [briefing-sources.test.ts](../../packages/brain/test/briefing-sources.test.ts) | Teilstand | Das lokale Briefing kann freigegebene Beeper-Gespräche auswerten. Automatische Bündelung mit E-Mail fehlt. |
| [#834](https://github.com/elija-7580/Based/issues/834) P1 · Beeper-Gespräche passenden Personen, Firmen und Projekten zuordnen | [mail-correspondents.test.ts](../../apps/server/test/mail-correspondents.test.ts) | Teilstand | Eine bestätigte Zuordnung ergänzt den privaten Kontaktverlauf um den ausgewählten Beitrag. Keine dauerhafte Zusammenführung über Geräte. |
| [#837](https://github.com/elija-7580/Based/issues/837) P1 · Main Agent durchsucht freigegebene Beeper-Chats und bereitet Antworten lokal vor | [search.test.ts](../../apps/web/src/chat/search.test.ts) | Teilstand | Bearbeitbare lokale Vorlagen erstellen Entwürfe für das ausgewählte Gespräch. Keine freien Modellantworten und kein geräteübergreifender Entwurf. |
| [#838](https://github.com/elija-7580/Based/issues/838) P2 · Selbst gehostete Messenger-Bridges als Alternative zur Beeper-API bewerten | [connections.md](../../docs/connections.md) | Zielablauf unbelegt | Betriebsaufwand der alternativen Bridges vor einer zweiten Integration vergleichen. |
| [#839](https://github.com/elija-7580/Based/issues/839) P2 · Beeper-Antwort nach einmaliger Freigabe an den geprüften Chat senden | [chat-mail-approval.spec.ts](../../apps/web/e2e/chat-mail-approval.spec.ts) | Zielablauf unbelegt | Erst nach #831 und #837 einmalige Freigabe an genau einen Empfänger prüfen. |
| [#846](https://github.com/elija-7580/Based/issues/846) P2 · LinkedIn-Beiträge aus Based vorbereiten und nach Freigabe über das eigene Profil veröffentlichen | [sharing.md](../../docs/sharing.md) | Zielablauf unbelegt | Entwurf und PDF-Vorschau vor einer separaten Veröffentlichung abnehmen. |

## Workspace und Organisation

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#598](https://github.com/elija-7580/Based/issues/598) Teams: automatische Kontosperre und weitere Firmenfunktionen | [company-login.test.ts](../../apps/server/test/company-login.test.ts) | Zielablauf unbelegt | Deaktiviertes Firmenkonto über die Mitgliedschaft bis zur Sperre verfolgen. |
| [#599](https://github.com/elija-7580/Based/issues/599) Firmen-Login, Sicherung und lange Läufe am echten System prüfen | [backups.test.ts](../../apps/server/test/backups.test.ts) | Praxisnachweis offen | Firmenanmeldung, Wiederherstellung und Langzeitlauf getrennt belegen. |
| [#726](https://github.com/elija-7580/Based/issues/726) Roadmap: Based vom persönlichen Workspace zur team- und enterprise-tauglichen Arbeitsplattform | [platforms.md](../../docs/platforms.md) | Teilstand | Die Planung ist von der persönlichen Nutzung getrennt. Der offene Entwurf ist kein Betriebsnachweis. (#740) Zuerst Identität #728, Rechte #729, Richtlinien #730 und persönliche Konten #731 klären. Dann CRM #727 und Ablauf #732 gemeinsam in #733 abnehmen. Einzelprüfungen in den jeweiligen Tickets führen. |
| [#728](https://github.com/elija-7580/Based/issues/728) P0 · Workspace- und Identitätsgrenzen für Private und Organisationen verbindlich machen | [accounts.spec.ts](../../apps/web/e2e/accounts.spec.ts) | Teilstand | Ein Offlineentwurf übersteht den Austausch der Organisation an derselben Serveradresse und einen Kontowechsel. Erst das ursprüngliche Konto überträgt ihn auf das zweite Gerät. Organisationsverzeichnis, Freigaben zwischen Workspaces und native Wechsel fehlen. |
| [#729](https://github.com/elija-7580/Based/issues/729) P0 · Organisationsrechte für CRM, Projekte, Dateien und Agenten konsistent durchsetzen | [members-given.test.ts](../../apps/server/test/members-given.test.ts) | Teilstand | Ein Auftrag und die Zuordnung zum Konto werden in derselben SQLite-Transaktion gespeichert. Verschachtelte Aufträge erben Widerrufe. Entfernen und Herabstufen stoppen laufende Arbeit. Bestandsläufe ohne Zuordnung, Team- und Feldrechte fehlen. Bereits ausgeführte externe Aktionen sind nicht rückgängig zu machen. |
| [#733](https://github.com/elija-7580/Based/issues/733) P1 · Business-Pilot-Gate: Mehrgerätebetrieb, Wiederherstellung und nachgewiesene Zuverlässigkeit | [two-devices.spec.ts](../../apps/web/e2e/two-devices.spec.ts) | Teilstand | Eine verschlüsselte Beta-Sicherung wurde mit SQLite, age, 33 Records und einem Anhang wiederhergestellt. Ohne Schlüssel blieb der aktuelle Stand erhalten. Echter Arbeitstag mit Mac, Web und iPhone samt Upgrade und erneuter Anmeldung fehlt. |
| [#736](https://github.com/elija-7580/Based/issues/736) P2 · Enterprise-Governance: Betriebsrollen, Audit, Retention und Offboarding | [audit-retention.test.ts](../../apps/server/test/audit-retention.test.ts) | Teilnachweis | Betriebsrollen und Audit nach dem Pilot aus #733 konkretisieren. |
| [#737](https://github.com/elija-7580/Based/issues/737) P1 · Progressive Einrichtung: Personal, Freelancer/Founder und Team | [first-days.spec.ts](../../apps/web/e2e/first-days.spec.ts) | Teilstand | Einrichtung, expliziter Fortschritt und (De-)Aktivieren von Bereichen sind im Web abgedeckt. Drei Rollen werden im lokalen Server getestet. Vollständiger Firmenablauf auf Mac und iPhone fehlt. |

## Kontoschutz

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#590](https://github.com/elija-7580/Based/issues/590) Passwort-Tresore und geschütztes Feld mit echten Konten prüfen | [vaults-real.test.ts](../../apps/server/test/vaults-real.test.ts) | Praxisnachweis offen | Für jeden noch offenen Tresor Abruf und gesperrtes Feld mit Testkonto prüfen. |
| [#853](https://github.com/elija-7580/Based/issues/853) P1 · Auffällige Serverzugriffe zu prüfbaren Hinweisen bündeln | [audit.test.ts](../../apps/server/test/audit.test.ts) | Geschlossen | Sperre und Fehlversuche mit anschließendem Erfolg haben getrennte Regeln. Testuhr, getrennte Bereiche, Wiederholung, SQLite-Neustart, Rollenentzug und Ausfall der Auswertung wurden geprüft. Zustellung und Werkzeugereignisse sind eigene Tickets. |
| [#854](https://github.com/elija-7580/Based/issues/854) P1 · Berechtigte Personen bei wichtigen Sicherheitshinweisen einmal benachrichtigen | [audit-retention.test.ts](../../apps/server/test/audit-retention.test.ts) | Teilstand | Zwei Fenster, erneute Verbindung, Widerruf und Fehler bei der Zustellung wurden getestet. Betriebssystemmeldungen mit echten Geräten abnehmen. |
| [#856](https://github.com/elija-7580/Based/issues/856) P2 · Optionalen, isolierten Honeypot als zusätzliche Warnquelle erproben | [server-guards.md](../../docs/quality/server-guards.md) | Entscheidung offen | Optionalen Betriebsversuch getrennt von der normalen Aktivitätsanzeige entscheiden. |
| [#857](https://github.com/elija-7580/Based/issues/857) P2 · Sicherheitshinweise im bestehenden Aktivitätsprotokoll prüfen und abschließen | [activity-log.spec.ts](../../apps/web/e2e/activity-log.spec.ts) | Teilnachweis | Hinweise im Aktivitätsprotokoll prüfen, zuordnen und abschließen. |

## Speicherung und Sync

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#578](https://github.com/elija-7580/Based/issues/578) Neue Geräte beim ersten Abgleich schneller starten | [first-pull.test.ts](../../apps/server/test/first-pull.test.ts) | Entscheidung | Schnellstart erst nach Vergleich mit dem vollständigen Erstabgleich bewerten. #569 ist Vorarbeit. |
| [#602](https://github.com/elija-7580/Based/issues/602) Gleichzeitiges Schreiben ohne Netz: ein Dokument je Seite und Gerät | [collab-text.test.ts](../../apps/server/test/collab-text.test.ts) | Teilstand | Der frühere Vorgänger #519 ist integriert. Die Diagnose für doppelte Zeichen wird unter #781 geführt. (#519, #781) Enter mitten im Wort und die letzten Eingaben bei Serverabbruch sind mit [same-time-edits.test.ts](../../apps/server/test/same-time-edits.test.ts) und [live-text-ack.test.ts](../../apps/server/test/live-text-ack.test.ts) belegt. Die Doppelzählung in zwei Fenstern nur in #781 untersuchen. |
| [#604](https://github.com/elija-7580/Based/issues/604) Abgleich: seltene Randfälle | [long-away.test.ts](../../apps/server/test/long-away.test.ts) | Teilnachweis | Belegt sind gelöschtes Wort nach Neustart ([live-text-ack.test.ts](../../apps/server/test/live-text-ack.test.ts)), gleichzeitige Optionen ([same-time-edits.test.ts](../../apps/server/test/same-time-edits.test.ts)), volle Platte am Gerät ([store-safety.test.ts](../../apps/web/src/worker/store-safety.test.ts)), Seiten ohne Text beim ersten Laden ([first-pull.test.ts](../../apps/server/test/first-pull.test.ts)) die leere Aufgabe mit nicht geladener Erwähnung ([draft-task.test.ts](../../apps/web/src/worker/draft-task.test.ts)), mehrere Fenster, deren Änderungen sich überholen oder in derselben Zelle widersprechen ([windows.test.ts](../../apps/web/src/worker/windows.test.ts); der gespeicherte Wert gilt; eine einzelne Eingabe liegt danach auf einer eigenen Seite „Recovered“ dieses Fensters, alles andere, etwa Rückgängig, mehrere Blöcke oder Dateien, bleibt im Fenster, und der Hinweis rät zum Kopieren), und Rückgängig, wenn ein anderes Fenster denselben Block geändert hat ([undo-merge.test.ts](../../packages/core/test/undo-merge.test.ts)). Offen bleibt die Last vieler Geräte. Grenze: Endet die App hart, solange die Platte voll ist, fehlen die wartenden Eingaben. Ersetzten Seitentext nach einem abgebrochenen Abgleich unter #958 und Doppelzeichen unter #781 führen. |
| [#670](https://github.com/elija-7580/Based/issues/670) Abgleich Ende zu Ende verschlüsselt und Hosting in der EU | [sync-protocol.md](../../docs/sync-protocol.md) | Entscheidung offen | Anforderungen an EU-Betrieb und serverseitige Agenten vor Produktentscheidung dokumentieren. |
| [#672](https://github.com/elija-7580/Based/issues/672) Based unter schlechten Bedingungen: Korrekturen auf main bringen | [collab-full-disk.test.ts](../../apps/server/test/collab-full-disk.test.ts) | Teilstand | Die Änderungen sind auf main und in Update 19 enthalten. Der frühere Merge-Auftrag ist erledigt. (#519, #617) Für die betreffende Auslieferung die Reihenfolge Server vor Apps anhand der Versionsstände belegen. Die Mac-Abnahme gehört zu #617. |
| [#781](https://github.com/elija-7580/Based/issues/781) Seitensynchronisation kann einzelne Zeichen bei zwei Fenstern und Netzunterbrechungen verdoppeln | [live-text-ack.test.ts](../../apps/server/test/live-text-ack.test.ts), [live-text-soak.test.ts](../../apps/web/src/worker/live-text-soak.test.ts) | Teilstand | Drei Ursachen belegt und behoben: Beim Zusammenführen galt ein zu alter Stand als gemeinsamer, nach einem Serverneustart wegen zweier Leerzeichen neben dem Zeichen und nach einem Netzabbruch, wenn jemand einen Teil des Gesendeten gelöscht hatte. Außerdem setzte der Worker schon gesendete Änderungen ein zweites Mal in den Echtzeit-Text ein ([apart.test.ts](../../apps/web/src/worker/apart.test.ts)). Absichtlich Wiederholtes bleibt. Die ursprünglichen CI-Abläufe lassen sich ohne deren Traces keiner davon sicher zuordnen. |
| [#978](https://github.com/elija-7580/Based/issues/978) „Reload“ im Speicherhinweis lädt neu, ohne offene Eingaben zu sichern oder nachzufragen | [StorageAlert.tsx](../../apps/web/src/shell/StorageAlert.tsx) | Befund im Code | Gemeinsamen Weg zum Neuladen mit `confirmLeave`, `client.settled()` und `onlyHere()` bauen. Den Ablauf in der Mac-App nachstellen. |

## Mac und CLI

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#606](https://github.com/elija-7580/Based/issues/606) Mac-App nach dem nächsten Bau am echten Mac prüfen | [mac-review.spec.ts](../../apps/web/e2e/mac-review.spec.ts) | Praxisnachweis offen | Druck, Systemdialoge und lokale Integrationen am gebauten Mac-Client nachweisen. |
| [#608](https://github.com/elija-7580/Based/issues/608) Einstellungen: sichtbare Backticks im Text zum Terminal-Befehl | [LocalServerSection.tsx](../../apps/web/src/desktop/LocalServerSection.tsx) | Konkreter Befund | Backticks sind in LocalServerSection.tsx vorhanden. Gerenderte Beschreibung prüfen. |
| [#617](https://github.com/elija-7580/Based/issues/617) Based Notes 1.0.0 veröffentlichen | [desktop.md](../../docs/desktop.md) | Entscheidung | 1.0.0 wurde veröffentlicht. Neuere App-Builds sind für interne Verteilung vorgesehen. (#891, #892) Die verbleibende Mac-Abnahme am passenden Build durchführen. Öffentliche Downloads bleiben eine eigene Entscheidung. |
| [#625](https://github.com/elija-7580/Based/issues/625) Chat öffnet nach dem Schließen der Einstellungen manchmal nicht mit ⌘J | [server-model.spec.ts](../../apps/web/e2e/server-model.spec.ts) | Teilnachweis | Esc und unmittelbar danach ⌘J in beiden Browsern wiederholen. |
| [#649](https://github.com/elija-7580/Based/issues/649) Based für Windows und Linux | [platforms.md](../../docs/platforms.md) | Praxisnachweis offen | Pakete für beide Systeme bauen und Installation sowie Update prüfen. |

## iPhone und iPad

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#609](https://github.com/elija-7580/Based/issues/609) iPhone: kleine Fehler bei Video, HTML-Titel, Aufnahme und Kalender | [BasedUITests.swift](../../apps/mobile/ios/UITests/BasedUITests.swift) | Geschlossen | Praxisnachweis offen · Alle fünf Punkte behoben und im iPhone-Simulator oder mit Unit-Tests geprüft (testThings, testCalendarTapThenSwipe). Aufnahme und Besprechung am echten iPhone nachprüfen. |
| [#610](https://github.com/elija-7580/Based/issues/610) iPhone und iPad: vierte Testrunde und Prüfung am echten Gerät | [BasedUITests.swift](../../apps/mobile/ios/UITests/BasedUITests.swift) | Praxisnachweis offen | Entwürfe und Gerätewechsel am iPhone und iPad prüfen. Safari-Fall aus #718 mitnehmen. |
| [#611](https://github.com/elija-7580/Based/issues/611) iPhone: was noch im Web oder gar nicht vorhanden ist | [mobile.md](../../docs/mobile.md) | Teilnachweis | Native Lücken einzeln gegen mobile Webansicht und verfügbare Konten prüfen. |
| [#612](https://github.com/elija-7580/Based/issues/612) iPhone: drei Entscheidungen zur Bedienung | [phone-native-table.spec.ts](../../apps/web/e2e/phone-native-table.spec.ts) | Entscheidung | Drei Bedienentscheidungen inklusive Tabellenbearbeitung festhalten. |
| [#618](https://github.com/elija-7580/Based/issues/618) iPhone-App in den App Store bringen | [mobile.md](../../docs/mobile.md) | Entscheidung | Freigabe und App-Store-Voraussetzungen separat von TestFlight nachweisen. |
| [#620](https://github.com/elija-7580/Based/issues/620) Push-Mitteilungen auf iPhone und Android | [mobile.md](../../docs/mobile.md) | Praxisnachweis offen | Zustellung einer Rückfrage auf beiden Plattformen bei geschlossener App belegen. |
| [#680](https://github.com/elija-7580/Based/issues/680) iPad: Chat und Seitenfenster verdecken das Schließen, weitere Fehler | [ipad-touch.spec.ts](../../apps/web/e2e/ipad-touch.spec.ts) | Geschlossen | Praxisnachweis offen · Alle vier Punkte im iPad-Simulator behoben (testPadOverlays). Am echten iPad mit Tastatur nachprüfen. |
| [#681](https://github.com/elija-7580/Based/issues/681) iPhone SE mit größter Schrift: abgeschnittene und verdeckte Texte | [BasedUITests.swift](../../apps/mobile/ios/UITests/BasedUITests.swift) | Praxisnachweis offen | Monatsname, untere Knöpfe, Stiftmenü und erster Start behoben und am iPhone SE im Simulator geprüft (testLargest, testAFirstStartLargest, testCalendarLongMonth, testPaste). VoiceOver und Tippflächen am echten Gerät nachprüfen. |

## Android

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#613](https://github.com/elija-7580/Based/issues/613) Android-Chat: Stop und angefangene Eingaben | [DraftsTest.kt](../../apps/android/app/src/test/java/com/friedrichulrich/based/DraftsTest.kt) | Teilnachweis | Zwei Läufe stoppen und angefangene Tastatureingabe bei Wechsel prüfen. |
| [#619](https://github.com/elija-7580/Based/issues/619) Android-App fertigstellen | [README.md](../../apps/android/README.md) | Praxisnachweis offen | Gerät (Gboard, Samsung-Tastatur, QR, zwei Geräte), Signaturschlüssel und Store offen. Ältere Android-Stufen (`api` im Workflow `android`) belegen nur den Hinweis auf die zu alte WebView, auch 34-ext12. Der Arbeitsbereich unter Android 12 bis 14 mit aktueller WebView braucht ein Gerät. |
| [#626](https://github.com/elija-7580/Based/issues/626) Android: Sprachnotiz nimmt manchmal nicht auf und nennt keinen Grund | [BasedUITest.kt](../../apps/android/app/src/androidTest/java/com/friedrichulrich/based/BasedUITest.kt) | Praxisnachweis offen | Aufnahme im Emulator und am Gerät mit erlaubtem und verweigertem Mikrofon prüfen. |
| [#682](https://github.com/elija-7580/Based/issues/682) Android: Datenbank umbenennen, /table und Anzeige bei 200 % Schrift | [BasedUITest.kt](../../apps/android/app/src/androidTest/java/com/friedrichulrich/based/BasedUITest.kt) | Praxisnachweis offen | Wochenbeginn, Vorlesetext, 200 Prozent Schrift und die Tippflächen der gemessenen Ansichten sind abgedeckt. Umbenennen und /table sind abgedeckt. Am Gerät mit TalkBack wiederholen. |

## Watch und Widgets

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#621](https://github.com/elija-7580/Based/issues/621) Apple Watch: Gerätetest und Arbeiten ohne Verbindung | [WatchCaptureTransferTests.swift](../../apps/watch/Tests/WatchCaptureTests/WatchCaptureTransferTests.swift) | Praxisnachweis offen | Offline-Aufnahme und spätere Übergabe an ein echtes iPhone prüfen. |
| [#646](https://github.com/elija-7580/Based/issues/646) Widgets für Mac und Handy | [watch.md](../../docs/watch.md) | Praxisnachweis offen | Gespeicherte Ansicht auf Mac und Handy anzeigen und zum richtigen Original springen. |

## Einstellungen und Bedienbarkeit

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#596](https://github.com/elija-7580/Based/issues/596) Oberfläche: verbleibende alte Menüs und Flächen umstellen | [one-menu.spec.ts](../../apps/web/e2e/one-menu.spec.ts) | Konkreter Befund | Verbliebene Sondermenüs mit der Komponentenliste aus #653 abgleichen. |
| [#605](https://github.com/elija-7580/Based/issues/605) Bedienung bei langsamem Netz und großer Schrift | [bad-connection.spec.ts](../../apps/web/e2e/bad-connection.spec.ts) | Praxisnachweis offen | Langsames Netz und große Schrift zusammen prüfen. Native Fälle unter #681 und #682. |
| [#653](https://github.com/elija-7580/Based/issues/653) Oberfläche: einheitliche Bausteine, Bewegungen und Feinschliff | [elements.md](../../docs/design/elements.md) | Teilnachweis | Gemeinsame Komponenten erfassen. Menüs unter #596, Bewegung unter #850 prüfen. |
| [#850](https://github.com/elija-7580/Based/issues/850) P1 · Elf Mikroanimationen für Based vereinheitlichen, beginnend mit dem Chat-Diktat | [motion.spec.ts](../../apps/web/e2e/motion.spec.ts) | Teilstand | Der Bewegungstest unterscheidet ein statisches unsichtbares Pseudoelement von echter Bewegung. Tastaturwechsel und Abbruch einer Tab-Verschiebung wurden geprüft. Aufgabenverschiebung, Rückgängig und vollständige Bildvergleiche fehlen. |
| [#859](https://github.com/elija-7580/Based/issues/859) P1 · Visuelle Prüfung für UI-PRs mit neun UX-Perspektiven und Nachprüfung einführen | [SKILL.md](../../.claude/skills/based-ux-review/SKILL.md) | Teilstand | Die Nachprüfung dokumentiert die Messung der reduzierten Bewegung und die Kontrollfälle. Visueller Vorher-Nachher-Vergleich für einen echten UI-PR und reale Geräte bleiben offen. |
| [#895](https://github.com/elija-7580/Based/issues/895) Feinschliff · Feel & Mechanics und Browserabnahme | [Mail](../../apps/web/e2e/mail.spec.ts) · [Layout](../../apps/web/e2e/polish.spec.ts) · [Demo](../../apps/web/e2e/native-feel.spec.ts) | Geschlossen | Teilnachweis · 01.01.2027 · Alle 16 ursprünglichen Fehler in Chromium und WebKit behoben. Von 680 Fällen bestanden 665 im Lauf und der Home-Test im Nachlauf. 14 übersprungen. Die sieben Demo-Module wurden separat in beiden Browsern geprüft. |

## Betrieb und Qualität

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#607](https://github.com/elija-7580/Based/issues/607) Sehr große Seiten: Tippen und Bewegen beschleunigen | [select-all.spec.ts](../../apps/web/e2e/select-all.spec.ts) | Teilstand | Die Dokumentreihenfolge bei großen Auswahlen und der native Start wurden optimiert. (#876, #881) Tippen, Auswahl und Verschieben auf derselben Seite mit 5.000 Blöcken messen. Startzeit separat ausweisen. Allgemeine Bremsen unter #628 führen. |
| [#623](https://github.com/elija-7580/Based/issues/623) KI-Tester: zweiter Durchgang durch die ganze App | [BasedUITests.swift](../../apps/mobile/ios/UITests/BasedUITests.swift) | Geschlossen | Durchgang beendet. Die Befunde liegen in #680, #681 und #682. |
| [#627](https://github.com/elija-7580/Based/issues/627) Tests: übersprungene und wackelige Prüfungen | [check-in.spec.ts](../../apps/web/e2e/check-in.spec.ts) | Teilstand | Zusätzlicher Befund auf macOS. In WebKit scheiterten bei zwei gemeinsamen Läufen der dunkle Fall am fehlenden Angebot und der Einstellungsfall am bereits aktiven Schalter. Beide liefen jeweils einzeln auf einem neuen Port grün. Chromium bestand gemeinsam. (apps/web/e2e/check-in.spec.ts:37 und :73) Testisolation des persistenten Kontexts und Startzustand pro Fall vergleichen. Erst danach über einen Produktfehler in #579 entscheiden. Die bisher genannten übersprungenen Tests bleiben separat offen. |
| [#628](https://github.com/elija-7580/Based/issues/628) Tempo: übrige Bremsen beseitigen | [scale-perf.spec.ts](../../apps/web/e2e/scale-perf.spec.ts) | Teilnachweis | Große Seiten unter #607 messen, hier lange Sitzungen und übrige Engpässe vergleichen. |
| [#647](https://github.com/elija-7580/Based/issues/647) „Was ist neu“ in der App | [releases](../../docs/releases) | Zielablauf unbelegt | Versionshinweise einmal je Update zeigen und später wiederfinden. |
| [#668](https://github.com/elija-7580/Based/issues/668) Bezahlter Server für Privatnutzer | [server.md](../../docs/server.md) | Entscheidung offen | Umfang und Preis vor dem Betrieb eines bezahlten Angebots entscheiden. |
| [#671](https://github.com/elija-7580/Based/issues/671) Mac-App und Web: rund 500 Korrekturen auf main bringen | [mac-round-3.spec.ts](../../apps/web/e2e/mac-round-3.spec.ts) | Geschlossen | Korrekturen aus #552 integriert. Geräteabnahme unter #606. |
| [#673](https://github.com/elija-7580/Based/issues/673) Neues aus Update 17 und 18 an echten Geräten prüfen | [mac-access.spec.ts](../../apps/web/e2e/mac-access.spec.ts) | Praxisnachweis offen | Prüfliste aus Update 17 und 18 mit dem aktuellen Gerätelauf abgleichen. |
| [#678](https://github.com/elija-7580/Based/issues/678) Alte Pull Requests aufräumen | [ci.yml](../../.github/workflows/ci.yml) | Geschlossen | Konkreter Befund · Die noch offenen Alt-PRs gegen main vergleichen. Keine fremden Zweige löschen. |
| [#901](https://github.com/elija-7580/Based/issues/901) Self-Hosting · Geführte Ersteinrichtung über einen einmaligen Setup-Link | [Server-Release](../../deploy/release/README.md) | Zielablauf unbelegt | Frische Compose-Instanz bis zur ersten Geräteverbindung prüfen. |

## Website

| Issue | Prüfpfad | Stand | Nächster Schritt oder Ergebnis |
|---|---|---|---|
| [#659](https://github.com/elija-7580/Based/issues/659) Unterstützer von GitHub Sponsors automatisch übernehmen | [FUNDING.yml](../../.github/FUNDING.yml) | Zielablauf unbelegt | Änderungen der Unterstützerliste ohne manuelle Pflege nachvollziehen. |
| [#669](https://github.com/elija-7580/Based/issues/669) Website und Auffindbarkeit weiterführen | [website-claims.md](../../docs/website-claims.md) | Praxisnachweis offen | Suchwirkung Mitte Januar auswerten. Wiederkehrende Daten unter #858 führen. |
| [#852](https://github.com/elija-7580/Based/issues/852) P2 · Website-Hero mit interaktiver Demo von der Mail bis zur Freigabe | [site.test.mjs](../../apps/website/test/site.test.mjs) | Zielablauf unbelegt | Die erste Handlung der Demo auf Telefon und Desktop prüfen. Review unter #859. |
| [#858](https://github.com/elija-7580/Based/issues/858) P2 · Website mit wöchentlichen Search-Console-Daten verbessern und gezielte Ratgeber ausbauen | [site.test.mjs](../../apps/website/test/site.test.mjs) | Praxisnachweis offen | Wöchentlichen Suchbericht und konkrete Änderungen mit #669 abgleichen. |
| [#894](https://github.com/elija-7580/Based/issues/894) Evaluate Cloudflare Search for Agents on basednotes.app public website only | [site.test.mjs](../../apps/website/test/site.test.mjs) | Entscheidung offen | Nur öffentliche Website-Inhalte als möglichen Suchbestand bewerten. |
