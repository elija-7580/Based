# Parität alter Editor (BlockNote) ↔ neuer Block-Editor (ADR 0016, E8)

Stand 14.11.2026 (BSD-407 Teil 6). Grundlage: `replica/features.csv`, Bereiche `blocks` und `editor`. „ja“ = im neuen Editor gebaut
und mit E2E (Chromium + WebKit) geprüft, „teils“ = Grundfunktion da, Lücke in der Notiz, „nein“ = fehlt.
E8 (Standard umschalten, BlockNote entfernen) erst, wenn alle `must`/`should` hier „ja“ sind **und** Elija den
neuen Editor auf dem Mac abgenommen hat.

## Blöcke

| Funktion | Prio | Neu | Notiz |
| --- | --- | --- | --- |
| Text, H1–H3, H4 | must | ja | H4 über `#### ` |
| Listen (• / 1. a. i.), To-do, Toggle, Zitat | must | ja | |
| Toggle-Überschriften | should | ja | Slash „Toggle heading 1–3“, Enter am Ende legt das erste Kind an |
| Callout mit Icon und Farbe | must | ja | Icon über Emoji-Picker, Farbe über Blockmenü |
| Trenner | must | ja | |
| Code mit Sprache und Hervorhebung | must | ja | Sprachwahl mit Suche, Hervorhebung über CSS Highlight API; Leiste mit „Wrap code“ (Standard ohne Umbruch wie Notion, BSD-340; `wrap: true` im Record) und „Copy code“ seit Teil 6.2 |
| Block-Gleichung | should | ja | |
| Inline-Gleichung | should | ja | Anlegen („/Inline equation“), Bearbeiten per Klick, leer entfernt, Anzeige mit KaTeX (14.11.) |
| Bild (Upload, Link, Unterschrift) | must | ja | Upload, Einfügen, Ablegen, Breite, Unterschrift; Bild per Link seit 14.11.; Ausrichtung links/Mitte/rechts (`props.align`), Bildleiste (Caption, Ersetzen, Herunterladen, Vollbild), Breite an beiden Rändern seit Teil 6.3 |
| Video, Audio, Datei, PDF | should | ja | Hochladen und Anzeige; PDF mit Vorschau seit 14.11. |
| Web-Bookmark mit Vorschau | should | ja | Link-Feld und Karte; „Fetch preview“ (`fetchLinkPreview`, nur auf Klick) seit 14.11. |
| Embed | could | ja | bekannte Anbieter (YouTube, Vimeo, Loom, Figma, …) als iframe, sonst Karte (14.11.) |
| Inhaltsverzeichnis | should | ja | |
| Breadcrumb-Block | could | nein | |
| Spalten 2–5 | should | ja | Slash „2–5 columns“, Ziehen, Breite ziehen |
| Einfache Tabelle | should | ja | Seit 28.12.2026 wie in Notion bedienbar: Griffe zum Ziehen und für das Menü, Mehrfachauswahl, Breiten, „+“ an den Rändern, Farben, Kopfzeile und Kopfspalte, Formatierung, Links, Erwähnungen und Formeln in Zellen, Einfügen aus Excel und Google Sheets; seit 1.1.2027 „Turn into database“ im Blockmenü. Aussehen und Tasten: `docs/design/elements.md`, „Einfache Tabelle“ |
| Synced Block | could | ja | Original und Kopie zeigen und bearbeiten; „Copy and sync“ im Blockmenü und Einfügen von `based-sync:` (14.11.) |
| Button-Block | could | ja | Teil 6.5: Klick führt die Schritte aus (Insert blocks, Add page to, Open page, Open added page, Open link, Show confirmation; `runButton` im Kern), „Edit“ mit Schritten und Vorlage, Slash „Button“ |
| Unterseite im Inhalt | must | ja | |
| HTML-/Mermaid-Vorschau | should | ja | Mermaid; HTML-Vorschau im abgeschotteten Rahmen seit 14.11. |
| Inline-Datenbank | must | ja | über `renderDatabase` |
| Meeting-Block | — | ja | BSD-407 Teil 5 (14.11.): Aufnahme, Notizen mit Zeitmarken, Wiedergabe, Transkript, Zusammenfassung, Kontext, Sprecher; gleiche Records wie der alte Editor |
| Whiteboard | — | teils | Eigene Board-Seite statt Block (BSD-264, 17.11.): Fläche, Zettel, Rechteck, Auswahl, Undo; Stift (BSD-265), Text (BSD-266), Verbindungen (BSD-267) fehlen; auf beta ausgeblendet |

## Bearbeiten

| Funktion | Prio | Neu | Notiz |
| --- | --- | --- | --- |
| Slash-Menü mit Suche | must | ja | |
| Markdown-Kürzel, Inline-Markdown | must | ja | |
| Enter, ⌫, Tab/⇧Tab, Pfeile, ⇧Enter | must | ja | |
| Fett, kursiv, unterstrichen, durchgestrichen, Code, Links ⌘K | must | ja | |
| Text- und Hintergrundfarbe im Text | must | ja | Formatleiste „A“ |
| Blockfarbe | should | ja | Blockmenü „Color“ |
| Turn into | must | ja | Blockmenü, ⌘⌥0–8 |
| Turn into page (⌘⌥9) | should | ja | Blockmenü „Page“ und ⌘⌥9, gleiche ID (14.11.) |
| Blockmenü (Löschen, Duplizieren, Verschieben, Farbe, Link) | must | ja | Suchfeld, „Move to“ (⌘⇧P) in andere Seite seit 14.11. (BSD-407); Icons, Kopf (Blocktyp), Fuß (Wortzahl), Untermenüs „Turn into“/„Color“ und Glas wie das Seitenmenü seit Teil 6.1 |
| Griff ziehen, Verschachteln, Spalten | must | ja | |
| Blockauswahl (Esc, ⇧↑/↓, Rechteck) | should | ja | |
| ⌘⇧↑/↓, ⌘D | should | ja | |
| Alle Toggles auf/zu (⌘⌥T) | could | ja | |
| Undo/Redo | must | ja | ein Schritt je Befehl, Tippen zusammengefasst |
| Einfügen (Markdown, HTML, Notion, Based-intern) | must | ja | |
| URL einfügen als Bookmark/Erwähnung | could | ja | URL über Auswahl → Link; nackte URL in leerer Zeile → Bookmark (14.11.) |
| Blöcke als Markdown kopieren | should | ja | ⌘C bei Blockauswahl und Blockmenü „Copy as Markdown“ (14.11.) |
| Suchen in der Seite (⌘F) | could | ja | FindBar arbeitet auf dem DOM |
| @-Erwähnung (Seite, Datum) | must | ja | Personen fehlen (ein Nutzer); seit Teil 6.4: „New page“ (Unterseite, erwähnt), Datum aus dem Wert, Wochentage, getippte Daten, „remind …“, Wähler an der Erwähnung (Ende, Uhrzeit, Remind me) |
| `[[`-Seitenlink | should | ja | `[[` öffnet die Seitensuche (nur Seiten), 14.11. |
| Titel ↔ erste Zeile | must | ja | |
| Platzhalter je Blocktyp | should | ja | |
| Ask AI in der Formatleiste | — | ja | Teil 6.6: Leertaste auf leerer Zeile (mit Modell), Slash „Ask AI“, Formatleiste „Ask AI“ (Improve, Fix, Shorter, Summarize); Insert/Replace je ein Undo-Schritt; nur mit AI-Schalter an |
| Markierten Text im Chat fragen | — | ja | 28.12.: „Ask in chat“ in Formatleiste, Leseleiste und Blockmenü, ⌘J; Zeile „Looking at“ nennt die Stelle, `blocks/picked.ts`; nur mit AI-Schalter an, nicht am Telefon |
| Echtzeit-Text, Präsenz | — | ja | E7, Dokument `text:<seite>` |

## Nächste Schritte bis E8

1. Lücken oben mit Prio `must`/`should` schließen: Bild per Link, Bookmark-Vorschau, Inline-Gleichung bearbeiten,
   Turn into page, Tabelle vollständig, HTML-Vorschau, Blockmenü-Suche, Copy as Markdown.
2. Meeting- und Whiteboard-Block portieren (Swift-/BlockNote-Komponenten als Vorlage, eigene Komponenten).
3. Die Editor-E2E des alten Editors (`editor-*.spec.ts`, `native-free`, `block-link`, …) gegen den neuen Editor
   umschreiben (Selektoren `.bx2-*` statt `.bn-*`).
4. Mac-Abnahme durch Elija → Schalter-Standard auf „neu“ → BlockNote, `mapping/bn.ts`, y-prosemirror und das
   Seiten-Dokument `page:` entfernen (Server-DocSession bleibt, bis keine alten Clients mehr schreiben).

## Lückenliste BSD-407 (BlockNote entfernen), Stand 14.11.2026

Entscheidung Elija 14.11.: BlockNote wird gelöscht, gebaut wird nur noch der Block-Editor. Damit fällt die
Mac-Abnahme vor E8 weg; Bedingung bleibt „must/should = ja“ und alle Editor-E2E grün gegen den neuen Editor.
Teile (jeder Teil für sich grün, eigener Commit „BSD-407 Teil n“):

| Teil | Inhalt | Stand |
| --- | --- | --- |
| 1 | Diese Liste | erledigt 14.11. |
| 2a | Blockmenü: Suchfeld, „Copy as Markdown“ | erledigt 14.11. |
| 2b | Blockmenü „Move to“ (MovePicker wiederverwenden), Turn into page (⌘⌥9) | erledigt 14.11. |
| 2c | Inline-Gleichung anlegen/bearbeiten, `[[`-Seitenlink, nackte URL → Bookmark | erledigt 14.11. |
| 2d | Bild per Link, Bookmark-Vorschau (`fetchLinkPreview`), Embed als iframe, PDF-Vorschau | erledigt 14.11. |
| 2e | Tabelle vollständig (Formatierung in Zellen, Zeile/Spalte löschen), HTML-Vorschau | Zeile/Spalte löschen und HTML-Vorschau erledigt 14.11.; Formatierung in Zellen offen |
| 2f | Meeting-Block, Whiteboard, Button-Aktionen, „Copy and sync“ (Synced Block anlegen) | „Copy and sync“ erledigt 14.11.; Meeting erledigt 14.11. (Teil 5, unten); Button erledigt (Teil 6.5); Whiteboard als eigene Board-Seite teilweise (BSD-264, 17.11.) |
| 2g | Menüs und Formatleiste aus `@based/ui/astryx` statt eigener `.bx2-menu`-Knöpfe (BSD-349 geht darin auf) | Blockmenü erledigt (Teil 6.1); Formatleiste erledigt 15.11. (BasedIconButton mit aria-pressed, Blocktyp mit Turn into wie im Blockmenü, Inline-Code, Inline-Gleichung, Link, Textfarbe als Menüzeilen; BSD-341/342) |
| 3 | Block-Editor ist Standard (neuer Schlüssel `based.legacyEditor`, alter Schalter `based.newEditor` wird einmalig entfernt); Specs auf `getByTestId("block-editor")`/`.bx2-*` umgestellt, Rest gepinnt (unten) | erledigt 14.11. |
| 4a | Alter Editor aus dem Client: `ui/PageEditor.tsx` und seine Helfer, Notausgang „Old editor (BlockNote)“, `@blocknote/ariakit`, Seiten-Dokument `page:` im Web-Client, ProseMirror-Sonde und -Bündel; gepinnte Specs umgeschrieben oder gelöscht; Lücken geschlossen (unten) | erledigt 15.11. |
| 4b | Kopfloser Konverter ohne React (`schema/` nur noch `@blocknote/core`), `@blocknote/react` löschen | erledigt 16.11. (`schema/specs.ts` mit `createBlockSpec`/`createInlineContentSpec` und Platzhalter-DOM; alte React-Ansichten `blocks.tsx`, `inline.tsx`, `meeting.tsx`, `ui/ButtonBlock.tsx` gelöscht; `test/converter-golden.test.ts` hält das Y-XML jedes Blocktyps und des Swift-Korpus fest – gleich wie mit dem React-Schema) |
| 4c | Server: Dokumente `page:` (DocSession, Konverter) abschalten, wenn keine alten Clients mehr schreiben; dann `@blocknote/core`, `mapping/bn.ts`, y-prosemirror löschen – **erledigt 16.11.**: 4c-1 Server weist `page:` ab; 4c-2 `schema/` (außer Mermaid → `blocks/mermaid.ts`), `mapping/`, `yjs/session.ts`, `yjs/xmldiff.ts`, `headless-api.ts` und ihre Tests gelöscht, `@blocknote/core`, `y-prosemirror`, `prosemirror-*` aus `@based/editor`; Präfixe in `blocks/prefixes.ts`, Y-Ablage in `yjs/ydoc-store.ts`, `CollabBinder` nimmt standardmäßig `text:<id>` | offen (Schicht A, Server) |

BSD-364 (PageEditor.tsx aufteilen) wird mit Teil 4 hinfällig: die Datei wird gelöscht.

## Teil 3 (14.11.2026): Block-Editor ist Standard

- **Schalter:** `legacyEditorPref` (`based.legacyEditor`, Standard aus) in `apps/web/src/shell/storage.ts`; der frühere
  Schlüssel `based.newEditor` (Standard „aus“) gilt nicht mehr und wird beim Start einmalig gelöscht
  (`migrateEditorPref`, aufgerufen in `connectEditor`). Damit bekommen auch Geräte, auf denen „New editor“ bewusst
  oder unbewusst aus war, den Block-Editor – Web und Desktop gleich (Tauri lädt denselben Web-Client).
  Notausgang: Settings → Diagnostics → For developers → „Old editor (BlockNote)“ (wirkt beim Öffnen einer Seite).
  Test: `apps/web/e2e/editor-default.spec.ts`.
- **Vor dem Umschalten geschlossen** (sonst Alltag kaputt oder Daten unsichtbar): Klick auf eine Seiten-Erwähnung
  öffnet die Seite; Erwähnungen zeigen Icon, Titel live und „in Trash“/„deleted“; `[[Titel]]` fertig getippt wird
  zur Erwähnung (vorhandene oder neue Seite); „Linked view of database“, „Mermaid diagram“ und „HTML“ im Slash-Menü;
  ⇧⌘V fügt Klartext ein; Doppelklick zeigt ein Bild groß; Bild mit Datei, die (noch) nicht auf dem Gerät ist, zeigt
  den Platzhalter der Hülle statt „Add an image“; schwebende Gliederung; Überschriften haben die Rolle `heading`;
  Rechtschreibprüfung folgt der Einstellung; Formel-Block zeigt beim Tippen die Vorschau; farbiger Callout füllt
  seinen Kasten; Klick in eine Einbettung beendet die Blockauswahl; Zitat-Sprung (Agent) und F6 finden den Block-Editor.
- **Einfache Tabelle im gemeinsamen Format:** Der Block-Editor schrieb bis Teil 2 die Zellen flach in
  `table.props.cells` und zeigte importierte Tabellen (Zeilen-Records `tableRow` mit `cells`, wie Swift, alter Editor,
  Markdown-/Notion-/Word-Import) leer an. Jetzt liest und schreibt er nur noch Zeilen-Records (Kern
  `editor/commands/table.ts`); alte flache Tabellen werden gelesen und beim ersten Bearbeiten überführt.
- **Seiten mit Meeting-Block** öffneten bis Teil 5 im alten Editor (`pageHasMeeting`, entschieden beim Öffnen) –
  seit Teil 5 (unten) im Block-Editor.
- **Nichts geht verloren:** Blöcke ohne Bearbeitung im Block-Editor (Meeting mit Abschnitten und Transkript,
  Button mit Aktionen, Breadcrumb) werden angezeigt und nie umgeschrieben. Tabellenzellen werden mit
  Formatierung bearbeitet (seit 28.12.2026, `setTableCellRuns`; Handy-Hülle weiter `setTableCell`). Nach Undo/Redo bleibt der Fokus im Editor (vorher ging ⌘⇧Z nach einem
  zurückgenommenen Einfügen ins Leere). Tests: `apps/web/e2e/editor-passthrough.spec.ts` (auch Notion-Import-Rundreise: Öffnen und
  Klicken ändert keine Records), `packages/core/test/editor-table-cell.test.ts`.

### Lücken des Block-Editors (bleiben im alten Editor, Notausgang)

| Funktion | Stand im Block-Editor |
| --- | --- |
| Synced Block: Unsync, Hinweis bei Original im Papierkorb | nicht geprüft (Copy and sync geht) |
| Formatierung in Tabellenzellen | Klartext-Bearbeitung, vorhandene Formatierung bleibt erhalten |

## Teil 5 (14.11.2026): Meeting-Block im Block-Editor

- **Gleiche Records, kein Format-Wechsel:** Meeting-Block (`props.meeting`, Titel als Text), Abschnitte `meetingSection`
  „notes“/„summary“, Transkript-Chunks (`transcript`, `props.segments`), Notizen mit `meetingTime` – wie BSD-226 und Swift.
  „/meet“ (Slash „Meeting notes“) legt Meeting und Abschnitte im Kern an (`insertMeetingAfter`, ein Undo-Schritt) plus
  eine leere erste Notiz, in die die Schreibmarke kommt; „⌘N → Meeting notes“ wie bisher über `createMeeting`.
- **Ansicht** `packages/editor/src/blocks/meeting.tsx`: Kopf mit Titel, Aufnahme (Start/Pause/Stop, Tab-Audio in
  Chromium), Hinweis an alle, Status/Fehler, Kontext (Seite oder Notiz), Reiter Summary/Notes/Transcript
  (`BasedTabs`), Zeitmarken, Kontext und Sprecher als `BasedToken`, Knöpfe `BasedButton`, Menüs `BasedMenu`. Notizen und
  Zusammenfassung sind Blöcke dieses Editors (eigene Textfelder, Griff, Ziehen, Markdown-Kürzel); Aufnahme, Zeitstempel,
  Transkript und Zusammenfassung kommen unverändert aus `@based/brain` (MeetingRecorder) über den MeetingHost der App.
- **Seitenfluss:** `meeting` ist im Kern undurchsichtig (`OPAQUE_TYPES`): Pfeile, ⌫/Entf und die Blockauswahl gehen am
  Meeting vorbei, nicht in Notizen, Zusammenfassung oder Transkript; in den Notizen bleiben die Pfeile im Abschnitt.
- **Hänger-Breadcrumbs (BSD-418):** feste Namen `meeting start|pause|resume|stop|summarize|play|stop playback|tab`.
- **Ausnahme entfernt:** `apps/web/src/editorSlot.tsx` öffnet auch Meeting-Seiten im Block-Editor.
- Tests: `apps/web/e2e/meeting.spec.ts` (ohne Pin, beide Browser; Aufnahme nur Chromium – WebKit hat unter
  Playwright kein Fake-Mikrofon), darin Rundreise Block-Editor ↔ alter Editor (Records unverändert beim Öffnen, Notizen
  aus beiden Editoren bleiben) und ⌘N/Tastatur; `editor-passthrough.spec.ts`; `packages/core/test/editor-meeting.test.ts`.

## 14.11.2026: Aufzeichnung für „Report a problem“ im Block-Editor

- **Aufzeichnung** (`apps/web/src/shell/bugReport.ts`, Sonde `attachBlockEditorProbe` in `packages/editor/src/ui/probe.ts`):
  Tasten, Eingaben, IME, Einfügen, Zeiger und Fokus wie bisher; dazu je Seite die Transaktionen als `change` (Befehlsname
  wie „Typing“/„Split block“, Herkunft local/undo/redo/remote, je Block der Record danach oder „gelöscht“), Mausauswahl
  als `select` (Block + Offsets, Blockauswahl, `path` = Stelle im Baum) und Zwischenstände als Blockbaum
  `{ editor: "blocks", blocks }`. Records im Store sind unveränderlich – beim Tippen nur Verweise, der Baum entsteht
  erst beim Bündeln. Zwei Editoren derselben Seite melden jede Transaktion einmal. Hänger-Schritte (BSD-418) für
  Slash-Befehle („slash <Eintrag>“) und Blockmenü-Aktionen („block menu <Aktion>“) seit Teil 6.7.
- **Bündel:** `state.doc`/`state.blocks` = Blockbaum, `state.sel` = Schreibmarke bzw. Blockauswahl, Layout mit
  `.bx2-block` (Typ, ID, markiert), `.bx2-menu`, `.bx2-handle`. Text wird wie bisher ersetzt; Typen, IDs, `parent`,
  `sk`, Stempel, Farben und Record-Verweise bleiben (`STRUCTURAL_KEYS`).
- **Wiedergabe** (`apps/web/e2e/replay/`, Kern `packages/core/src/editor/recording.ts`): Baum mit neuen IDs laden,
  Modus „steps“ wendet die Records an; Modus „input“ spielt Tasten nach und wendet nur per Klick ausgelöste oder
  fremde Transaktionen als Records an. Blöcke, die die Wiedergabe selbst anlegt, findet die Auswahl über `path`.
- Tests: `packages/core/test/bug-report-blocks.test.ts`, `apps/web/e2e/report.spec.ts`, `apps/web/e2e/replay/replay.spec.ts`
  (Bündel `blocks-typing-basics-chromium|webkit`, erzeugt mit `record-sample.spec.ts`).

## Teil 4a (15.11.2026): alter Editor aus dem Client entfernt

- **Weg:** `packages/editor/src/ui/PageEditor.tsx`, `AIBox`, `mentions`, `paste`, `dragDrop`, `blockSelect`, `blockActions`,
  die ProseMirror-Sonde in `ui/probe.ts`, die Vite-Testseite des Pakets (`testpage/`, `e2e/`), `@blocknote/ariakit`,
  `@vitejs/plugin-react`. In der App: Notausgang (`based.legacyEditor` wird wie `based.newEditor` beim Start einmalig
  gelöscht, `migrateEditorPref`), das Seiten-Dokument `page:` (Echtzeit läuft über `text:<seite>`), die
  ProseMirror-Aufzeichnung („tr“/„yjs“) und ihre Wiedergabe-Bündel `typing-basics-*`. `styles.css` des Pakets enthält
  nur noch die gemeinsamen `.bx-*`-Flächen (Gliederung, Emoji-Wähler, Bildansicht, Hinweis …) und hängt jetzt am
  Block-Editor.
- **Bleibt bis 4b/4c:** `schema/` (BlockNote-Schema) und `mapping/` nur für den kopflosen Konverter des Servers
  (`@based/editor/headless`, alte `page:`-Dokumente von Geräten mit älterer App).
- **Lücken geschlossen:** Synced Block – „Original in <Seite>“, „Unsync“ (Kern `unsyncCopy`), Hinweis bei Original im
  Papierkorb, zweite Kopie auf derselben Seite abgelehnt mit Hinweis; Hinweis-Leiste am Editor (`editor-notice`, auch
  „Moved to …“); Turn into → Block equation (Kern `turnIntoEquation`); Slash „PDF“; hochgeladene Dateien stehen
  kanonisch in `asset` (Name, Typ, Größe) statt nur `url: based-asset:…` (`uploadedProps`; alte Blöcke werden weiter
  gelesen).
- **Specs:** `collab`, `editor-drag`, `editor-select`, `editor-callout-select` gelöscht (Block-Editor: `block-editor*.spec.ts`);
  `editor-parity` (15 Abläufe) und `editor-notion` (Formatleiste) auf den Block-Editor umgeschrieben; `editor-default`
  prüft beide alten Schlüssel; `report`, `replay/` nur noch Block-Editor; Meeting-Rundreise mit dem alten Editor entfällt.
- **Alte Daten:** `apps/web/e2e/editor-corpus.spec.ts` legt den Swift-Korpus (`fixtures/records/corpus.jsonl`, jeder
  Blocktyp, ein unbekannter Typ) unter eine Seite: jeder Block erscheint im Block-Editor, Öffnen und Neuladen ändern
  keinen Record. Dazu `editor-passthrough.spec.ts` (Meeting, Button, Tabelle mit Formatierung, Notion-Import).

### noch BlockNote (gepinnte Specs bis Teil 3 – mit Teil 4a erledigt)

Gepinnt über `apps/web/e2e/legacy-editor.ts` (`useLegacyEditor`, `pinLegacyEditor`) bzw. `legacyTest` aus
`e2e/replay/fixture.ts`. Teil 4 schreibt sie auf den Block-Editor um oder löscht sie mit der Funktion.

| Spec | Was gepinnt ist |
| --- | --- |
| `collab.spec.ts` | ganz – Echtzeit über `page:` (y-prosemirror); Block-Editor: `block-editor-collab.spec.ts` |
| `editor-drag.spec.ts` | ganz – Ziehen am BlockNote-Griff; Block-Editor: `block-editor.spec.ts` |
| `editor-select.spec.ts` | ganz – Maus-Auswahl in ProseMirror; Block-Editor: `block-editor.spec.ts` |
| `editor-callout-select.spec.ts` | ganz – nachgestellter BlockNote-Fehler (BSD-318) |
| `replay/replay.spec.ts`, `replay/record-sample.spec.ts` | die Bündel `typing-basics-*` (ProseMirror-Schritte); Block-Editor: `blocks-typing-basics-*` |
| `report.spec.ts` | 1 von 7 Tests – ⇧⌘B im alten Editor („tr“/„yjs“); dieselbe Prüfung läuft für den Block-Editor |
| `editor-parity.spec.ts` | 15 von 19 Tests (Erwähnungs-Menü, Gliederung, Synced Block, Blockmenü-Abläufe, Spalten, Uploads, Seiten-Optionen …) |
| `editor-notion.spec.ts` | 1 von 14 Tests (Formatleiste) |
