# Was Based kann

[Vierte Abnahme](abnahme-4-2027-01-01.md) · [Dritte Runde der fünf P0-Issues](p0-runde-3-2027-01-01.md) · [Zweite Abnahme der fünf P0- und 39 P1-Issues](restabnahme-2027-01-01.md) · [Erste Runde](prioritaeten-2027-01-01.md) · Entwicklungsbranch, noch nicht ausgeliefert.

[Arbeitsliste je Issue](backlog.md) · [Prüfprotokoll und Pflege](pflege.md) · [Plattformen](../platforms.md) · [Architektur](../architecture/README.md)

[Änderungen vom 01.01.2027](umsetzung-2027-01-01.md) · Ausgangsstand 31.12.2026 auf [adbe7224c](https://github.com/elija-7580/Based/tree/adbe7224c992ecf35f92559a6cbdd26966da8921). Die Beschreibungen nennen vorhandene Wege und ihre Grenzen. Ein Link auf eine Testsuite zeigt, wo man nachprüfen kann. Ausführung und Ergebnis stehen im Prüfprotokoll. Beta, interne Builds, Berechtigungen und verbundene Dienste bestimmen, was sichtbar ist.

Wer etwa wissen will, ob Based Formeln unterstützt, findet unter **Seiten** den Editor und den Offline-Test. Für eine Mailzusage führen **Mail**, **Briefing** und **Eingang** zu verschiedenen Teilen desselben Ablaufs. Die Arbeitsliste nennt je Ticket genau einen zuständigen Bereich.

## Schnellzugriff

- [Editor und Import](../editor-parity.md) · [Datenformate](../data-format.md) · [Freigaben](../sharing.md)
- [Agenten](../main-agent.md) · [Werkzeugabdeckung](../agent-parity-matrix.md) · [MCP](../mcp-capabilities.md)
- [Mail](../mail.md) · [Kalender](../calendar.md) · [Kontakte](../contact-sync.md) · [Drive](../drive.md)
- [Mac](../desktop.md) · [CLI](../../apps/cli/src/main.ts) · [iOS](../mobile.md) · [Android](../../apps/android/README.md) · [Watch](../watch.md)
- [Sync](../sync-integrity.md) · [Server](../server.md) · [Automationen](../architecture/automation-reliability.md)

## Start und Navigation

Entwicklungsbranch · In der Seitenleiste ist die offene Seite nur an einer Stelle gefüllt, Überfahren ist leiser als Auswahl. Der Abgleich meldet sich am Fuß nur bei Abweichung oder laufender Übertragung. [Code](../../apps/web/src/components/workspace.css) · [Prüfung](../../apps/web/e2e/sidebar-look.spec.ts)

Entwicklungsbranch · Das Workspace-Menü im Web wechselt zwischen drei lokalen Speicherplätzen. [Wechseltest](../../apps/web/e2e/workspace-slots.spec.ts)

Beim Start einen Workspace wählen, erste Schritte durchgehen, Seiten anheften und über Verlauf, Tabs, Tastatur oder geteilte Ansicht wieder öffnen.

Einstieg und Belege · [shell](../../apps/web/src/shell) · [navigation-work.spec.ts](../../apps/web/e2e/navigation-work.spec.ts) · [sidebar-steady.spec.ts](../../apps/web/e2e/sidebar-steady.spec.ts) · [split.spec.ts](../../apps/web/e2e/split.spec.ts) · [first-days.spec.ts](../../apps/web/e2e/first-days.spec.ts) · [welcome.spec.ts](../../apps/web/e2e/welcome.spec.ts) · [tabs.spec.ts](../../apps/web/e2e/tabs.spec.ts)

Tickets · [#624](https://github.com/elija-7580/Based/issues/624) · [#664](https://github.com/elija-7580/Based/issues/664) · [#688](https://github.com/elija-7580/Based/issues/688) · [#689](https://github.com/elija-7580/Based/issues/689) · [#699](https://github.com/elija-7580/Based/issues/699) · [#700](https://github.com/elija-7580/Based/issues/700) · [#718](https://github.com/elija-7580/Based/issues/718)

## Home

Entwicklungsbranch · Am Rechner öffnet Home die Tagesansicht. Needs you enthält neben Entscheidungen auch Mailentwürfe zur Durchsicht und gescheiterte Läufe, Fertiges des letzten Tages ist einen Klick entfernt. Wer die klassische Ansicht eingerichtet hat, behält sie. Wer die Tagesansicht früher ohne weitere Anpassung ausgeschaltet hat, sieht sie wieder und wählt unter Layout options neu. [Code](../../apps/web/src/home/dailyHome.ts) · [Prüfung](../../apps/web/e2e/daily-home.spec.ts)

Tagesansicht, klassische Ansicht oder eigene Startseite wählen. Aufgaben, offene Kästchen, Termine, Projektergebnisse und Entscheidungen öffnen. Rückfragen zurückstellen oder wiederherstellen.

Einstieg und Belege · [home](../../apps/web/src/home) · [daily-home.spec.ts](../../apps/web/e2e/daily-home.spec.ts) · [home-start.spec.ts](../../apps/web/e2e/home-start.spec.ts) · [home-tasks-acceptance.spec.ts](../../apps/web/e2e/home-tasks-acceptance.spec.ts) · [home-results.spec.ts](../../apps/web/e2e/home-results.spec.ts)

Tickets · [#643](https://github.com/elija-7580/Based/issues/643) · [#656](https://github.com/elija-7580/Based/issues/656) · [#702](https://github.com/elija-7580/Based/issues/702) · [#705](https://github.com/elija-7580/Based/issues/705) · [#707](https://github.com/elija-7580/Based/issues/707) · [#709](https://github.com/elija-7580/Based/issues/709) · [#819](https://github.com/elija-7580/Based/issues/819) · [#821](https://github.com/elija-7580/Based/issues/821)

## Eingang und Erfassung

Entwicklungsbranch · Gescheiterte Läufe mit gleichem Grund stehen als eine Zeile, Retry all startet alle erneut. Freigaben tragen den Namen ihrer Aufgabe. [Code](../../apps/web/src/inbox/FailedTasks.tsx) · [Prüfung](../../apps/web/src/inbox/inboxActions.test.tsx)

Schnellnotizen und Ideen aufnehmen. Persönlich relevante Einträge in For you sichten, unter Alle die übrigen Meldungen prüfen und zum Ursprung springen.

Webseiten mit der Browser-Erweiterung sichern: Auswahl, Artikel oder ganze Seite in den Eingang, unter eine Seite oder als Datenbankzeile. Braucht einen Based-Server und ein MCP-Token mit wenigen Befehlen. In Chromium geprüft, in Safari nur umgewandelt, in keinem Store. Bilder bleiben Links, Text endet nach 200.000 Zeichen mit Hinweis. [Code](../../apps/clipper) · [Prüfung](../../apps/web/e2e/clipper.spec.ts) · [Ablegen und fremde Inhalte](../../apps/server/test/clipper.test.ts)

Einstieg und Belege · [inbox](../../apps/web/src/inbox) · [inbox.spec.ts](../../apps/web/e2e/inbox.spec.ts) · [idea-window.spec.ts](../../apps/web/e2e/idea-window.spec.ts) · [idea-filing-entry.spec.ts](../../apps/web/e2e/idea-filing-entry.spec.ts) · [phone-capture.spec.ts](../../apps/web/e2e/phone-capture.spec.ts)

Tickets · [#563](https://github.com/elija-7580/Based/issues/563) · [#591](https://github.com/elija-7580/Based/issues/591) · [#597](https://github.com/elija-7580/Based/issues/597) · [#658](https://github.com/elija-7580/Based/issues/658) · [#694](https://github.com/elija-7580/Based/issues/694) · [#792](https://github.com/elija-7580/Based/issues/792) · [#848](https://github.com/elija-7580/Based/issues/848)

## Seiten

Blöcke schreiben, verschieben und verlinken, Tabellen, Code, Diagramme, Formeln und Medien einbetten. Ältere Seitenstände wiederherstellen.

Eine einfache Tabelle wird über das Blockmenü mit „Turn into database“ an derselben Stelle zur Datenbank: die erste Spalte ist der Titel der Zeile, jede weitere eine Textspalte mit Formatierung, Links und Erwähnungen. Leere Zellen und Zeilen bleiben, doppelte und fehlende Spaltennamen werden eindeutig. Ein Undo holt die Tabelle zurück. Spaltentypen werden nicht erraten. Links und Erwähnungen aus der ersten Spalte stehen im Inhalt der Zeile, weil ein Titel nur Text zeigt. Geprüft im Browser, auf Mac und Telefon nicht am Gerät. [Code](../../packages/core/src/editor/commands/table-database.ts) · [Prüfung](../../packages/core/test/table-to-database.test.ts)

Antwortet die Seitensuche hinter „@“ oder „[[“ nicht, sagt es das Menü und bietet „Retry“ an, mit Maus, Pfeiltasten und Enter, auch in Tabellenzellen. Datum, Personen und andere Dinge bleiben wählbar, „New page“ fehlt so lange, damit keine Seite doppelt entsteht. Scheitert auch der neue Versuch, rät der Hinweis, Offenes zu sichern und Based neu zu laden. Im Browser geprüft, am Telefon nur die Zeile „Tap to try again“ im Unit-Test. [Code](../../packages/editor/src/blocks/mentions.ts) · [Prüfung](../../apps/web/e2e/object-mention.spec.ts) · [Telefon](../../apps/web/src/mobile/pageText.test.ts)

Einstieg und Belege · [blocks](../../packages/editor/src/blocks) · [block-editor.spec.ts](../../apps/web/e2e/block-editor.spec.ts) · [block-drag.spec.ts](../../apps/web/e2e/block-drag.spec.ts) · [simple-table.spec.ts](../../apps/web/e2e/simple-table.spec.ts) · [history-katex.spec.ts](../../apps/web/e2e/history-katex.spec.ts) · [page-cover.spec.ts](../../apps/web/e2e/page-cover.spec.ts) · [editor-mermaid.spec.ts](../../apps/web/e2e/editor-mermaid.spec.ts)

Tickets · [#642](https://github.com/elija-7580/Based/issues/642) · [#657](https://github.com/elija-7580/Based/issues/657) · [#677](https://github.com/elija-7580/Based/issues/677)

## Zusammenarbeit

Entwicklungsbranch · Drei lokale Server mit identischen Seitentiteln liefern bei der MCP-Suche jeweils die eigene Seiten-ID. Fremde Workspace-Kennungen werden bei MCP, Sync, Anhängen, Verbindungen und Agentenregeln abgewiesen. Ein Gast kann nur mit der passenden Mitgliedskennung synchronisieren, wenn er diese mitsendet. [Code](../../apps/server/src/app.ts) · [Prüfung](../../apps/server/test/workspace-boundaries.test.ts)

Seiten per Link zum Lesen, Kommentieren oder Bearbeiten freigeben. Textstellen diskutieren, gemeinsam schreiben, Rechte ändern und Links widerrufen.

Einstieg und Belege · [share.ts](../../apps/server/src/share.ts) · [guest.spec.ts](../../apps/web/e2e/guest.spec.ts) · [gast-abnahme.spec.ts](../../apps/web/e2e/gast-abnahme.spec.ts) · [page-comments.spec.ts](../../apps/web/e2e/page-comments.spec.ts) · [block-editor-collab.spec.ts](../../apps/web/e2e/block-editor-collab.spec.ts) · [sharing.spec.ts](../../apps/web/e2e/sharing.spec.ts)

Tickets · [#603](https://github.com/elija-7580/Based/issues/603) · [#665](https://github.com/elija-7580/Based/issues/665)

## Datenbanken

Einträge, Eigenschaften, Relationen und Rollups bearbeiten. Ansichten sortieren, filtern, gruppieren und in Seiten einbetten.
Unterzeilen einer Tabelle stehen eingerückt unter ihrer Oberzeile (Schalter „Show sub-items“, „Add sub-item“ im Zeilenmenü, ⌥→ und ⌥←).
Eine gruppierte Tabelle teilt ihre Gruppen mit „Sub-group by“ weiter auf, ein Board mit „Swimlanes“.
Was eingeklappt ist, fällt aus der Auswahl. Ober- und Unterzeile zusammen kopiert ergeben ein eigenes Paar.
Unterzeilen und Untergruppen gelten für Tabellen am Rechner und im Web, im Browser am Telefon erst mit „Show as table“. Board, Liste und Galerie zeigen dieselben Zeilen flach,
ebenso die iPhone-App, auch mit „Show as table“. Die Schalter fehlen dort.
Schalten zwei Geräte gleichzeitig ein, entsteht ein Spaltenpaar. Nimmt eines es danach zurück, fehlt es auch dem anderen; kannte nur eines ein früher gelöschtes Paar, können zwei entstehen (#959).

Einstieg und Belege · [database-ui](../../packages/database-ui) · [database-views.spec.ts](../../apps/web/e2e/database-views.spec.ts) · [database-relations.spec.ts](../../apps/web/e2e/database-relations.spec.ts) · [sub-items.spec.ts](../../apps/web/e2e/sub-items.spec.ts) · [sub-groups.spec.ts](../../apps/web/e2e/sub-groups.spec.ts) · [database-inline.spec.ts](../../apps/web/e2e/database-inline.spec.ts) · [database-columns.spec.ts](../../apps/web/e2e/database-columns.spec.ts) · [database-order.spec.ts](../../apps/web/e2e/database-order.spec.ts) · [property-records.spec.ts](../../apps/web/e2e/property-records.spec.ts)

Tickets · [#644](https://github.com/elija-7580/Based/issues/644) · [#645](https://github.com/elija-7580/Based/issues/645) · [#666](https://github.com/elija-7580/Based/issues/666) · [#980](https://github.com/elija-7580/Based/issues/980) · [#959](https://github.com/elija-7580/Based/issues/959) · [#902](https://github.com/elija-7580/Based/issues/902)

## Formulare und Vorlagen

Formulare als Link bereitstellen, Antworten erfassen und Vorlagen auswählen, anwenden und als Datei weitergeben.

Einstieg und Belege · [form-page.ts](../../apps/server/src/form-page.ts) · [form-link.spec.ts](../../apps/web/e2e/form-link.spec.ts) · [inline-forms.spec.ts](../../apps/web/e2e/inline-forms.spec.ts) · [templates.spec.ts](../../apps/web/e2e/templates.spec.ts) · [marktplatz-abnahme.spec.ts](../../apps/web/e2e/marktplatz-abnahme.spec.ts)

Tickets · [#614](https://github.com/elija-7580/Based/issues/614) · [#615](https://github.com/elija-7580/Based/issues/615)

## Eigene Apps

Aus vorhandenen Daten eigene Ansichten und Diagramme bauen. Apps öffnen, anheften und auf dem Gerät ausblenden.

Einstieg und Belege · [app-builder](../../packages/brain/src/app-builder) · [ai-apps.spec.ts](../../apps/web/e2e/ai-apps.spec.ts) · [apps.spec.ts](../../apps/web/e2e/apps.spec.ts) · [app-heads.spec.ts](../../apps/web/e2e/app-heads.spec.ts)

Tickets · [#592](https://github.com/elija-7580/Based/issues/592) · [#593](https://github.com/elija-7580/Based/issues/593) · [#827](https://github.com/elija-7580/Based/issues/827)

## Suche und Bibliothek

Entwicklungsbranch · Die Library führt Pages, People, Drive, Apps, Templates und Graph als Reiter in derselben Reihenfolge wie die Spalte. [Code](../../apps/web/src/components/LibraryTabs.tsx) · [Prüfung](../../apps/web/e2e/quiet-library.spec.ts)

Entwicklungsbranch · In der Websuche einen von sechs Inhaltstypen auswählen und die Suche bei Bedarf auf Titel eingrenzen. [Code](../../apps/web/src/shell/quickFindFilters.ts) · [Prüfung](../../apps/web/e2e/find.spec.ts)

Inhalte über Suche, Typen und Verweise finden, Objekte erwähnen und aus Treffern öffnen. Semantische Suche ergänzt Texttreffer.

Scheitert die Suche in Quick Find, steht der Grund über den Treffern, mit „Retry“. Hilft auch das nicht, rät der Hinweis, Offenes zu sichern und Based dann neu zu laden. Einen Knopf dafür gibt es nicht, weil er ungesicherte Eingaben mitnähme. [Code](../../apps/web/src/components/LoadProblem.tsx) · [Prüfung](../../apps/web/e2e/find.spec.ts)

Entwicklungsbranch · Mit „Fast start (beta)“ zeigt ⌘K sofort passende Titel und Zeilen, der Text der Seiten folgt. Unverlinkte Erwähnungen gibt es dort jetzt auch. Beides lädt nicht mehr den ganzen Workspace in den Speicher. Standardmäßig aus, auf beta nicht sichtbar. Der Browser-Test läuft in Chromium; WebKit hat im Testprofil keinen dauerhaften Speicher. [Code](../../apps/web/src/worker/searchIndexes.ts) · [Prüfung](../../apps/web/e2e/find-fast-start.spec.ts)

Einstieg und Belege · [search](../../packages/core/src/search) · [find.spec.ts](../../apps/web/e2e/find.spec.ts) · [semantic-search.spec.ts](../../apps/web/e2e/semantic-search.spec.ts) · [library-types.spec.ts](../../apps/web/e2e/library-types.spec.ts) · [library-matching.spec.ts](../../apps/web/e2e/library-matching.spec.ts) · [object-mention.spec.ts](../../apps/web/e2e/object-mention.spec.ts)

Tickets · [#631](https://github.com/elija-7580/Based/issues/631) · [#632](https://github.com/elija-7580/Based/issues/632) · [#789](https://github.com/elija-7580/Based/issues/789) · [#979](https://github.com/elija-7580/Based/issues/979)

## Graph und Whiteboard

Verknüpfungen als Graph untersuchen. Elemente auf einer freien Fläche anordnen, verbinden und als Board bearbeiten.

Zeichnungen aus Excalidraw (.excalidraw) und JSON Canvas (.canvas) über Import in Web und Mac als Board übernehmen, einzeln, im Ordner oder im Obsidian-Vault. Eingebettete Bilder kommen mit, Einbettungen von Webseiten nicht.

Einstieg und Belege · [whiteboard](../../packages/core/src/whiteboard) · [graph](../../packages/core/src/graph) · [graph-layout.spec.ts](../../apps/web/e2e/graph-layout.spec.ts) · [graph-overview.spec.ts](../../apps/web/e2e/graph-overview.spec.ts) · [board.spec.ts](../../apps/web/e2e/board.spec.ts) · [board-markdown.spec.ts](../../apps/web/e2e/board-markdown.spec.ts) · [board-file-import.test.ts](../../packages/core/test/board-file-import.test.ts) · [interop.spec.ts](../../apps/web/e2e/interop.spec.ts)

Tickets · [#652](https://github.com/elija-7580/Based/issues/652) · [#654](https://github.com/elija-7580/Based/issues/654) · [#987](https://github.com/elija-7580/Based/issues/987)

Entwicklungsbranch · `/drawing` legt ein Board mitten in die Seite, „Open as board“ am Kopf des Blocks öffnet es groß. Auf dem Board geht Tab zuerst über die Frames, ⌘↵ zeigt sie als Folien. [Code](../../packages/editor/src/whiteboard/controller.ts) · [Prüfung](../../apps/web/e2e/board.spec.ts)

Entwicklungsbranch · Was mit dem Lasso umkreist ist, bekommt ein Menü: „Clean up shapes“ macht aus wackligen Strichen saubere Formen, „Turn into page“ legt den Inhalt samt Verbindungen auf eine eigene Seite (Verbindungen nach außen hängen danach an ihrer Karte; ⌘Z räumt die Seite wieder weg, außer jemand hat inzwischen etwas daran getan; ist sie endgültig gelöscht, lässt ⇧⌘Z das Board, wie es ist, und sagt es), „Link a page“ verbindet eine Seite damit, „Ask“ nimmt den Text in den Chat mit und sagt dort, wenn er gekürzt ist oder Handschrift fehlt. Dieselben Einträge stehen im Rechtsklick-Menü, auf iPhone und Android ohne „Ask“. Was gerade nicht geht, fehlt. [Code](../../packages/editor/src/whiteboard/LassoMenu.tsx) · [Prüfung](../../packages/editor/test/whiteboard-lasso.test.ts)

Entwicklungsbranch · „Read handwriting“ im selben Menü liest Stiftstriche mit einem verbundenen Modell, das Bilder versteht. Vorher steht da, welches Modell das Bild bekommt; gesendet wird erst mit „Read“, und nur die gewählten Striche. „Convert to text“ tauscht die Tinte gegen Text, ⌘Z holt sie zurück. Hat sich die Zeichnung inzwischen geändert, bleibt das Fenster mit dem Text stehen und bietet „Copy text“. Abos und Agentenprogramme sind ausgenommen, weil ihre Sitzungen eigene Werkzeuge haben. Wie gut ein Modell liest, misst [measure.mjs](../../scripts/handwriting/measure.mjs); ein Ergebnis mit echter Handschrift fehlt noch. [Code](../../packages/editor/src/handwriting/reader.ts) · [Prüfung](../../packages/editor/test/handwriting.test.ts) · [Modellwahl](../../apps/web/src/chat/pictureTurn.test.ts)

Entwicklungsbranch · „Write with a pen“ (Einstellungen → Home & pages, Standard aus, je Gerät) macht aus Stiftschrift in einer Seite beim Absetzen Text. Vor dem ersten Bild steht da, welches Modell es bekommt; ein anderes Modell, eine andere Adresse oder ein Wechsel vom eigenen Gerät nach außen fragt neu. Bei einem Based-Server steht dort, dass er das Modell stellt und das Ziel bestimmt; einen Wechsel dahinter sieht die App nicht. Einer Umleitung folgt Based mit Bildern nie. Das Fenster nimmt beim Tippen keinen Fokus, F6 führt hinein. Danach geht nach jeder Pause ein Bild des Geschriebenen hinaus. Gut Gelesenes steht gleich im Block, `[?]`, Fehler und leere Antworten lassen die Tinte stehen. „Stop“, Esc und ein Zeitlimit beenden das Lesen. Ist die Seite gesperrt, im Papierkorb oder nur lesbar, wird nichts gesendet und nichts eingesetzt; danach steht die Tinte wieder da. Bilder und Links aus der Antwort werden nur als Text eingesetzt. Tinte, die noch kein Text ist, bleibt auf dem Gerät (höchstens 30 Tage, begrenzt viel, nicht synchronisiert) und steht beim Zurückkommen wieder da, auch wenn die verlassene Seite gerade noch las; beim Verlassen der Seite wird schon Gelesenes mit `[?]` eingesetzt. Sie verschwindet mit der Seite, einem neuen Workspace und beim Trennen vom Server. „Discard“ lässt sich zurücknehmen. ⌘Z nimmt den Text zurück, nicht aber die Tinte. Gilt im Web-Editor und damit auch in der iPad-App, nicht auf den nativen Seiten von iPhone und Android. Mit echtem Pencil noch nicht geprüft. [Code](../../packages/editor/src/handwriting/penWriting.ts) · [Prüfung](../../packages/editor/test/pen-writing.test.ts) · [Ablage auf dem Gerät](../../apps/web/src/shell/penInk.test.ts) · [Ablauf im Browser](../../apps/web/e2e/pen-writing.spec.ts)

## Dateien und Drive

Dateien ablegen, Bilder und PDF ansehen, externe Speicher und freigegebene Rechnerordner durchsuchen. Der ausgewählte Rechner bestimmt die Quelle.

Einstieg und Belege · [drive](../../apps/web/src/drive) · [drive.spec.ts](../../apps/web/e2e/drive.spec.ts) · [preview-match.spec.ts](../../apps/web/e2e/preview-match.spec.ts) · [image-block.spec.ts](../../apps/web/e2e/image-block.spec.ts) · [sync-assets.spec.ts](../../apps/web/e2e/sync-assets.spec.ts)

Tickets · [#600](https://github.com/elija-7580/Based/issues/600) · [#655](https://github.com/elija-7580/Based/issues/655) · [#660](https://github.com/elija-7580/Based/issues/660) · [#701](https://github.com/elija-7580/Based/issues/701)

## Datenaustausch

Seiten importieren und exportieren, Notion-Daten aus Export und API übernehmen. Datenbankvorlagen samt Standard kommen über die API mit, ohne Platzhalter und Wiederholung ([Test](../../packages/core/test/notion-templates.test.ts), noch ohne echten Export geprüft). Offene Kommentare kommen auf Wunsch in einer eigenen, fortsetzbaren Phase nach ([Test](../../packages/brain/test/notion-comments.test.ts), ebenfalls noch ohne echten Workspace geprüft). Vor dem Schreiben zeigt eine Vorschau Umfang, Ziel und bekannte Abweichungen, der Bericht danach verlinkt die betroffenen Stellen ([Test](../../apps/web/e2e/notion-preview.spec.ts) in Chromium und WebKit, Desktop-App und echter Workspace offen). Ein abgebrochenes oder gescheitertes „Update from Notion“ lässt den letzten fertigen Stand stehen ([Test](../../packages/core/test/notion-preview.test.ts)). Relationen und Anhänge beim Wechsel gesondert vergleichen.

Ein erneuter Import eines Notion-Exports (HTML oder Markdown & CSV) behält die Datenbanken, die schon in Based stehen, mit eigenen Zeilen, Spalten, Ansichten und Absätzen, und nennt im Bericht, was vom Export abweicht. Der Import läuft in Web und Desktop gleich (gemeinsamer Kern). Testbeleg: [HTML](../../packages/core/test/notion-reimport-html.test.ts) · [Markdown](../../packages/core/test/notion-reimport-markdown.test.ts). Grenzen: [Notion-Import](../notion-import.md#erneuter-export-import-zip-markdown-und-html).

Einstieg und Belege · [interop](../../packages/core/src/interop) · [interop.spec.ts](../../apps/web/e2e/interop.spec.ts) · [notion-api.spec.ts](../../apps/web/e2e/notion-api.spec.ts) · [notion-hybrid.spec.ts](../../apps/web/e2e/notion-hybrid.spec.ts) · [notion-exit.spec.ts](../../apps/web/e2e/notion-exit.spec.ts)

Tickets · [#899](https://github.com/elija-7580/Based/issues/899) · [#900](https://github.com/elija-7580/Based/issues/900) · [#898](https://github.com/elija-7580/Based/issues/898) · [#622](https://github.com/elija-7580/Based/issues/622) · [#648](https://github.com/elija-7580/Based/issues/648) · [#964](https://github.com/elija-7580/Based/issues/964) · [#966](https://github.com/elija-7580/Based/issues/966) · [#988](https://github.com/elija-7580/Based/issues/988) · [#1017](https://github.com/elija-7580/Based/issues/1017)

## Aufgaben und GitHub

Entwicklungsbranch · 100 gespiegelte Test-Issues ergeben zwei eigene Zuweisungen und eine manuelle Übernahme. Neuzuordnung, Schließen, Wiederöffnung und Briefing behalten die korrekte persönliche Auswahl. [Code](../../apps/web/src/tasks/personalIssues.ts) · [Prüfung](../../apps/server/test/github-assignment-sync.test.ts)

In der Projektaktivität unter Check pull requests together das Repository und zwei bis 16 PR-Nummern in der gewünschten Reihenfolge eingeben. Load commits zeigt Basis, Commit-IDs und Einzelstatus. Erst Check combination startet die gemeinsame Prüfung in einer temporären Kopie. Konflikte nennen den betroffenen PR und die Dateien. Eine geänderte Auswahl oder Basis macht den Stand ungültig. Es gibt keinen Push oder Merge der geprüften Änderungen. [Test](../../apps/server/test/pull-combination.test.ts)

Eine neue Aufgabe, die leer verlassen wird, verschwindet wieder. Sie bleibt, sobald etwas auf sie zeigt, auch auf einer Seite, die gerade nicht offen ist. [Code](../../packages/database-ui/src/logic/draftRow.ts) · [Prüfung](../../apps/web/src/worker/draft-task.test.ts)

Aufgaben zuweisen, wiederholen und nach Projekt planen. GitHub-Issues spiegeln, persönliche Aufgaben übernehmen, Status und Abhängigkeiten bearbeiten.

Einstieg und Belege · [tasks](../../apps/web/src/tasks) · [task-tracker.spec.ts](../../apps/web/e2e/task-tracker.spec.ts) · [tasks-area.spec.ts](../../apps/web/e2e/tasks-area.spec.ts) · [github-issues.spec.ts](../../apps/web/e2e/github-issues.spec.ts) · [github-review.spec.ts](../../apps/web/e2e/github-review.spec.ts) · [bulk-tasks.spec.ts](../../apps/web/e2e/bulk-tasks.spec.ts)

Tickets · [#639](https://github.com/elija-7580/Based/issues/639) · [#822](https://github.com/elija-7580/Based/issues/822)

## Projekte

Entwicklungsbranch · Die zweite Sortierung (Then by) steht im Menü Sort. Ein Klick auf eine Projektzeile öffnet das Projekt, Add property ergänzt leere Angaben. [Code](../../apps/web/src/home/Projects.tsx) · [Prüfung](../../apps/web/e2e/project-page.spec.ts)

Entwicklungsbranch · Projektplanung und automatische Abnahme prüfen Modell und Budget nach der Reservierung unmittelbar vor dem Versand neu. Bei Widerruf entfällt der Versand und die Reservierung wird freigegeben. [Code](../../apps/server/src/background.ts) · [Prüfung](../../apps/server/test/background.test.ts)

Im Web unter Edit project → Execution devices bis zu acht Rechner und optional ein benötigtes Werkzeug auswählen. Der Koordinator wertet aktuelle Rückmeldungen zu Ordner, Werkzeug und Kapazität aus. Das Ziel prüft vor dem Start erneut. Bei einem Hindernis bleibt der Auftrag gebunden und zeigt den Wartegrund. Ohne Gruppe bleibt der bisherige Ablauf erhalten. Feste Zielgeräte haben Vorrang. [Test](../../apps/server/test/pinned-peer.test.ts)

Projektübersicht, Aufgaben, Zeitachse und Gespräch verbinden. Projektleitung wählen, Ergebnisse prüfen und gespeicherte Ansichten wechseln.

Einstieg und Belege · [domain](../../packages/brain/src/domain) · [project-page.spec.ts](../../apps/web/e2e/project-page.spec.ts) · [project-team.spec.ts](../../apps/web/e2e/project-team.spec.ts) · [project-results.spec.ts](../../apps/web/e2e/project-results.spec.ts) · [project-one.spec.ts](../../apps/web/e2e/project-one.spec.ts)

Tickets · [#692](https://github.com/elija-7580/Based/issues/692) · [#825](https://github.com/elija-7580/Based/issues/825)

## Mail

In der Webansicht bleiben beim Blättern die Pfeiltasten der Lesefläche fokussiert. Beim Wechsel von formatiertem Text zu Klartext geht der Fokus zurück in die Nachricht. ⌘/Strg+B, I und U steuern Fett, Kursiv und Unterstreichen. [Lesefläche](../../apps/web/src/mail/MailScreen.tsx) · [Nachricht](../../apps/web/src/mail/Composer.tsx) · [Formatierung](../../apps/web/src/mail/RichBody.tsx) · [Browserprüfung](../../apps/web/e2e/mail.spec.ts)

Entwicklungsbranch · Beim Erstellen einer Aufgabe Fälligkeit und Priorität setzen. Die Unterhaltung kann gleichzeitig auf mehrere Ziele verweisen. [Code](../../apps/server/src/mail/tasks.ts) · [Prüfung](../../apps/server/test/mail-tasks.test.ts)

Bei teilweise angenommenem Direktversand nennen die Webansicht und das Mailwerkzeug die vom Mailserver abgelehnten Adressen. Bereits angenommene Empfänger sollen keine zweite Mail erhalten. Der Entwurf wird geschlossen, eine verknüpfte Aufgabe bleibt offen. Die Annahme durch den Mailserver bestätigt noch keine Zustellung ins Postfach. [Test](../../apps/server/test/mail-routes.test.ts)

Konten einrichten, Nachrichten durchsuchen, markieren, beantworten, planen und nachverfolgen. Einladungen verarbeiten und Versand freigeben.

Einstieg und Belege · [mail](../../apps/web/src/mail) · [mail.spec.ts](../../apps/web/e2e/mail.spec.ts) · [mail-delivery.spec.ts](../../apps/web/e2e/mail-delivery.spec.ts) · [mail-marks.spec.ts](../../apps/web/e2e/mail-marks.spec.ts) · [mail-followup.spec.ts](../../apps/web/e2e/mail-followup.spec.ts) · [mail-invite.spec.ts](../../apps/web/e2e/mail-invite.spec.ts) · [mail-approval-everywhere.spec.ts](../../apps/web/e2e/mail-approval-everywhere.spec.ts)

Tickets · [#601](https://github.com/elija-7580/Based/issues/601) · [#630](https://github.com/elija-7580/Based/issues/630) · [#787](https://github.com/elija-7580/Based/issues/787) · [#835](https://github.com/elija-7580/Based/issues/835) · [#843](https://github.com/elija-7580/Based/issues/843)

## Kalender

Entwicklungsbranch · In Home, Chat und Kommentaren mit @ einen eigenen Based-Termin auswählen. In den Verbindungen sind lesbare und bearbeitbare CalDAV-Kalender getrennt aufgeführt. [Code](../../apps/web/src/calendar/caldav.tsx) · [Prüfung](../../apps/web/e2e/compose-mention.spec.ts)

Einzeltermine und Serien bearbeiten, Verfügbarkeit und Buchungen verwalten. Auf Home Termine öffnen und Besprechungsnotizen ausdrücklich anlegen.

Einstieg und Belege · [calendar](../../apps/web/src/calendar) · [calendar.spec.ts](../../apps/web/e2e/calendar.spec.ts) · [calendar-editor.spec.ts](../../apps/web/e2e/calendar-editor.spec.ts) · [home-calendar-open.spec.ts](../../apps/web/e2e/home-calendar-open.spec.ts) · [buchung-abnahme.spec.ts](../../apps/web/e2e/buchung-abnahme.spec.ts) · [google-kalender.spec.ts](../../apps/web/e2e/google-kalender.spec.ts)

Tickets · [#675](https://github.com/elija-7580/Based/issues/675) · [#685](https://github.com/elija-7580/Based/issues/685) · [#686](https://github.com/elija-7580/Based/issues/686) · [#788](https://github.com/elija-7580/Based/issues/788) · [#823](https://github.com/elija-7580/Based/issues/823)

## Besprechungen und Sprache

Die [Vorarbeit für Sprachanrufe](../voice-call.md) enthält nur einen getesteten Gesprächsablauf. Es gibt keinen Anrufknopf und keine Anbindung an Mikrofon oder Wiedergabe. [Ablauftest](../../apps/web/src/chat/call.test.ts)

Aufnahme starten, transkribieren und zusammenfassen. Notizen und Folgeaufgaben prüfen. Diktat im Chat kann lokal oder über den Server laufen. Es lässt sich auch beim ersten Besuch gleich nach dem Laden starten (Beleg: [mac-access.spec.ts](../../apps/web/e2e/mac-access.spec.ts) mit nachgestellter Mac-Hülle und [sharedDictation.test.tsx](../../apps/web/src/components/sharedDictation.test.tsx), echte Mac- und iPhone-App nicht geprüft).

Einstieg und Belege · [meeting](../../apps/web/src/meeting) · [meeting.spec.ts](../../apps/web/e2e/meeting.spec.ts) · [meeting-follow-up.spec.ts](../../apps/web/e2e/meeting-follow-up.spec.ts) · [calls.spec.ts](../../apps/web/e2e/calls.spec.ts) · [voice.spec.ts](../../apps/web/e2e/voice.spec.ts)

Tickets · [#584](https://github.com/elija-7580/Based/issues/584) · [#633](https://github.com/elija-7580/Based/issues/633) · [#674](https://github.com/elija-7580/Based/issues/674) · [#687](https://github.com/elija-7580/Based/issues/687) · [#818](https://github.com/elija-7580/Based/issues/818)

## Kontakte und CRM

Entwicklungsbranch · Deal-CSV unterstützt Feldzuordnung, Konfliktbericht, erneuten Export und Rückgängig. [Code](../../packages/brain/src/crm/dealTransfer.ts) · [Prüfung](../../apps/web/src/customers/roundFour.test.ts)

Entwicklungsbranch · Aktuelle Mail- und Gesprächsquellen ersetzen veraltete Vorschläge. Gleichnamige Kontakte und private Sprachnotizen werden nicht allein anhand des Namens verknüpft. Die Probe mit 100 Kontakten schützt manuell geänderte Felder bei erneuter Annahme. [Code](../../packages/brain/src/crm/relations.ts) · [Prüfung](../../packages/brain/test/crm-review.test.ts)

Entwicklungsbranch · Dieselbe Mail oder derselbe Termin steht im Verlauf einer Person einmal. Legen zwei Geräte den Eintrag ohne Verbindung an, bleiben beide Zeilen auf der Seite, und der Verlauf zeigt eine: die umgeschriebene, sonst die jüngere. Das gilt auch, wenn die Quelle eine Seite in Based ist. Umgeschriebene und gelöschte Einträge kommen aus derselben Quelle nicht wieder. Doppelte Personen erkennt das CRM auch an der Adresse, doppelte Firmen an der Domain. Zusammengeführt wird nur auf Wunsch. [Code](../../packages/brain/src/crm/history.ts) · [Zwei Geräte](../../apps/web/src/worker/crm-two-devices.test.ts) · [Am echten Server](../../apps/server/test/crm-two-devices.test.ts)

Entwicklungsbranch · Vorschläge lassen sich im Datenmodell je Quelle übernehmen oder ablehnen und kommen daraus nicht wieder. Ohne Bestätigung wird nichts geschrieben. Beim Übernehmen und Ablehnen rechnet das CRM den Vorschlag aus seiner Quelle neu und macht nur weiter, wenn dabei genau dasselbe herauskommt: Kontakt, Firma, Deal, beide Personen einer Beziehung und der angezeigte Wert. Enthält die Zelle etwas, das diese Version nicht kennt, schreibt es nicht darüber. Vorher und Nachher werden festgehalten. Abgelehntes lässt sich auch aus einer alten Ansicht nicht mehr übernehmen, und was nicht mehr so dasteht, auch nicht ablehnen. Steht nach einem Undo der alte Wert wieder da, ist der Vorschlag wieder offen. Grenze: Hat ein Gerät das Feld ohne Verbindung von Hand geändert und dann denselben Vorschlag übernommen wie das andere, und dieses nimmt seine Übernahme später zurück, steht der ältere Wert da und der Vorschlag kommt trotzdem nicht wieder. Danach gilt die Übernahme wie eine Änderung von Hand: Ändern zwei Geräte ohne Verbindung dasselbe Feld, gilt der Wert des Geräts, das den Deal zuletzt geändert hat, auch wenn diese Änderung ein anderes Feld betraf. Unklare Zuordnungen stehen getrennt. Web, Desktop und Mobil zeigen das Ablehnen, die Belege und die unklaren Fälle noch nicht an. [Code](../../packages/brain/src/crm/suggestions.ts) · [Prüfung mit 100 Kontakten](../../packages/brain/test/crm-suggestions.test.ts) · [Prüfung beim Schreiben](../../packages/brain/test/crm-confirm.test.ts) · [Neu gerechnet aus der Quelle](../../packages/brain/test/crm-recheck.test.ts)

Entwicklungsbranch · Haben zwei Geräte dieselbe Beziehung angelegt, erscheint sie einmal. Lösen entfernt genau die angezeigte Zeile. Ein Doppel wird danach sichtbar und lässt sich ebenso lösen. [Code](../../packages/brain/src/crm/relations.ts) · [Prüfung](../../packages/brain/test/crm-recheck.test.ts)

Entwicklungsbranch · Vorschläge aus Kalender und ausgewähltem Postfach prüfen, nach Firmenphase gruppieren und eine Aufgabe aus einem Deal erstellen. [Code](../../apps/web/src/customers/MailSuggestions.tsx) · [Prüfung](../../apps/web/e2e/contacts-sales.spec.ts)

Personen und Firmen mit Kommunikation, Verkaufschancen und Verlauf verknüpfen. Kontakte über verbundene Adressbücher abgleichen.

Einstieg und Belege · [crm](../../packages/brain/src/crm) · [contacts-sales.spec.ts](../../apps/web/e2e/contacts-sales.spec.ts) · [person-history.spec.ts](../../apps/web/e2e/person-history.spec.ts) · [people-list.spec.ts](../../apps/web/e2e/people-list.spec.ts) · [customers.spec.ts](../../apps/web/e2e/customers.spec.ts) · [google-contacts.spec.ts](../../apps/web/e2e/google-contacts.spec.ts)

Tickets · [#588](https://github.com/elija-7580/Based/issues/588) · [#589](https://github.com/elija-7580/Based/issues/589) · [#727](https://github.com/elija-7580/Based/issues/727) · [#732](https://github.com/elija-7580/Based/issues/732) · [#734](https://github.com/elija-7580/Based/issues/734) · [#735](https://github.com/elija-7580/Based/issues/735) · [#791](https://github.com/elija-7580/Based/issues/791)

## Verbindungen

Entwicklungsbranch · In **Connections** melden sich Eigentümer bei Slack, Asana, Dropbox, Box und HubSpot jeweils einmal im Browser an, wenn der Based-Server den Dienst eingerichtet hat. **Use on all my devices** übernimmt die Verbindung auf weitere Geräte. Die manuelle Einrichtung bleibt wählbar. Serverabläufe für alle fünf Anbieter simuliert, Asana in Chromium und WebKit mit zwei Profilen einschließlich Abbruch und erneuter Anmeldung geprüft. Echte Konten und native Apps stehen aus. [Code](../../apps/server/src/google-workspace-login.ts) · [Serverprüfung](../../apps/server/test/app-login.test.ts) · [Browserprüfung](../../apps/web/e2e/shared-accounts.spec.ts)

Entwicklungsbranch · In der Web-App können Eigentümer auf einem für Google eingerichteten Based-Server unter **Google Workspace tools** mehrere Werkzeuge mit einer Google-Anmeldung verbinden. Für Drive und Docs braucht es weder ein Gmail-Postfach noch eigene Zugangsdaten für die App. Der Server kann für Workspace einen eigenen Google-Client für KI-Agenten verwenden. Bei unvollständiger Konfiguration bleibt diese Anmeldung aus. [Serverprüfung](../../apps/server/test/google-workspace-login.test.ts) Agenten erhalten damit keinen Zugriff. Die lokale Einrichtung bleibt möglich. In Chromium und WebKit mit simuliertem Google geprüft. Die Anmeldung bei Google und Tests auf echten Mobilgeräten stehen aus. [Code](../../apps/server/src/google-workspace-login.ts) · [Prüfung](../../apps/web/e2e/google-kalender.spec.ts)

Entwicklungsbranch · Der Webclient bricht laufende Anfragen an gemeinsam verwaltete Verbindungen beim Wechsel der Serveradresse oder des Zugangs ab. Selbst nach einem Wechsel zurück verwirft er verspätete Antworten. Geprüft wurden Kalender, Drive, kDrive und Notion-Vorschläge mit simulierten Antworten. [Code](../../apps/web/src/connections/shared.ts) · [Prüfung](../../apps/web/src/connections/account-switch.test.ts)

Dienste verbinden, Berechtigungen prüfen, eigene Anbieter einrichten und freigegebene Konten verwenden. Verfügbarkeit hängt vom Dienst ab.

Entwicklungsbranch · Im Web bleiben **Connect Google** und **Add calendar** stehen, während ein Formular oder eine Rückfrage offen ist. Die Liste darunter verschiebt sich beim Öffnen und Schließen nicht. Der Fokus geht ins geöffnete Formular, auch wenn dessen Felder erst nach einer Prüfung der Anmeldung erscheinen. Belege: [connections.spec.ts](../../apps/web/e2e/connections.spec.ts) und [review-library.spec.ts](../../apps/web/e2e/review-library.spec.ts) in Chromium und WebKit, [secondReview.test.tsx](../../apps/web/src/connections/secondReview.test.tsx), native Apps nicht geprüft.

Einstieg und Belege · [connections](../../apps/web/src/connections) · [connections.spec.ts](../../apps/web/e2e/connections.spec.ts) · [own-services.spec.ts](../../apps/web/e2e/own-services.spec.ts) · [common-services.spec.ts](../../apps/web/e2e/common-services.spec.ts) · [shared-accounts.spec.ts](../../apps/web/e2e/shared-accounts.spec.ts)

Tickets · [#586](https://github.com/elija-7580/Based/issues/586) · [#587](https://github.com/elija-7580/Based/issues/587) · [#629](https://github.com/elija-7580/Based/issues/629) · [#731](https://github.com/elija-7580/Based/issues/731) · [#824](https://github.com/elija-7580/Based/issues/824) · [#840](https://github.com/elija-7580/Based/issues/840)

## Chat und Anhänge

Entwicklungsbranch · Das Eingabefeld zeigt nur Bedienbares in einer Zeile unter dem Text: links Anhang und Zeitplan, rechts Projekt, Modell und Rechte. Der Kontextring erscheint ab mehr als 50 Prozent. [Code](../../apps/web/src/components/Composer.tsx) · [Prüfung](../../apps/web/e2e/composer-context.spec.ts)

Im Desktop-Web stehen Ziel, Modell und Berechtigung in der Zeile der Aktionen. Im schmalen Telefonlayout bleiben die Projektaktionen über die beschrifteten Bedienelemente erreichbar. [Tastatur, Entwurf und Telefonlayout](../../apps/web/e2e/composer-context.spec.ts) · [Vorher](../design/screens/archive/integration-0101/chat-light.png) · [Nachher](../design/screens/integration-0101/chat-light.png)

Entwicklungsbranch · Ein fehlgeschlagener Dateiersatz erhält das Original. Tests prüfen Text-PDF, Scan, unbekannte Typen, 33 KB, Mischsendungen sowie vier Bilder und die Grenze von 6 MiB. [Code](../../apps/web/src/components/DocumentDraft.tsx) · [Prüfung](../../apps/server/test/picture-turns.test.ts)

Entwicklungsbranch · Vom Desktop-Chat über Home und Zurück zur Leseposition wechseln. Strukturierte Vergleiche lassen sich sortieren. In Haupt- und Projektchat lassen sich Formularantworten vor dem Versand prüfen. [Formulartest](../../apps/web/src/chat/formReply.test.tsx) [Code](../../apps/web/src/chat/AnswerBlock.tsx) · [Prüfung](../../apps/web/e2e/chat-continuity.spec.ts)

Mit ⌘J oder Strg+J und mit „AI chat“ in der Kopfzeile öffnet sich im Web das Chat-Panel. Das gilt auch direkt nach dem Start, solange der Chat-Code noch lädt. ⌘⇧J wirkt erst danach. [Code](../../apps/web/src/chat/ChatDockLoading.tsx) · [Prüfung](../../apps/web/e2e/chat-early.spec.ts) in Chromium und WebKit, native Apps nicht geprüft.

Vor einem ChatGPT- oder Claude-Abo-Chat prüft der Webclient die offenen Änderungen der referenzierten Seite. Das gilt auch für markierten Text und eingefügte Seitenlinks. Bereits abgeglichene Seiten benötigen keinen zusätzlichen Push. Bei offenen Änderungen stößt der Client den Abgleich an und prüft erneut. Nach spätestens 3,5 Sekunden bricht er bei Unklarheit mit einem Hinweis ab. Die Kennung bleibt maßgeblich. Der lokale Worker wartet auf open_link und die Chatregeln prüfen auch den Lesezugriff auf das Ziel. [Test](../../apps/web/src/chat/pageRead.test.ts)

Gespräche fortsetzen, Seiten erwähnen, Bilder einfügen, Dokumenttext anhängen, Antworten und Artefakte öffnen. Entwürfe bleiben beim Empfänger.

Einstieg und Belege · [chat](../../apps/web/src/chat) · [chat-continuity.spec.ts](../../apps/web/e2e/chat-continuity.spec.ts) · [chat-context.spec.ts](../../apps/web/e2e/chat-context.spec.ts) · [composer-draft.spec.ts](../../apps/web/e2e/composer-draft.spec.ts) · [compose-mention.spec.ts](../../apps/web/e2e/compose-mention.spec.ts) · [chat-artifacts.spec.ts](../../apps/web/e2e/chat-artifacts.spec.ts)

Tickets · [#679](https://github.com/elija-7580/Based/issues/679) · [#684](https://github.com/elija-7580/Based/issues/684) · [#690](https://github.com/elija-7580/Based/issues/690) · [#691](https://github.com/elija-7580/Based/issues/691) · [#703](https://github.com/elija-7580/Based/issues/703) · [#704](https://github.com/elija-7580/Based/issues/704) · [#708](https://github.com/elija-7580/Based/issues/708) · [#716](https://github.com/elija-7580/Based/issues/716) · [#811](https://github.com/elija-7580/Based/issues/811) · [#820](https://github.com/elija-7580/Based/issues/820) · [#826](https://github.com/elija-7580/Based/issues/826) · [#841](https://github.com/elija-7580/Based/issues/841) · [#938](https://github.com/elija-7580/Based/issues/938) · [#996](https://github.com/elija-7580/Based/issues/996)

## Briefing

Freiwillige Check-ins werten Aufgaben, Termine, Nachrichten und Ergebnisse aus. Der Mail-Eingang des Agenten kann separat Aufträge annehmen.

Einstieg und Belege · [checkIn.ts](../../packages/brain/src/agents/checkIn.ts) · [check-in.test.ts](../../packages/brain/test/check-in.test.ts) · [check-in.spec.ts](../../apps/web/e2e/check-in.spec.ts) · [morning.spec.ts](../../apps/web/e2e/morning.spec.ts) · [agent-mail.spec.ts](../../apps/web/e2e/agent-mail.spec.ts)

Tickets · [#579](https://github.com/elija-7580/Based/issues/579) · [#583](https://github.com/elija-7580/Based/issues/583) · [#802](https://github.com/elija-7580/Based/issues/802) · [#842](https://github.com/elija-7580/Based/issues/842)

## Modelle und Gedächtnis

Entwicklungsbranch · Anbieter, Modelle und Monatsbudgets lassen sich verwalten. Anbieter- und Modellregeln gelten für Läufe, Chat und Coding-Sitzungen, [Wege und Grenzen](../architecture/workspace-scope.md#anbieter-und-modelle-auf-allen-wegen). Überholte Antworten und Änderungen werden verworfen. [Code](../../apps/server/src/agent-policy.ts) · [Prüfung](../../apps/web/e2e/company-rules.spec.ts)

Modelle und Konten wählen, lokale Modelle nutzen, Erinnerungen aus Gesprächen prüfen und beim nächsten Auftrag abrufen.

Einstieg und Belege · [memory](../../packages/brain/src/memory) · [model-picker.spec.ts](../../apps/web/e2e/model-picker.spec.ts) · [agent-memory.spec.ts](../../apps/web/e2e/agent-memory.spec.ts) · [run-memories.spec.ts](../../apps/web/e2e/run-memories.spec.ts) · [semantic-search.spec.ts](../../apps/web/e2e/semantic-search.spec.ts)

Tickets · [#580](https://github.com/elija-7580/Based/issues/580) · [#635](https://github.com/elija-7580/Based/issues/635) · [#636](https://github.com/elija-7580/Based/issues/636) · [#638](https://github.com/elija-7580/Based/issues/638) · [#651](https://github.com/elija-7580/Based/issues/651) · [#676](https://github.com/elija-7580/Based/issues/676) · [#794](https://github.com/elija-7580/Based/issues/794) · [#844](https://github.com/elija-7580/Based/issues/844) · [#849](https://github.com/elija-7580/Based/issues/849) · [#888](https://github.com/elija-7580/Based/issues/888) · [#939](https://github.com/elija-7580/Based/issues/939)

## Agenten und Teams

Entwicklungsbranch · Der Server bricht laufende Agentenaufträge bei geänderten Agenten- oder Projektrechten, entfernten Verbindungen und pausierten Projekten ab. Verspätete Antworten werden verworfen. [Code](../../apps/server/src/run-access.ts) · [Prüfung](../../apps/server/test/run-access.test.ts)

Agenten und Skills konfigurieren, Spezialisten in Squads zusammenarbeiten lassen, Rückfragen beantworten und Fortschritt verfolgen.

Einstieg und Belege · [agents](../../packages/brain/src/agents) · [test](../../packages/brain/test) · [team.spec.ts](../../apps/web/e2e/team.spec.ts) · [squad-map.spec.ts](../../apps/web/e2e/squad-map.spec.ts) · [chain-agents.spec.ts](../../apps/web/e2e/chain-agents.spec.ts) · [chat-requests.spec.ts](../../apps/web/e2e/chat-requests.spec.ts) · [team-skills.spec.ts](../../apps/web/e2e/team-skills.spec.ts)

Tickets · [#641](https://github.com/elija-7580/Based/issues/641) · [#662](https://github.com/elija-7580/Based/issues/662) · [#693](https://github.com/elija-7580/Based/issues/693) · [#698](https://github.com/elija-7580/Based/issues/698) · [#706](https://github.com/elija-7580/Based/issues/706) · [#790](https://github.com/elija-7580/Based/issues/790) · [#836](https://github.com/elija-7580/Based/issues/836) · [#882](https://github.com/elija-7580/Based/issues/882) · [#917](https://github.com/elija-7580/Based/issues/917)

## Pläne und Routinen

Entwicklungsbranch · Zeitpläne stehen in Worten da, zum Beispiel Weekdays at 08:00. Die Kurzschrift bleibt im Eingabefeld. [Code](../../packages/brain/src/inbox/suggestions.ts) · [Prüfung](../../apps/web/e2e/routines.spec.ts)

Ein Prüflauf kann erfolgreich enden und trotzdem Nacharbeit verlangen. Der [Plangraph](../../packages/brain/src/agents/graph.ts) prüft beim Start von Folgeschritten den Laufstatus. Die [manuellen Nachweise](../../apps/web/src/team/AcceptanceChecks.tsx) gelten im Web nur im geöffneten Tab. [Tests der Nachweise](../../apps/web/src/team/AcceptanceChecks.test.tsx) · [Tests der Rückgabe](../../packages/brain/test/agents-delegation.test.ts)

Entwicklungsbranch · Planvorschau, Zielprojekt, fehlende Skills, Zyklen, Versionswechsel während eines Laufs und feste Routinenbindung sind geprüft. Deaktivierte Fassungen verhindern neue Starts und lassen alte Pläne bestehen. [Code](../../apps/web/src/team/ProjectWorkflows.tsx) · [Prüfung](../../packages/brain/test/workflows.test.ts)

Schritte planen, Abläufe wiederverwenden, Läufe zeitgesteuert ausführen und Ergebnisse als Seiten öffnen. Wiederaufnahme hängt von Gerät und Konto ab.

Einstieg und Belege · [scheduler.ts](../../apps/server/src/scheduler.ts) · [plans.spec.ts](../../apps/web/e2e/plans.spec.ts) · [plan-steps.spec.ts](../../apps/web/e2e/plan-steps.spec.ts) · [routines.spec.ts](../../apps/web/e2e/routines.spec.ts) · [routine-result-page.spec.ts](../../apps/web/e2e/routine-result-page.spec.ts) · [server-runs.spec.ts](../../apps/web/e2e/server-runs.spec.ts)

Tickets · [#585](https://github.com/elija-7580/Based/issues/585) · [#661](https://github.com/elija-7580/Based/issues/661) · [#667](https://github.com/elija-7580/Based/issues/667) · [#793](https://github.com/elija-7580/Based/issues/793) · [#795](https://github.com/elija-7580/Based/issues/795) · [#845](https://github.com/elija-7580/Based/issues/845) · [#918](https://github.com/elija-7580/Based/issues/918) · [#919](https://github.com/elija-7580/Based/issues/919)

## Freigaben und Werkzeuge

Entwicklungsbranch · Ein Auftrag und die Zuordnung zum Konto werden in derselben SQLite-Transaktion gespeichert. Verschachtelte Aufträge erben Widerrufe. Entfernen und Herabstufen stoppen laufende Arbeit. [Code](../../apps/server/src/run-access.ts) · [Prüfung](../../apps/server/test/run-access-atomic.test.ts)

Werkzeuge über Agenten und MCP verwenden. Änderungen vorab ansehen, Aktionen erlauben oder ablehnen und Entscheidungen im Verlauf prüfen.

Einstieg und Belege · [tools](../../packages/brain/src/tools) · [mcp.spec.ts](../../apps/web/e2e/mcp.spec.ts) · [mcp-rights.spec.ts](../../apps/web/e2e/mcp-rights.spec.ts) · [private-actions.spec.ts](../../apps/web/e2e/private-actions.spec.ts) · [agent-button.spec.ts](../../apps/web/e2e/agent-button.spec.ts)

Tickets · [#581](https://github.com/elija-7580/Based/issues/581) · [#634](https://github.com/elija-7580/Based/issues/634) · [#650](https://github.com/elija-7580/Based/issues/650) · [#695](https://github.com/elija-7580/Based/issues/695) · [#730](https://github.com/elija-7580/Based/issues/730) · [#847](https://github.com/elija-7580/Based/issues/847) · [#855](https://github.com/elija-7580/Based/issues/855)

## Browser und Rechner

Serverbrowser optional einschalten, Webseiten lesen und bedienen. Verbundene Rechner und verfügbare Ausführungsorte auswählen.

Einstieg und Belege · [agent-browser](../../apps/server/src/agent-browser) · [agent-browser.spec.ts](../../apps/web/e2e/agent-browser.spec.ts) · [computer-access.spec.ts](../../apps/web/e2e/computer-access.spec.ts) · [agent-devices.spec.ts](../../apps/web/e2e/agent-devices.spec.ts) · [connected-devices.spec.ts](../../apps/web/e2e/connected-devices.spec.ts)

Tickets · [#582](https://github.com/elija-7580/Based/issues/582) · [#637](https://github.com/elija-7580/Based/issues/637) · [#796](https://github.com/elija-7580/Based/issues/796)

## Entwicklung

Lokale Coding-Programme verbinden, Sitzungen und Änderungen im Projektkontext verfolgen. Versionsprüfung pro Rechner aktivieren.

Einstieg und Belege · [coding](../../apps/web/src/coding) · [coding.spec.ts](../../apps/web/e2e/coding.spec.ts) · [coding-hosts.spec.ts](../../apps/web/e2e/coding-hosts.spec.ts) · [external-agent.spec.ts](../../apps/web/e2e/external-agent.spec.ts) · [github-review.spec.ts](../../apps/web/e2e/github-review.spec.ts)

Tickets · [#594](https://github.com/elija-7580/Based/issues/594) · [#595](https://github.com/elija-7580/Based/issues/595) · [#616](https://github.com/elija-7580/Based/issues/616) · [#663](https://github.com/elija-7580/Based/issues/663) · [#696](https://github.com/elija-7580/Based/issues/696) · [#697](https://github.com/elija-7580/Based/issues/697) · [#797](https://github.com/elija-7580/Based/issues/797) · [#798](https://github.com/elija-7580/Based/issues/798) · [#799](https://github.com/elija-7580/Based/issues/799)

## Messenger

Entwicklungsbranch · Nach ausdrücklicher Freigabe durchsucht der Hauptchat lokal Nachrichten nach Datum, Person, Projekt und Inhalt. [Code](../../apps/web/src/messenger/LocalBrief.tsx) · [Prüfung](../../apps/web/src/messenger/private.test.tsx)

Entwicklungsbranch · Optional lokale Beeper-Nachrichten als Besitzer im Eingang, in der Suche und auf Home lesen, privat zuordnen und Antworten vorformulieren. [Grenzen der Sitzung](../beeper.md) Kein Versand, keine dauerhafte Ablage und kein Agentenzugriff. [Code](../../apps/server/src/beeper.ts) · [Prüfung](../../apps/server/test/beeper.test.ts)

Der Eingang und die Freigabe von Mailentwürfen sind vorhanden. Eine vollständige Beeper-Anbindung ist hier nicht belegt.

Einstieg und Belege · [inbox](../../apps/web/src/inbox) · [inbox.spec.ts](../../apps/web/e2e/inbox.spec.ts) · [chat-mail-approval.spec.ts](../../apps/web/e2e/chat-mail-approval.spec.ts)

Tickets · [#640](https://github.com/elija-7580/Based/issues/640) · [#831](https://github.com/elija-7580/Based/issues/831) · [#832](https://github.com/elija-7580/Based/issues/832) · [#833](https://github.com/elija-7580/Based/issues/833) · [#834](https://github.com/elija-7580/Based/issues/834) · [#837](https://github.com/elija-7580/Based/issues/837) · [#838](https://github.com/elija-7580/Based/issues/838) · [#839](https://github.com/elija-7580/Based/issues/839) · [#846](https://github.com/elija-7580/Based/issues/846)

## Workspace und Organisation

Mitglieder einladen, Rollen, Firmenanmeldung und Zwei-Faktor-Vorgaben verwalten. Die organisationsweite Abnahme ist separat geplant.

Entwicklungsbranch · Ein Agentenlauf nutzt Mail, Kalenderkonten, verbundene Dienste und Zugänge des Besitzers nicht, wenn ein anderes Konto ihn ausgelöst oder an seiner Aufgabe, seinem Auftrag, Plan oder seiner Routine mitgeschrieben hat. Löst der Besitzer selbst aus, läuft er ohne diese Verbindungen. Hat ihn jemand ohne das nötige Recht ausgelöst, endet er mit dem Grund im Ergebnis. Aktionen mit diesen Verbindungen erlaubt nur der Besitzer. Jeder Auftrag nennt die Quelle seiner Textstücke; Text unbekannter Herkunft, Formularantworten, Buchungen und GitHub-Issues anderer zählen als fremd, eigene Issues nicht. Solcher Text ohne Konto nimmt nur die Verbindungen; Modell und Projektwerkzeuge bleiben. Was andere in Übersicht, Gesprächsverlauf oder Projektseiten geschrieben haben, steht dort nur als Hinweis, damit ein Gespräch seine Verbindungen behält. Dasselbe gilt für die gerade offene Seite und Auswahl: Sie ist kein Teil des Auftrags. Fehlen sie, steht das im Verlauf des Laufs. Erkennt der Server im Ergebnis eines Based-Werkzeugs Text anderer, behält der Lauf seine Rechte und fragt vor Webabrufen und neuen Routinen nach. Gilt für API-Schlüssel, Abo und Läufe in der App. Einzelne Verbindungen lassen sich noch nicht delegieren. [Code](../../apps/server/src/run-access.ts) · [Herkunft](../../apps/server/src/work-origin.ts) · Prüfung: [Verbindungen](../../apps/server/test/run-connections.test.ts), [Auslöser](../../apps/server/test/run-trigger.test.ts), [Herkunft](../../apps/server/test/run-provenance.test.ts), [Text](../../apps/server/test/run-text.test.ts), [Quellen](../../apps/server/test/run-sources.test.ts), [Aufbau der Aufträge](../../packages/brain/test/brief-sources.test.ts), [Startwege](../../apps/server/test/run-matrix.test.ts), [Rechte je Modellzugang](../../apps/server/test/run-rights.test.ts), [Nebenbei Gelesenes](../../apps/server/test/run-reads.test.ts), [Lesen per Werkzeug](../../apps/server/test/tool-reads.test.ts), [App](../../apps/web/src/tasks/runtimeLimits.test.ts), [App bis Werkzeug](../../apps/web/src/tasks/runSession.test.ts) · [Grenzen](../architecture/workspace-scope.md)

Entwicklungsbranch · Läufe, die ein anderes Konto ausgelöst oder an denen es mitgeschrieben hat, arbeiten auf dem Server nur mit Based-Werkzeugen. Über ein Abo geht das mit Claude Code und dem [neuen Adapter](../agent-programs.md), andere Programme starten dafür nicht. Ein Test prüft die Besitzer-Routen des Testservers für Besitzer, Admin, Mitglied, Gast, Link und App und hält öffentliche Routen fest. Routen mit weiteren Optionen fehlen darin. Ein zweiter prüft die Trennung zweier Organisationen. [Routen](../../apps/server/test/access-matrix.test.ts) · [Inhalte](../../apps/server/test/scope-isolation.test.ts) · [Grenzen](../architecture/workspace-scope.md)

Einstieg und Belege · [members.ts](../../apps/server/src/members.ts) · [members.spec.ts](../../apps/web/e2e/members.spec.ts) · [company-rules.spec.ts](../../apps/web/e2e/company-rules.spec.ts) · [two-factor-company.spec.ts](../../apps/web/e2e/two-factor-company.spec.ts) · [account-login.spec.ts](../../apps/web/e2e/account-login.spec.ts) · [admin.spec.ts](../../apps/web/e2e/admin.spec.ts)

Tickets · [#598](https://github.com/elija-7580/Based/issues/598) · [#599](https://github.com/elija-7580/Based/issues/599) · [#726](https://github.com/elija-7580/Based/issues/726) · [#728](https://github.com/elija-7580/Based/issues/728) · [#729](https://github.com/elija-7580/Based/issues/729) · [#733](https://github.com/elija-7580/Based/issues/733) · [#736](https://github.com/elija-7580/Based/issues/736) · [#737](https://github.com/elija-7580/Based/issues/737)

## Kontoschutz

Entwicklungsbranch · Sperre und Fehlversuche mit anschließendem Erfolg haben getrennte Regeln. Testuhr, getrennte Bereiche, Wiederholung, SQLite-Neustart, Rollenentzug und Ausfall der Auswertung wurden geprüft. [Code](../../apps/server/src/security-notifications.ts) · [Prüfung](../../apps/server/test/audit.test.ts)

Entwicklungsbranch · Im geöffneten Serverprotokoll sehen Berechtigte bestätigte Sperren, wiederholte Ablehnungen und Fehlanmeldungen mit anschließendem Erfolg. Bei erteilter Berechtigung meldet ein offener Hintergrundtab neue dringende Ereignisse. [Meldungstest](../../apps/web/src/shell/securityAlerts.test.ts) Die Anzeige aktualisiert sich alle 45 Sekunden. [Code](../../apps/server/src/security-notifications.ts) · [Prüfung](../../apps/server/test/audit.test.ts)

Zugänge über Tresore verwenden, App-Passwörter verwalten und Ereignisse im Aktivitätsprotokoll nachsehen.

Einstieg und Belege · [vaults.ts](../../apps/server/src/vaults.ts) · [secrets.spec.ts](../../apps/web/e2e/secrets.spec.ts) · [activity-log.spec.ts](../../apps/web/e2e/activity-log.spec.ts) · [app-pass.spec.ts](../../apps/web/e2e/app-pass.spec.ts)

Tickets · [#590](https://github.com/elija-7580/Based/issues/590) · [#853](https://github.com/elija-7580/Based/issues/853) · [#854](https://github.com/elija-7580/Based/issues/854) · [#856](https://github.com/elija-7580/Based/issues/856) · [#857](https://github.com/elija-7580/Based/issues/857)

## Speicherung und Sync

Entwicklungsbranch · Hat ein anderes Fenster den früheren Ablageort eines Blocks in diesen Block verschoben und ist das im eigenen Fenster schon angekommen, lassen ⌘Z und ⇧⌘Z den Block an seinem jetzigen Platz. Eine im selben Schritt wiederhergestellte Spalte kommt trotzdem zurück. Enthält sie inzwischen fremde Blöcke, bleibt sie beim erneuten Löschen erhalten. Bleibt dadurch der ganze Schritt stehen, ändert dieser Tastendruck nichts, erst der nächste nimmt den älteren Schritt zurück. Noch offen: Verschieben zwei Fenster fast gleichzeitig Blöcke ineinander, wurde der frühere Ablageort anderswo gelöscht oder nimmt ⌘Z eine neue Seite oder Datenbank zurück, in die ein anderes Fenster schon etwas eingefügt hat, können Blöcke unerreichbar werden. [Store](../../packages/core/src/store/store.ts) · [Kreise und Erreichbarkeit](../../packages/core/test/undo-merge.test.ts) · [Zwei Fenster](../../apps/web/src/worker/windows.test.ts)

Entwicklungsbranch · In Web-Fenstern am selben Worker kann man bei „Limit to 1 page“ direkt nach einer zurückgenommenen Unteraufgabe eine neue anlegen. Bleibt die erste wegen einer Erwähnung erhalten, löst der Worker ihre Verbindung zur übergeordneten Aufgabe im selben Schritt. Die neue Wahl gilt nur für die eigene Rücknahme. Bei einer abweichenden fremden Wahl oder wenn sich die übergeordnete Aufgabe dazwischen auch sonst geändert hat, bleibt der Konflikthinweis. [Zusammenführen](../../packages/core/src/store/merge-edit.ts) · [Gegenseite](../../apps/web/src/worker/keptDrafts.ts) · [Zwei Fenster und Schreibfehler](../../apps/web/src/worker/windows.test.ts)

Der optionale [schnelle Erstabgleich](../sync-protocol.md) bleibt auf dem Server standardmäßig aus. Bei aktivierter Option werden zwischenzeitlich geänderte lokale Daten beim Eintreffen einer vorgezogenen Antwort berücksichtigt. [Server- und Clienttests](../../apps/server/test/first-pull.test.ts)

Kommt ein großer Abgleich in mehreren Teilen an, zeigt eine Seite, deren Text noch aussteht, „Opening…“ oder ohne Verbindung „This page isn’t on this device yet“. Sie sieht nicht leer aus. Das gilt auf jedem Server. Eine leere Seite, die schon auf dem Gerät war, bleibt dabei beschreibbar, auch wenn sie gerade offen ist oder umbenannt wird. Neue eigene Seiten, Unterseiten, Zeilen, Kopien und umgewandelte Absätze sind währenddessen sofort beschreibbar. [Code](../../apps/web/src/shell/MissingPage.tsx) · [Abgleich](../../apps/server/test/first-pull.test.ts) · [Meldung an die Fenster](../../apps/web/src/worker/text-waiting.test.ts) · [Browser](../../apps/web/e2e/first-load.spec.ts) · [Vorher](../design/screens/archive/first-load/offline-1280x820-light.png) · [Nachher](../design/screens/first-load/offline-1280x820-light.png)

Entwicklungsbranch · Bei einer unerwarteten Identität an derselben Serveradresse hält der Sync lokale Änderungen zurück. Ein Wechsel zwischen vollständigen Teamprofilen bleibt offen. [Code](../../packages/sync/src/client.ts) · [Prüfung](../../packages/sync/test/recovery.test.ts)

Ist die Platte des Geräts voll, bleibt Getipptes auch bei gemeinsam offenen Seiten erhalten und wird gespeichert, sobald Platz ist. Wird die App vorher hart beendet, kann es fehlen. [Code](../../apps/web/src/worker/host.ts) · [Dauertest](../../apps/web/src/worker/live-text-soak.test.ts) · [Einzelfälle](../../apps/web/src/worker/store-safety.test.ts)

Lokal arbeiten, Geräte koppeln, Änderungen und Anhänge abgleichen. Nach Unterbrechungen erneut verbinden und Sicherungen wiederherstellen.

Einstieg und Belege · [src](../../packages/sync/src) · [two-devices.spec.ts](../../apps/web/e2e/two-devices.spec.ts) · [storage-loss.spec.ts](../../apps/web/e2e/storage-loss.spec.ts) · [second-tab.spec.ts](../../apps/web/e2e/second-tab.spec.ts) · [backups.spec.ts](../../apps/web/e2e/backups.spec.ts) · [bad-connection.spec.ts](../../apps/web/e2e/bad-connection.spec.ts)

Tickets · [#578](https://github.com/elija-7580/Based/issues/578) · [#602](https://github.com/elija-7580/Based/issues/602) · [#604](https://github.com/elija-7580/Based/issues/604) · [#670](https://github.com/elija-7580/Based/issues/670) · [#672](https://github.com/elija-7580/Based/issues/672) · [#781](https://github.com/elija-7580/Based/issues/781) · [#978](https://github.com/elija-7580/Based/issues/978) · [#958](https://github.com/elija-7580/Based/issues/958) · [#976](https://github.com/elija-7580/Based/issues/976) · [#984](https://github.com/elija-7580/Based/issues/984) · [#985](https://github.com/elija-7580/Based/issues/985) · [#993](https://github.com/elija-7580/Based/issues/993) · [#994](https://github.com/elija-7580/Based/issues/994) · [#998](https://github.com/elija-7580/Based/issues/998) · [#999](https://github.com/elija-7580/Based/issues/999) · [#1008](https://github.com/elija-7580/Based/issues/1008) · [#1011](https://github.com/elija-7580/Based/issues/1011)

## Mac und CLI

Desktop-App mit lokalen Ordnern, Systemberechtigungen und Terminalzugang nutzen. Die CLI kann Seiten suchen, lesen und schreiben.

Entwicklungsbranch · Unter Settings → **Sync & server**, About → **Updates** und nach der Suche nach App-Updates den eigenen Server aktualisieren: Bestätigung mit alter und neuer Version, Sicherung, Bau, Neustart, Prüfung und bei einem Fehler zurück. Beim Senden des Pakets muss die App offen bleiben, danach läuft das Update auf dem Server weiter, auch wenn sie schließt. Nur in der Mac-App mit eingerichtetem ssh-Zugang und nur für Server mit Quelle in `src/`; Web, iPhone und Android zeigen nichts. Pakete gibt es erst nach einer Freigabe im Repo. Mit nachgestelltem ssh und Docker geprüft, noch nicht mit der gebauten App an einem echten Server. [Anleitung](../server-update.md) · [Code](../../apps/desktop/sidecar/server-update/index.mjs) · [Server-Test](../../apps/desktop/test/server-update-script.test.mjs) · [Browsertest](../../apps/web/e2e/server-update.spec.ts) · [Bild hell](../design/screens/server-update/offer-light.png) · [Bild dunkel](../design/screens/server-update/restart-dark.png)

Einstieg und Belege · [desktop](../../apps/desktop) · [src](../../apps/cli/src) · [mac-access.spec.ts](../../apps/web/e2e/mac-access.spec.ts) · [mac-review.spec.ts](../../apps/web/e2e/mac-review.spec.ts) · [shortcuts.spec.ts](../../apps/web/e2e/shortcuts.spec.ts)

Tickets · [#606](https://github.com/elija-7580/Based/issues/606) · [#608](https://github.com/elija-7580/Based/issues/608) · [#617](https://github.com/elija-7580/Based/issues/617) · [#625](https://github.com/elija-7580/Based/issues/625) · [#649](https://github.com/elija-7580/Based/issues/649) · [#1025](https://github.com/elija-7580/Based/issues/1025)

## iPhone und iPad

Workspace verbinden, mobil blättern und schreiben, Tabellen und Chats bedienen, Inhalte teilen. Browseremulation und native App getrennt prüfen.

Einstieg und Belege · [ios](../../apps/mobile/ios) · [UITests](../../apps/mobile/ios/UITests) · [Tests](../../apps/mobile/ios/Tests) · [ipad-touch.spec.ts](../../apps/web/e2e/ipad-touch.spec.ts) · [phone-native-drafts.spec.ts](../../apps/web/e2e/phone-native-drafts.spec.ts) · [phone-native-table.spec.ts](../../apps/web/e2e/phone-native-table.spec.ts) · [phone-joining.spec.ts](../../apps/web/e2e/phone-joining.spec.ts)

Tickets · [#609](https://github.com/elija-7580/Based/issues/609) · [#610](https://github.com/elija-7580/Based/issues/610) · [#611](https://github.com/elija-7580/Based/issues/611) · [#612](https://github.com/elija-7580/Based/issues/612) · [#618](https://github.com/elija-7580/Based/issues/618) · [#620](https://github.com/elija-7580/Based/issues/620) · [#680](https://github.com/elija-7580/Based/issues/680) · [#681](https://github.com/elija-7580/Based/issues/681) · [#983](https://github.com/elija-7580/Based/issues/983) · [#995](https://github.com/elija-7580/Based/issues/995)

## Android

Seiten, Datenbanken, Kalender und Chat mobil verwenden, Sprache erfassen. Native Nachweise stehen in androidTest und test, Telefon-Webtests prüfen nur den Webpfad.

Eine Datenbank über ihren Titel oder „Rename…“ im Seitenmenü umbenennen, auch in der iPhone-App über das Menü. Ein Name, der inzwischen woanders geändert wurde, wird nicht überschrieben. „/table“ legt auf dem Telefon eine Datenbank an, die als Tabelle offen steht. Belege · `database` in [BasedUITest.kt](../../apps/android/app/src/androidTest/java/com/friedrichulrich/based/BasedUITest.kt), [NativeName.test.tsx](../../apps/web/src/mobile/NativeName.test.tsx), [pageText.test.ts](../../apps/web/src/mobile/pageText.test.ts)

Einstieg und Belege · [src](../../apps/android/app/src) · [androidTest](../../apps/android/app/src/androidTest) · [test](../../apps/android/app/src/test) · [phone-writing.spec.ts](../../apps/web/e2e/phone-writing.spec.ts) · [phone-voice-server.spec.ts](../../apps/web/e2e/phone-voice-server.spec.ts)

Mit 200 % Schrift und Vorleser bedienen. Ziele ab 48 dp, ein Wochenbeginn in Kalender und Datumsauswahl. Gemessen sind Home mit 200 % Schrift, eine Datenbank, das Blatt für ein Datum (auch 360 dp breit) und das Menü eines Kommentars; die übrigen Ansichten nicht. Belege · `looks`, `narrow`, `row` und `views` in BasedUITest.kt, [DaysTest.kt](../../apps/android/app/src/test/java/com/friedrichulrich/based/DaysTest.kt), [nativeBars.test.ts](../../apps/web/src/mobile/nativeBars.test.ts). TalkBack am Gerät offen.

Rückfragen ohne Rückweg heißen „Delete forever“ und sind kein blauer Knopf, bei großer Schrift steht „Deny“ darüber. Beim Präsentieren zeigt das Whiteboard nur den Rahmen, auch für den Vorleser. Vorlagen haben dasselbe Zeichen wie am iPhone. Belege · `requests`, `board` und `looks` in BasedUITest.kt, [ApprovalTest.kt](../../apps/android/app/src/test/java/com/friedrichulrich/based/ApprovalTest.kt), [BoardGraphTest.kt](../../apps/android/app/src/test/java/com/friedrichulrich/based/BoardGraphTest.kt).

In Adresszeilen (Mail, Formulare) weitertippen, während die vorige Adresse noch geprüft wird: Kein Buchstabe geht verloren. Rückgängig und Wiederholen an der Tastatur gelten auch für das, was gesendet wird. Belege · [PeopleLineTest.kt](../../apps/android/app/src/test/java/com/friedrichulrich/based/PeopleLineTest.kt), `addresses` und `addressUndo` in BasedUITest.kt. Mit Gboard und Samsung-Tastatur am Gerät offen.

Tickets · [#613](https://github.com/elija-7580/Based/issues/613) · [#619](https://github.com/elija-7580/Based/issues/619) · [#626](https://github.com/elija-7580/Based/issues/626) · [#682](https://github.com/elija-7580/Based/issues/682) · [#997](https://github.com/elija-7580/Based/issues/997) · [#1002](https://github.com/elija-7580/Based/issues/1002)

## Watch und Widgets

Auf der Uhr Eingaben aufnehmen und über das Telefon übertragen. Komplikationen und Aufnahmezustand sind vom freien Widget auf dem Startbildschirm zu unterscheiden.

Einstieg und Belege · [watch](../../apps/watch) · [Tests](../../apps/watch/Tests) · [phone-voice-server.spec.ts](../../apps/web/e2e/phone-voice-server.spec.ts)

Tickets · [#621](https://github.com/elija-7580/Based/issues/621) · [#646](https://github.com/elija-7580/Based/issues/646)

## Einstellungen und Bedienbarkeit

Einstellungen suchen, Sprache und Darstellung anpassen, Tastatur und reduzierte Bewegung verwenden. Größen und Kontrast je Plattform prüfen.

Einstieg und Belege · [Settings.tsx](../../apps/web/src/screens/Settings.tsx) · [ui](../../packages/ui) · [design-tokens](../../packages/design-tokens) · [settings-search.spec.ts](../../apps/web/e2e/settings-search.spec.ts) · [settings-region.spec.ts](../../apps/web/e2e/settings-region.spec.ts) · [keyboard.spec.ts](../../apps/web/e2e/keyboard.spec.ts) · [a11y.spec.ts](../../apps/web/e2e/a11y.spec.ts) · [motion.spec.ts](../../apps/web/e2e/motion.spec.ts) · [theme.spec.ts](../../apps/web/e2e/theme.spec.ts) · [native-feel.spec.ts](../../apps/web/e2e/native-feel.spec.ts)

Tickets · [#596](https://github.com/elija-7580/Based/issues/596) · [#605](https://github.com/elija-7580/Based/issues/605) · [#653](https://github.com/elija-7580/Based/issues/653) · [#850](https://github.com/elija-7580/Based/issues/850) · [#859](https://github.com/elija-7580/Based/issues/859) · [#895](https://github.com/elija-7580/Based/issues/895)

## Betrieb und Qualität

Server selbst betreiben, Beta-Daten laden, Diagnoseberichte auswerten und große Workspaces messen. Der interne Build ist keine öffentliche Freigabe.

Einstieg und Belege · [app.ts](../../apps/server/src/app.ts) · [startup-perf.spec.ts](../../apps/web/e2e/startup-perf.spec.ts) · [database-perf.spec.ts](../../apps/web/e2e/database-perf.spec.ts) · [beta-data.spec.ts](../../apps/web/e2e/beta-data.spec.ts) · [crash-report.spec.ts](../../apps/web/e2e/crash-report.spec.ts)

Tickets · [#607](https://github.com/elija-7580/Based/issues/607) · [#623](https://github.com/elija-7580/Based/issues/623) · [#627](https://github.com/elija-7580/Based/issues/627) · [#628](https://github.com/elija-7580/Based/issues/628) · [#647](https://github.com/elija-7580/Based/issues/647) · [#668](https://github.com/elija-7580/Based/issues/668) · [#671](https://github.com/elija-7580/Based/issues/671) · [#673](https://github.com/elija-7580/Based/issues/673) · [#678](https://github.com/elija-7580/Based/issues/678) · [#901](https://github.com/elija-7580/Based/issues/901) · [#1013](https://github.com/elija-7580/Based/issues/1013) · [#1016](https://github.com/elija-7580/Based/issues/1016)

## Website

Produktseiten, Dokumentation und Warteliste veröffentlichen. Die öffentliche Website ist von privaten Workspaces getrennt.

Auf der [Preisseite](../../apps/website/src/next/pages/more.mjs) lassen sich drei Beispielkombinationen oder einzelne Abos auswählen und die Sitzplätze je Tool anpassen. Der [Rechner](../../apps/website/src/next/client/site.mjs) zeigt monatliche und jährliche Listenpreise vor Steuern, ohne Server- und KI-Kosten. Nur auf der Website mit JavaScript. [Browsertest](../../apps/web/e2e/website-pricing.spec.ts)

Einstieg und Belege · [src](../../apps/website/src) · [site.test.mjs](../../apps/website/test/site.test.mjs)

Tickets · [#659](https://github.com/elija-7580/Based/issues/659) · [#669](https://github.com/elija-7580/Based/issues/669) · [#852](https://github.com/elija-7580/Based/issues/852) · [#858](https://github.com/elija-7580/Based/issues/858) · [#894](https://github.com/elija-7580/Based/issues/894)
