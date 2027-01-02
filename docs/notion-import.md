# Notion-Import für große Workspaces (Hybrid: ZIP + API)

Stand 18.12.2026 · BSD-317. Code: `packages/core/src/interop/notion-hybrid/`, Tests:
`packages/core/test/notion-hybrid.test.ts`, Benchmark: `packages/core/test/notion-hybrid-bench.test.ts`,
Oberfläche: `apps/web/src/components/NotionHybrid.tsx`, E2E: `apps/web/e2e/notion-hybrid.spec.ts`.

## Warum

Der reine API-Import braucht je Seite mindestens eine Anfrage `blocks/{id}/children` (und eine je verschachteltem
Block). Bei ~3 Anfragen/s sind 20.000 Seiten 3–8 Stunden. Der HTML-Export von Notion enthält denselben Inhalt als
Dateien – ohne Ratenlimit. Was dem Export fehlt, hat die API: Hierarchie, Eigenschaftstypen, Relationen, Ansichten
(Filter, Sortierung, Reihenfolge), Nutzer.

## Ablauf

1. **Struktur (API, Minuten).** Suche über alles Geteilte, je Datenbank Schema, Ansichten und Zeilen. Kein
   `blocks/children`. Die Hierarchie kommt aus dem `parent` jedes Objekts; liegt eine Seite in einem Block
   (Toggle, Spalte), sagt der Ordner im Export, zu welcher Seite sie gehört. Geschrieben wird in einem Schritt:
   Seitenleiste, Datenbanken, Ansichten, Zeilenwerte. Jede Seite merkt sich an sich selbst:
   `importPending` (`zip` | `api`), `notionEdited`, `notionParent`.
2. **Inhalt (ZIP, im Hintergrund).** Zuletzt bearbeitete Seiten zuerst; eine geöffnete Seite wird vorgezogen.
   Die Datei einer Seite wird über die Notion-ID im Dateinamen gefunden, flach gelesen (Unterseiten und
   Datenbanken sind nur Platzhalter an ihrer Stelle) und eingesetzt. Bis dahin ist die Seite gesperrt.
3. **Nachholen (API, gezielt).** Seiten, die im Export fehlen oder um den Export herum in Notion geändert wurden,
   kommen einzeln über `blocks/children` – jede steht im Bericht.

Fortsetzen: die Warteschlange ist die Menge der Seiten mit `importPending`. Nach einem Neustart ist sie wieder da;
ein kleiner lokaler Stand (`HybridImportState`) hält nur Phase, Zeitmarke und Bericht. Das ZIP muss dafür neu
gewählt werden (der Browser behält keine Dateirechte). Ein abgebrochener Struktur-Lauf beginnt neu, weil er erst
am Ende schreibt.

Delta: „Update from Notion“ sucht absteigend nach `last_edited_time` bis zur Zeitmarke des letzten Laufs, liest
für betroffene Datenbanken Schema und Ansichten neu und nur die geänderten Zeilen, und holt den Inhalt geänderter
Seiten über die API.

## Regeln

- Was in Based geändert wurde, gewinnt. Eine in beiden geänderte Seite bleibt unangetastet und steht als Konflikt
  im Bericht.
- Das gilt auch für importierte Datenbanken: eigene und geänderte Spalten, Optionen und Ansichten bleiben, Unverändertes folgt
  Notion, unveränderte Spalten und Ansichten, die es dort nicht mehr gibt, gehen. In Based Gelöschtes bleibt gelöscht, auch wenn
  ein Import dazwischen es nicht nannte. Woran der Import das erkennt, steht in
  [data-format.md](data-format.md) („Erneuter Import · Merkfelder“). Bei Importen von vor dem 26.12.2026 bleibt im Zweifel
  die Fassung in Based; der Bericht nennt die Anzahl.
- **Im Zweifel nie zusammenführen** (HTML und Markdown, GitHub #622). Eine Regel für Datenbanken, Zeilen und die Zuordnung von
  CSV-Zeile und Seite (`interop/identity.ts`):
  1. Haben beide Seiten eine Notion-ID, auch aus Datei- oder Ordnername, entscheidet nur sie.
  2. Fehlt sie auf einer Seite, muss der genaue Titel auf beiden Seiten genau einmal vorkommen, und kein Wert darf widersprechen.
     Leer gegen gefüllt ist kein Widerspruch. Umlaute, Emojis und Satzzeichen unterscheiden Titel. Datenbanken brauchen dazu
     gleiche Spalten und keine widersprechende Zeile unter den gemeinsamen. Gleiche Zeilen allein belegen keine Datenbank: Sie
     können in Notion umgezogen sein.
     Tragen gleichnamige Zeilen verschiedene Notion-IDs, sind es zwei Datenbanken. Kein Titel, „Untitled“ und „Ohne Titel“ belegen nichts,
     weder für Datenbanken noch für Zeilen.
  3. Gleichnamige Zeilen sind nur dann dieselben, wenn alle Werte gleich sind. Sonst verdoppelte jeder Import derselben Datei sie.

  Alles andere kommt neu dazu, und der Bericht nennt es („… nothing proves it is the same one …“). Zwei Werte sind gleich,
  wenn sie gleich geschrieben sind oder nach dem Spaltentyp dasselbe ergeben: Zahl, Datum, Kästchen, Datei (Adresse oder Pfad),
  Link (Ziel). Zeichen lässt der Vergleich nie weg: „1,5“ ist nicht „15“, „@Ada“ nicht „Ada“ (`interop/same-value.ts`).
  Eine Kennung in Based vergibt ein Import höchstens einmal (`onlyOnce`).
- **Verknüpfte Ansicht ohne Zeilen** (HTML): Sie zeigt eine andere Datenbank nur, wenn jede Zeile ihrer CSV dort mit gleichen
  Werten steht. Jede Spalte zählt, auch im Markdown-Export. Sonst wird sie eine eigene Tabelle mit den Zeilen aus der CSV.
- In Based auf eine andere Seite verschobene Blöcke bleiben dort, die alte Seite steht als `conflict` im Bericht. Verschiebt
  Notion einen Block, zieht er um, außer er wurde in Based geändert.
- Seiten werden nicht gelöscht, weil sie in Notion fehlen; ein voller Lauf meldet es. In Based Gelöschtes bleibt gelöscht.
- Abweichungen zwischen ZIP, API und Based werden nie still verworfen: `missingInZip`, `editedAfterExport`,
  `onlyInZip`, `titleDiffers`, `conflict`, `unmatchedDatabase`, `danglingRelation`, `deletedInNotion`,
  `unreadable`, `linkedViews`. Der Dialog zeigt je Art eine Zeile, „Copy report“ alle einzeln (ohne Token, ohne Inhalt).
- Nur der HTML-Export. „Markdown & CSV“ wird mit Erklärung abgelehnt (dafür bleibt der gewöhnliche ZIP-Import).
- Netz- und Serverfehler brechen einen Lauf ab, statt ein lückenhaftes Ergebnis zu schreiben; „Continue“ macht
  weiter. „Nicht gefunden / nicht geteilt“ ist eine Warnung. Ausnahme: antwortet Notion nur auf die Ansichten einer
  verknüpften Datenbank dauerhaft mit 5xx (und sonst normal), kommt dort eine Tabelle hin; im Bericht steht `linkedViews`.
- Verknüpfte Datenbanken: gibt Notion die Ansichten bei einem erneuten Lauf nicht mehr her, bleiben Block und Ansichten in
  Based stehen (`linkedViews`). Ein in Based auf eine andere Seite verschobener Block bleibt dort. Zeigt Notion denselben
  Container auf zwei Seiten (synchronisierter Block), bekommt jede Seite ihren eigenen Block mit eigenen Ansichten.
- Ein Filter wird nie enger als in Notion: lässt sich ein Teil nicht übertragen („ich“, unbekannte Person), fällt in einer
  „und“-Gruppe die Bedingung weg, in einer „oder“-Gruppe die ganze Gruppe. Der Bericht nennt die Ansicht und die Anzahl.
- Ein Datumsfilter relativ zu heute („vor einer Woche“) bleibt relativ. Kennt Based den Zeitraum nicht genau, nimmt der
  Import den nächstweiteren und nennt die Ansicht im Bericht. Gibt es keinen, fällt die Bedingung weg wie oben.
- Unvollständige Antworten gelten nie als vollständig: fehlt einer Antwort die Liste, die ID oder der Zeiger auf die nächste
  Seite, wird sie wiederholt und bricht dann den Lauf ab. Nennt Notion bei einer Quelle nur die ersten 10.000 Zeilen, liest der
  Import nach Erstellzeit weiter. Werte, die ein Seitenobjekt gekürzt nennt (ab 25 Personen, Erwähnungen, Relationen),
  werden einzeln nachgelesen.
- Lässt sich der Inhalt eines Blocks (z. B. eines Toggles) nicht lesen, bleibt der bisherige Unterbaum in Based stehen. Die
  Seite steht als `unreadable` im Bericht und trägt kein `notionEdited`, damit der nächste volle Lauf sie noch einmal holt.
- Reiter und Dashboard-Widgets dürfen Quellen aus anderen Containern zeigen; sie werden mit eingelesen. Ein Widget bestimmt
  weder den Namen noch die Zeilenfolge der Datenbank. Nicht geteilte Quellen stehen im Bericht.
- Zeigt ein Container mehrere Quellen, behält jede beim erneuten Einlesen ihren Block und ihre Ansichten, auch wenn Notion sie
  in anderer Reihenfolge oder nicht mehr alle nennt. Eine Quelle, die ihr Container nicht nennt, bekommt einen eigenen Block daneben.
- Spalten gelten nach ihrer ID. Führt die ID eines Rollups ins Leere, bleiben die Werte aus Notion, auch wenn eine andere Spalte
  inzwischen so heißt. Ein Zeilenwert, zu dessen ID es keine Spalte gibt, zählt nur für eine gleichnamige derselben Art; sonst
  nennt ihn der Bericht.
- Zeigt eine Relation auf eine nicht geteilte Datenbank, ist sie Text. Filter darauf fallen auch in verknüpften Ansichten weg
  und stehen im Bericht.
- Eine Formel rechnet Based nur selbst, wenn es alle Spalten gibt, die sie nennt, und keine davon hier bloß Text ist (Relation auf
  etwas nicht Geteiltes, Rollup mit Textwerten). Sonst bleiben die Werte aus Notion. Ergeben sie mal eine Zahl, mal Text, ist die
  Spalte Text. Nennt Notion ein Ergebnis nicht oder nur die ersten 25 Einträge, stehen Spalte und Anzahl im Bericht.
- Was eine Ansicht in Based anders zeigt, steht mit ihrem Namen im Bericht: Sortierung, Gruppen, Datum, Ort oder Diagrammwert nach
  einer Spalte, die es nicht gibt; Gruppen nach Statusgruppe, Wertebereich oder absteigendem Datum; Diagramme mit mehreren Reihen,
  umgekehrter Sortierung oder einer Berechnung, die Based nicht kennt (dann zählt es Zeilen); ein Filter, der in Notion nur für
  übergeordnete Einträge oder nur für Unteraufgaben gilt. In Based gilt er für alle Zeilen, die Ansicht zeigt dann eher weniger.
- Eine geteilte Zeile, deren Datenbank nicht geteilt ist, kommt als eigene Seite an. War die Datenbank früher lesbar, bleiben
  Zeile und Werte in Based stehen.
- Filtert oder sortiert eine verknüpfte Ansicht nach Erstell- oder Bearbeitungszeit und die Quelle hat dafür keine Spalte,
  bekommt sie eine („Created time“, „Last edited time“), in allen Tabellen verborgen.
- Blöcke aus dem ZIP tragen als Bearbeitungszeit die der Seite in Notion (der Export nennt keine je Block).
- ZIP-Zeiten tragen keine Zeitzone. Als „nach dem Export geändert“ gilt deshalb alles, was später als 14 h vor
  der jüngsten Datei im ZIP bearbeitet wurde – lieber eine Seite zu viel über die API als ein veralteter Stand.
- Der reine API-Import (ohne ZIP) ist unverändert der Rückfall.

## Vorschau und Bericht (#898)

Vor dem ersten Schreiben zeigt der Dialog Quelle, Ziel, die Zahl der Seiten, Zeilen und Datenbanken, die obersten Titel und was nach
jetzigem Stand anders ankommt (Ansichten, Spalten, Unterschiede zwischen Export und Notion). Bis „Start import“ entsteht kein
Record und bleibt ein früherer Stand unverändert. Das gilt für den API-Weg und den vollen Hybridlauf, nicht für „Continue“ und
„Update from Notion“. Nur gewählte Links ergeben Mindestzahlen („At least“): Unterseiten stehen erst im Seiteninhalt. Dasselbe gilt,
wenn Notion seine Liste kürzt. Seiteninhalt liest Based erst nach der Bestätigung. Auch Dateien kommen erst dann auf das Gerät und in
die Warteschlange zum Hochladen; Symbole, Titelbilder und Dateien aus Spalten hält der Hybridlauf bis dahin nur im Arbeitsspeicher. Was
Inhalt und Dateien betrifft (nicht lesbare Blöcke, fehlende oder zu große Dateien), nennt deshalb nur der Bericht.

Scheitert ein Lauf vor der Bestätigung, zeigt der Dialog den Fehler und den Bericht dieses Laufs; der Stand eines früheren Imports
bleibt. Das gilt auch für „Update from Notion“: Scheitert es oder wird es abgebrochen, bevor etwas geschrieben ist, bleibt der fertige
Stand, und der Knopf ist weiter da.

Der Stand liegt je Workspace auf dem Gerät. Passt er dort nicht mehr hin, sagt es der Dialog. Stände aus der Zeit davor nennen keinen
Workspace. Gab es auf dem Gerät nur einen, übernimmt Based den Stand. Gab es mehrere, bleibt er unbenutzt: Der Dialog sagt dann,
dass ein voller Import mit dem Notion-Export nötig ist, bevor „Update from Notion“ wieder erscheint. Er legt nichts doppelt an, und
lokale Änderungen bleiben.

Kürzt Notion eine Liste, kommen nicht genannte Seiten nur noch mit, wenn sie in einer gefundenen Seite stecken (API) oder im Export
liegen (Hybrid, ohne Ansichten und Relationen). Ob sich Dateien kopieren lassen, prüft Based erst beim Import.

Nach der Bestätigung gilt die gelesene Struktur weiter. Based fragt dafür vorher und nachher einmal nach den zuletzt bearbeiteten
Objekten. Hat sich etwas geändert, nennt Notion sie nicht oder stand die Vorschau über 30 Minuten offen (Notions Dateiadressen laufen
ab), liest Based neu und sagt es im Bericht. Aufrufe ohne Vorschau (`scripts/notion-import`, Server) laufen wie bisher und
nennen abweichende Spalten auf dem API-Weg nicht.

Zeilen im Bericht führen zur Seite, Datenbank, Ansicht oder Spalte; Ansichten und Spalten öffnen ihre Datenbank. Ob es das Ziel
gibt, entscheidet der Store dieses Geräts beim Anzeigen. Fehlt es, steht der Grund da („in the trash“, „not in this workspace“,
nicht geteilt). Sammelzeilen ohne einzelnes Objekt haben keinen Link. „Copy report“ bleibt. Code: `interop/notion-preview.ts`,
`interop/import-places.ts`. Tests: `packages/core/test/notion-preview.test.ts`, `apps/web/e2e/notion-preview.spec.ts`.

## Laufzeit

Benchmark mit 20.000 simulierten Seiten (16.000 Zeilen in 40 Datenbanken, 4.000 Seiten im Baum):
722 Anfragen für die Struktur, das sind rund 4 Minuten bei 3 Anfragen/s; der Inhalt aus dem ZIP braucht Sekunden
Rechenzeit und keine Anfrage. Der reine API-Import bräuchte dafür mindestens ~24.700 Anfragen (über 2 Stunden).
Die Attrappe hat kleine Seiten ohne Dateien; ein echter Export ist größer, und Seiten, die nach dem Export
geändert wurden, kosten je mindestens eine Anfrage. `BASED_HYBRID_BENCH_PAGES` stellt die Größe ein.

## Abdeckung

Die Größe der Testwelt in `packages/core/test/fixtures/notion-exit.ts` beträgt 3006 Seiten außerhalb der Tabellen und 280 Zeilen in 25 Datenbanken. Die API und das HTML-ZIP stammen aus derselben Testwelt. Ihre Ergebnisse sagen nichts über die Freigaben deines privaten Workspaces aus. Hebe das vollständige Original-ZIP auf.

| Notion | Ankunft in Based | Vor dem Wechsel prüfen |
|---|---|---|
| Titel, Text, Zahl | Titel der Seite, formatierter Text, Zahl mit unterstütztem Format | Nicht jede Textauszeichnung und jedes Zahlenformat lässt sich übertragen. |
| Select, Multi-Select, Status | Auswahl mit Optionen, Farben und Statusgruppen | Bei fehlenden Optionsdaten die betroffenen Gruppen vergleichen. |
| Datum mit Uhrzeit und Bereich | Start, optionales Ende, Kennzeichen für Uhrzeit. Reine Tage bleiben Kalendertage. | Uhrzeiten werden als Zeitpunkt gespeichert. Eine eigene Zeitzonenbezeichnung der Zelle entfällt. |
| Person | Anzeigename oder verfügbarer Ersatz | Keine Notion-Konten, Gruppenrechte oder Einladungen. Zuständige neu zuordnen. |
| Dateien, Icon, Cover | Emoji und unterstützte Medien. Notion-Dateien nach erfolgreichem Download lokal, externe Quellen als URL. | Externe URLs und nicht heruntergeladene signierte Dateien sind keine dauerhafte Sicherung. Öffnen, solange der Zugang besteht. |
| Checkbox, URL, E-Mail, Telefon | Eigene Based-Typen | Leere Einträge bleiben ohne Wert. |
| Formel | Auswertbarer Ausdruck als Formel. Sonst statischer Wert und Ausdruck in der Beschreibung. Den damaligen API-Wert hält der Zeilenblock zusätzlich in `notionFormulaValues`. | „Formula imported as values only“ nennt statische Spalten. Auch bei einer lebenden Formel Ergebnis mit Notion vergleichen. Ein fehlendes API-Ergebnis kann Based nicht wiederherstellen. |
| Relation, Selbstbezug, Gegenrichtung | Referenzen auf die ursprünglichen Zeilenkennungen und, wenn vorhanden, die Gegenspalte | Fehlende Zielquelle führt zu Text, fehlende Zeile zu offenem Verweis. Quelle teilen und vollständig neu einlesen. |
| Rollup | Eigene Berechnung bei bekannter Relation, Zielspalte und Funktion. Sonst Wert oder Text. | „Rollup imported as values only“ und fehlende Ziele prüfen. „Eindeutige Werte zeigen“ nennt in Based Doppelte mehrfach; der Bericht nennt die Spalte. |
| Erstellt und geändert, jeweils Zeit und Person | Metadaten des Seitenblocks, angezeigt über Systemspalten | Kein Versionsverlauf. Spätere Änderungen in Based aktualisieren die Bearbeitungsdaten. |
| Verifizierung | Text mit Status, Person und Zeitraum | Läuft in Based nicht ab. |
| Unique ID, Button | Nummer mit Präfix. Knopfspalte ohne Notion-Aktion. | „Button actions ignored“ nennt die Spalten. Aktionen und Automationen separat einrichten. |
| Eingebettete und verknüpfte Datenbanken | Eigene Datenbank mit Ansichten. Verknüpfte Datenbanken zeigen dieselbe Quelle mit ihren eigenen Ansichten aus Notion: Name, Layout, Spalten, Filter samt Schnellfiltern, Sortierung und Gruppen. | Von Hand sortierte und ausgeblendete Gruppen sowie das Symbol einer Ansicht nennt die API nicht. „Diese Woche“ und „dieser Monat“ werden zu mitlaufenden Zeiträumen. Lässt sich eine Ansicht nicht lesen, erscheint eine Tabelle; unbekannte Zuordnungen stehen im Bericht. |
| Toggle, Callout, Spalten, Embed | Aufklappbarer Inhalt, Hinweis, Spalten, Einbettungsadresse soweit im HTML erkennbar | Breiten und externe Darstellung kontrollieren. Ein eingebetteter Dienst bleibt extern. |
| Reiter (Tabs) | Je Reiter ein Toggle mit Namen und vollem Inhalt (Weg über die API) | Based hat keinen Reiter-Block. Knöpfe („Button“) gibt die API nicht heraus. |
| Links auf Notion-Seiten | Führen zur Seite in Based, auch von `app.notion.com`. Der Anker auf einen Block bleibt erhalten, die Ansicht (`?v=`) nicht. Ziele außerhalb des Imports behalten ihre Notion-Adresse samt Anker und `?v=`. Dateiadressen (`file.notion.so`, signierte Bilder) sind keine Seitenlinks. | Seiten, die erst später geteilt werden, brauchen einen neuen vollen Lauf. |
| Synchronisierter Block | HTML kann nur eine Textkopie enthalten. Die API kennt teilweise die Quelle. | Synchronisierung zwischen Kopien nicht voraussetzen. |
| Datenbankvorlagen | Über die API (auch im Hybridweg): Name, Symbol, Cover, Inhalt, übertragbare Werte und die Standardvorlage. „Neu“ nimmt sie, bis in Based eine andere oder keine gewählt ist. Erneut importiert folgen nur unveränderte Vorlagen Notion; in Based gelöschte kommen nicht zurück, in Notion gelöschte bleiben. | Notion nennt nur Vorlagen, die die Integration lesen darf. Der Bericht nennt Vorlagen ohne lesbare Seite und Werte ohne Platz in Based. Platzhalter wie „Heute“ oder „Ich“ sind Text und füllen sich nicht aus, wiederkehrende Vorlagen wiederholen sich nicht. Ohne Token (`--describe`) kommen keine Vorlagen mit. |
| Kommentare | Auf Wunsch („Open comments“, ab Werk aus) liest eine eigene Phase nach dem Import die offenen Diskussionen der Seiten über die API: Antworten, ursprünglicher Name und Zeitpunkt, am Kommentar steht „from Notion“. „Also comments on text passages“ fragt zusätzlich jeden Textblock ab (deutlich langsamer) und setzt den Kommentar an diesen Block. Anhalten, Neuladen und erneuter Import legen nichts doppelt an; in Based Gelöschtes und Erledigtes bleibt so. Ein angehaltener Lauf gehört zu dem Workspace, in dem er begann. Der Bericht nennt fehlendes Recht, nicht lesbare Seiten, inzwischen fehlende Seiten und Ausgelassenes. | Erledigte Diskussionen liefert Notions API nicht. Based hat keine Diskussionen an Datenbankzeilen, deren Kommentare bleiben in Notion. Notion nennt nur den Block, nicht die markierten Wörter. Anhänge fehlen. Die Integration braucht „Read comments“. Mit einem echten Workspace noch nicht geprüft. |

Der Abschlussdialog zeigt allgemeine Grenzen auch dann, wenn die API keine Liste betroffener Objekte liefert. „Copy report“ für die Einzelheiten verwenden. Bei einer beidseitigen Änderung gewinnt die lokale Fassung. Die Abweichung `conflict` nennt die betroffene Seite. Es gibt keine automatische Zusammenführung. Auch bei einem erneuten Delta bleiben in Notion entfernte Seiten und Zeilen in Based. Unveränderter importierter Seiteninhalt kann durch eine neuere Fassung ersetzt werden.

**Rückweg.** Der Workspace-Export als Markdown mit Unterseiten enthält CSV-Dateien der Datenbanken und eigene Markdown-Dateien für Zeilen mit Inhalt. Der Test `packages/core/test/notion-exit.test.ts` liest dieses ZIP in einen leeren Speicher zurück. CSV enthält die dargestellten Werte. Beziehungen, Berechnungsregeln, Ansichten, Freigaben und Verlauf lassen sich daraus nicht vollständig zurückgewinnen. Für eine identische Wiederherstellung zusätzlich die Based-Datei und Anhänge sichern.

## Testlauf auf dem Rechner (`scripts/notion-import`)

Ein Vollimport in einen **getrennten** Test-Workspace, ohne die App: zum Abgleich mit Notion, bevor der echte Workspace
drankommt. Die Befehle öffnen nur Dateien, die sie im Ausgabeordner selbst angelegt haben.

```sh
pnpm install --frozen-lockfile
security add-generic-password -a notion -s based-notion-import -w     # fragt nach dem Token, zeigt es nicht
node scripts/notion-import/bin/import.mjs --check --out ~/Notion-Test ~/Downloads/Export-….zip
caffeinate -is node --max-old-space-size=8192 scripts/notion-import/bin/import.mjs --out ~/Notion-Test ~/Downloads/Export-….zip
caffeinate -is node --max-old-space-size=8192 scripts/notion-import/bin/import.mjs --out ~/Notion-Test --resume   # nach ⌃C oder Fehler
pnpm --filter @based/web exec playwright install chromium
node scripts/notion-import/bin/view.mjs --out ~/Notion-Test --pages seiten.txt    # Bilder nach ~/Notion-Test/screens
node scripts/notion-import/bin/view.mjs --out ~/Notion-Test --open                # im Fenster ansehen
```

- **Abgelehnt** wird ein nicht leerer Ordner (außer `--resume` auf einen eigenen), alles unter `~/Library`, Ordner mit
  einer Based-Datenbank oder einem Sync-Ordner darüber, Git-Ordner und ein Start mit weniger als 5 GB Rest auf der
  Platte. Unter 2 GB hält ein laufender Import an.
- **Notion wird nur gelesen:** `src/transport.ts` lässt GET, `search`, `data_sources/{id}/query` und die temporären
  Ansichtsabfragen durch (gelöscht werden nur selbst angelegte). Alles andere wird nicht gesendet und beendet den Lauf
  mit Fehler.
- **Ergebnis:** `workspace.sqlite`, `assets/`, `report.txt` (Bericht mit Seitentiteln) und `inventory.json` (Zahlen je
  Art und je Datenbank). Alles privat, nicht ins Repo legen.
- **Fortsetzen:** Der Inhalt geht dort weiter, wo er war. Eine abgebrochene Struktur beginnt neu.
- **Ansehen:** Die Web-App bekommt eine Kopie in einem eigenen Browser-Profil ohne Netz. Icons und Bilder, die nur als
  Adresse gespeichert sind, bleiben dort leer. Ab 350 MB Records kommt nur der Inhalt der genannten Seiten mit.
  Dateien: für Bildschirmfotos die der genannten Seiten, mit `--open` alle, bis 600 MB voll sind.

### Ohne Notion-Token: HTML-Export und eine Beschreibung (`--describe`)

Lässt sich kein Token anlegen, ersetzt eine Datei die API. Der Export liefert Seiten, Zeilen, Werte, Dateien und die
Relationen als Links; die Beschreibung liefert, was ihm fehlt: Schemas, Optionsfarben, Relationsziele und Ansichten. Dieser
Weg liest kein Token und stellt keine Anfrage. Code: `packages/core/src/interop/notion-offline/`. Er beantwortet die Fragen
des Hybrid-Imports aus Export und Beschreibung in der Form der API; Mapper, Fortsetzen und Schreiben sind dieselben.

```sh
node scripts/notion-import/bin/import.mjs --list-databases ~/Downloads/Export-….zip > ids.txt        # was zu beschreiben ist
node scripts/notion-import/bin/import.mjs --check-describe datenbanken.jsonl ~/Downloads/Export-….zip # taugt die Datei, was fehlt
caffeinate -is node --max-old-space-size=8192 scripts/notion-import/bin/import.mjs --out ~/Notion-Test --describe datenbanken.jsonl ~/Downloads/Export-….zip
caffeinate -is node --max-old-space-size=8192 scripts/notion-import/bin/import.mjs --out ~/Notion-Test --resume
```

Je Datenbank-Container eine Zeile JSON, abgeschrieben aus dem, was Notions MCP-Server nennt:

```json
{"kind":"database","id":"<Container>","title":"…","inline":true,"dataSources":[{"url":"collection://<Quelle>","databaseUrl":"https://app.notion.com/p/<Datenbank, der sie gehört>","state":{"name":"…","schema":{}}}],"views":[{"url":"view://<Ansicht>","dataSourceUrl":"collection://<Quelle>","name":"…","type":"table"}]}
```

Nennt `databaseUrl` einen anderen Container als `id`, ist die Zeile eine verknüpfte Datenbank. Die Datei enthält private
Namen und gehört nicht ins Repo.

Dazu je Spalte eine Zeile aus der Einzelabfrage der Eigenschaft, irgendwo in derselben Datei:

```json
{"kind":"property","dataSourceUrl":"collection://<Quelle>","url":"collectionProperty://<Quelle>/U3tnYg","schema":{"type":"formula","name":"Balance","formula":"prop(\"Incomes\").map(current.prop(\"Amount\")).sum()","resultType":"number","description":""}}
```

#### Was je Datenbank zu sammeln ist

Für jede Kennung aus `--list-databases`, eigene und verknüpfte:

1. **Datenbank abrufen** (`fetch` mit der Kennung). `id`: die Kennung aus der Liste. `title` und `inline` wie genannt; wer sie
   nicht kennt, lässt sie weg, dann gilt der Export.
2. **Jede Datenquelle darin** als Eintrag in `dataSources`: `url` (`collection://…`), `databaseUrl` (die Datenbank, der die Quelle
   gehört) und `state` ganz und unverändert, mit `name`, `icon`, `schema`, Vorlagen und den technischen Schlüsseln. `page-layout`
   gehört nicht dazu.
3. **Jede Ansicht** als Eintrag in `views`: das ganze Objekt unverändert, dazu `url` (`view://…`) und `dataSourceUrl`. Ein leerer Name
   (`""`) bleibt leer, `null` in Gruppen bleibt `null`, `advancedFilter` und `simpleFilters` beide mitnehmen.
4. **Jede Spalte außer dem Titel einzeln abfragen**, einmal je Datenquelle, und als `"kind":"property"` ablegen: `url` ist die eigene
   Kennung der Spalte, `schema` das Objekt ganz und unverändert.
   - **Formeln zuerst:** nur hier steht der Ausdruck. Ohne diese Zeile bleibt die Formel ein fester Wert.
   - **Select, Multi-Select, Status:** die `url` jeder Option ist ihre Kennung.
   - **Alle übrigen:** nur für die eigene Kennung, damit ein späterer Lauf mit Token dieselbe Spalte trifft. Relationen mit
     Gegenspalte brauchen das nur, wenn zwischen denselben zwei Quellen mehr als eine liegt.
   - **Rollups** wurden noch nicht beobachtet: die Antwort trotzdem ganz ablegen. Der Wert bleibt, Unbekanntes wird gemeldet.
5. **Prüfen** mit `--check-describe` und dem Export. Es nennt fehlende Datenbanken und Quellen, je Quelle die Zahl der Spalten ohne
   eigene Zeile und jeden unbekannten Schlüssel mit seinem Pfad.

Nichts kürzen, umbenennen oder „aufräumen“. Eine Zeile je Datenbank oder Spalte, ohne Umbruch.

#### Wie die Antworten gelesen werden

- **Kennungen.** In `state.schema` meint die `propertyUrl` einer Relation die **Gegenspalte** in der Zielquelle; die eigene Kennung steht
  deshalb bei der anderen Seite. Andere Spalten nennen dort keine. Der letzte Abschnitt einer solchen Adresse ist base64url der rohen
  Notion-Kennung (`U3tnYg` = `S{gb`). Die API nennt Spalten URL-kodiert (`S%7Bgb`) und Optionen roh; der Import bringt beides in diese
  Form, die Kennungen in Based sind dann dieselben wie mit Token.
- **Formeln** mit Ausdruck rechnet Based selbst, wenn der Übersetzer aus dem Token-Import sie annimmt und alle genannten Spalten da
  sind. Der Wert aus Notion bleibt zusätzlich in `notionFormulaValues`. Sonst bleibt der exportierte Wert, der Ausdruck steht in der
  Beschreibung der Spalte und der Grund im Bericht. Ob eine lebende Formel dasselbe ergibt wie in Notion, prüft der Import nicht.
- **Formate.** `number_format` und `description` gelten; `date_format` nur in einer Schreibweise, die Based kennt (sonst im Bericht).
- **Gruppen.** Reihenfolge, verborgene und leere Gruppen kommen mit. Nach Statusgruppen (`"groupBy":"group"`) gruppiert Based nicht: es
  zeigt die Optionen in der Reihenfolge der Gruppen. Gruppen einer Relation führt Based unter dem Titel der Seite; kommt ein Titel in
  der Quelle doppelt vor, fällt diese Angabe weg (im Bericht), ebenso die Reihenfolge von Datums- und Personengruppen mit Kennung.
- **Filter.** `advancedFilter` und `simpleFilters` gelten zusammen. Relative Tage bleiben relativ, der Grenztag zählt mit.

- **Gemeldet statt geraten.** Unbekannte Schlüssel, Bedingungen und Ansichtseinstellungen, fehlende Zeilen der
  Beschreibung, fehlende Dateien, unlesbare Werte: alles steht einzeln in `report.txt`, auf der Konsole nur Zahlen und
  Kennungen. Eine kaputte Zeile lehnt den Lauf ab, bevor etwas entsteht. Eine Datenbank ohne Zeile in der Beschreibung
  kommt trotzdem, mit Typen aus dem Export und einer schlichten Tabelle.
- **Zeilen.** Eine Zeile ohne eigene Datei bleibt eine Zeile mit den Werten aus der Tabelle. Eine Zeile, die nur in der
  CSV-Datei steht, wird angelegt, auch wenn CSV und Tabelle nicht ganz zusammenpassen. Bei gleichen Titeln entscheiden die
  Werte, welche fehlt;
  unterscheidet sie nichts, sagt es der Bericht. Vorlagenseiten bleiben weg, eine Datenbank mit Zeilen darin nicht: sie steht
  oben und unter „Databases without a place of their own“. Teilen sich mehrere Quellen eine Datenbank, sagen die Spalten einer
  Zeilenseite, zu welcher sie gehört.
- **Relationen** führen auf die Zeilen. Zwei Spalten gelten als Gegenrichtungen, wenn ihre Kennungen es sagen, die Werte
  sich genau spiegeln oder nach `propertyUrl` nur ein Paar möglich ist; sonst bleiben sie getrennt und stehen im Bericht.
- **Fortsetzen** braucht dieselbe Beschreibung. Ein Ordner bleibt bei dem Weg, auf dem er begann.

Unterschiede zum Import mit Token:

- Seiten, Zeilen, Datenbanken, Datenquellen und Ansichten tragen Notions Kennungen, wie mit Token. Spalten und
  Optionen nur mit einer Zeile aus der Einzelabfrage (Relationen auch über die Gegenspalte); sonst entsteht die Kennung aus dem
  Namen. Die Kennungen der drei Statusgruppen entstehen immer aus dem Namen. Ein späterer
  Lauf mit Token oder mit mehr Einzelabfragen verdoppelt nichts: Spalten mit einer Kennung aus dem Namen bekommen Notions
  eigene, und was in Based geändert wurde (Zeilen, Ansichten, Namen, gelöschte Spalten), zieht mit. Umgekehrt auch, wenn eine
  Einzelabfrage beim nächsten Mal fehlt. Das geht nur, wenn Name und Typ der Spalte in Notion gleich geblieben sind (eine
  Formel darf vom festen Wert zur Formel werden).
- Beschreibe jede Datenbank schon beim ersten Mal. Kommt die Zeile erst später dazu, zieht der Bestand über die Namen um. Nur wenn
  der Block im Export eine andere Kennung trägt als seine Datenbank, entsteht sie neu, und Eigenes
  bleibt in der alten.
- Ohne Notion-Kennung sind nur Zeilen aus der CSV-Datei, Datenbanken, die der Export nur als Ordner ohne ID zeigt, die Quelle
  einer nicht beschriebenen Datenbank und Platzhalter-Ansichten. Ein Lauf mit Token legte solche Zeilen und Datenbanken
  noch einmal an; `report.txt` nennt sie. Ihre Kennung entsteht aus Titel und Reihenfolge: wird eine solche Zeile in Notion
  umbenannt, kommt sie beim nächsten Lauf als neue Zeile, und gleich betitelte können die Plätze tauschen.
- Rollups und Formeln ohne übersetzbaren Ausdruck sind feste Werte (Zahl, Datum, Haken oder Text).
- Erstell- und Bearbeitungszeiten gibt es nur, wo die Datenbank eine Spalte dafür hat; sonst steht dort der Import.
- Zahlen sind so genau, wie Notion sie anzeigt. Uhrzeiten gelten in der Zeitzone des Rechners, der importiert.
- Diagramme: Art, Achse (auch nach Quartal), Berechnung, Farbthema und Höhe kommen mit. Für mehrere Reihen, Nachkommastellen,
  Glättung und ein Zahlenformat, das von dem der Spalte abweicht, hat ein Diagramm in Based keinen Platz (im Bericht).
- Kalender nehmen die Spalte aus `calendarBy`. Noch nicht beobachtet sind die Schlüssel für Beginn und Ende einer Zeitleiste,
  Untergruppen, Titelbild und Kartengröße, Zeilenumbruch und feste Spalten: sie stehen als unbekannter Schlüssel im Bericht und
  werden nicht geraten. Das Symbol einer Ansicht hat in Based keinen Platz.

## HTML-Export (gewöhnlicher ZIP-Import)

Geprüft am 02.01.2027 mit einem echten Export (GitHub #622). Code: `interop/notion-html.ts`, `interop/csv-rows.ts`, Tests mit
erfundenen Daten: `packages/core/test/notion-html-layout.test.ts`. Neuere Exporte sind so aufgebaut:

| Im Export | In Based |
| --- | --- |
| `X <id>.html` mit `collection-content-wrapper`, daneben `X <id>.csv` und `X/` ohne Kennung | eine ganzseitige Datenbank mit dem Titel der Seite und den Zeilen aus dem Ordner |
| Zeilen, die nur die CSV nennt (die exportierte Ansicht war gefiltert) | Zeilen mit den Werten aus der CSV. Ist offen, ob eine davon schon da ist, steht sie lieber doppelt, und der Bericht nennt sie. Kennung: `derivedID(<Datenbank>, "row", Titel, Nummer)` |
| `X <id>_Quelle <id>.csv` (Datenbank mit mehreren Quellen; die Seite zeigt nur eine) | je weitere Quelle eine eigene Datenbank daneben, mit Werten und geratenen Spaltentypen aus der CSV |
| dieselbe Datenbank als Ansicht auf einer anderen Seite | verknüpfte Ansicht; die Zeilen bleiben bei der Datenbank |
| angehängte `.md`, `.csv`, `.html` im Ordner der Seite | Anhang der Seite, nie eine eigene Seite oder Datenbank |
| Seite, auf deren Ordner nichts zeigt | unter der nächsten Seite darüber statt ganz oben |
| „@Yesterday“ als Titel einer Zeile | das Datum aus der Zeilenseite |
| „#“ im Titel, auch unkodiert im Link | Seite an ihrer Stelle; sie behält die Kennung, unter der sie schon bisher ankam |

Der Weg ohne Token (`--describe`) liest denselben Aufbau: eine ganzseitige Datenbank bekommt den Ordner neben ihr, auch wenn ihre
Ansicht keine Zeile zeigt, und geht jeder Ansicht auf einer Seite darüber vor.

Zeilenseiten mehrerer Quellen liegen in einem gemeinsamen Ordner. Zu welcher Quelle eine Seite gehört, entscheiden ihre Spalten, dann
ihr Titel und ihre Werte in der CSV. Zeigt ein späterer Export zuerst eine andere Quelle, behält jede Quelle ihre Datenbank.

Ein Workspace, in den ein solcher Export schon mit einer früheren Fassung kam, behält Seiten, Zeilen und Datenbanken unter ihren
Kennungen, auch den alten Aufbau „Seite mit Tabelle darin“ (siehe „Erneuter Export-Import“). Die Beschreibung, die früher als
Absatz in der Seite stand, steht danach an der Datenbank.

## „Markdown & CSV“ (gewöhnlicher ZIP-Import)

Geprüft am 01.01.2027 mit einem echten Export (GitHub #622). Code: `interop/notion-import.ts`, Aufbau der Dateien in
`interop/notion-markdown-layout.ts`, Tests mit erfundenen Daten: `packages/core/test/notion-markdown-layout.test.ts`.
Für einen Umzug ist der HTML-Export mit dem Hybrid-Import der richtige Weg; was hier fehlt, steht unter den Grenzen.

| Im Export | In Based |
| --- | --- |
| `attachments/<uuid>/Name`, auch `.md`, `.csv`, `.html`, `.zip` | Anhang der Seite, die darauf verweist, nie eine eigene Seite; was keine Seite nennt, zählt eine Warnung |
| `X <id>.md` neben `X <id>_all.csv` (nur Verweis, `filters:`, `sort:`) | keine Seite, sondern die Beschreibung der Datenbank: Name und Sortierung. Filter nennt der Export ohne Werte, sie werden gemeldet |
| `X <id>_Quelle <id>_all.csv` | je Quelle eine Datenbank; die Zeilenseiten aus dem gemeinsamen Ordner finden über Titel und Werte zu ihrer Quelle |
| gleichnamige Seiten oder Datenbanken mit einem gemeinsamen Ordner | jede Unterseite kommt zu der Seite, die auf sie verweist |
| `@Not found/`, Linkpfade ohne passenden Ordner | Zuordnung über die Notion-ID im Dateinamen, sonst unter die nächste Seite darüber, mit Warnung |
| `Private & Shared/`, Ordner des Exports | durchsichtig |
| `Name/<32 hex>/` (Teamspace) | eine Seite mit dem Namen des Teamspace, Kennung `derivedID(<uuid>, "teamspace")` |
| `Untitled (Ordner/Titel%20<id>.md)` in Titeln und Textzellen | Titel der erwähnten Seite |

## Erneuter Export-Import (ZIP, Markdown und HTML)

Code: `interop/reimport-adopt.ts` und `interop/reimport-rows.ts`, danach der gewöhnliche Abgleich in `interop/reimport-merge.ts`.
Tests: `packages/core/test/notion-reimport-markdown.test.ts`, `notion-reimport-html.test.ts` und `notion-identity.test.ts`; zufällige Abfolgen:
`notion-identity-random.test.ts`. Unvollständige Exporte: `notion-proof.test.ts`, `notion-partial-values.test.ts`,
`notion-partial-sources.test.ts` (API, Hybrid) und zufällig `notion-partial-random.test.ts`. Fremde Datenbanken gleichen Namens:
`notion-foreign-database.test.ts`. Umgezogene und umbenannte Zeilen ohne Seite, fehlende CSV: `notion-moved-rows.test.ts`.

- **Was in Based steht, behält Kennung und Platz.** Frühere Fassungen lasen eine ganzseitige Datenbank als Seite und Datenbank
  getrennt. Kommt derselbe Export noch einmal, bleibt dieser Aufbau: Die Datenbank wird an ihrer Notion-ID oder nach der
  Regel oben erkannt, Spalten und Optionen am Namen. Eigene Zeilen, Spalten, Ansichten und Absätze bleiben. Nur ein neuer Workspace
  bekommt den neuen Aufbau.
- **Zeilen ohne Seite** erkennt der Import nach der Regel oben, nicht am Platz. Bekommt eine solche Zeile
  später ihre Seite, bleibt es dieselbe Zeile (`importSource`). Fehlt die Seite einer Zeile in einem Teil-Export, bleiben ihr
  Inhalt, ihre Relationen und Dateien. Ändert sich in der Quelle ein Wert einer Zeile ohne Seite, beweist
  nichts mehr, dass es dieselbe ist: Der neue Stand kommt als neue Zeile, die in Based unveränderte alte kommt bei vollständiger
  Liste in den Papierkorb.
- **Geändertes verschwindet nicht.** Fehlt eine in Based geänderte Seite oder Zeile in der Quelle, bleibt sie stehen und zählt in
  `keptLocalChanges`.
- **Weggeräumt wird nur, was sicher weg ist** (`interop/reimport-clear.ts`, die eine Stelle dafür). Seiten und Datenbanken, die im
  Export fehlen, bleiben stehen, auch unverändert („Not in this export, kept: …“). Eine Zeile kommt nur in den Papierkorb, wenn
  ihre Datenbank über die Notion-ID feststeht, der Export deren vollständige Liste beweist und die Zeile dort fehlt. Wurde die
  Datenbank je nur an Titel, Spalten oder Zeilen erkannt, räumt auch kein späterer Import dort etwas (`importSourceGuess`). Die vollständige
  Liste liefert nur `X <id>_all.csv`, wenn jede Zeile der
  Datenbank darin steht, oder eine vollständige API-Abfrage. `X.csv` ist gefiltert, eine HTML-Tabelle auch. Der Hybridimport
  räumt keine Zeilen. Die Zeile muss außerdem unverändert sein, und nichts Eigenes darf auf sie zeigen. Entfernt werden
  unveränderte Blöcke einer Seite, deren Datei im Export ist; Seiten darin ziehen vorher auf die Seite um. Der Bericht nennt
  Zahl und Grund, bei Zeilen und Seiten auch Titel (höchstens 20).
  Dass die Zeile in der Liste ihrer Datenbank fehlt, genügt nicht: Der ganze Import darf sie nirgends nennen (`rowsToClear`).
  Sie bleibt, solange irgendeine Datenbank des Imports eine gleichnamige Zeile ohne Notion-ID nennt (umgezogen, ihre Seite
  fehlt) oder irgendeine Zeile ohne Seite offen lässt, wer sie ist (umbenannt). Jede offene Frage hebt außerdem den Beweis der
  Liste auf: Eine Zeile ist nicht angekommen, eine Seite könnte zu mehreren Datenbanken gehören (`interop/row-owner.ts`), oder
  am selben Zeilenordner hängt eine weitere gleichnamige Datenbank, deren CSV fehlt. Eine Zuordnung nur über den Namen ist
  dann kein Beweis. So bleibt eher eine in Notion gelöschte Zeile stehen. Ganz leere CSV-Zeilen zählen dabei mit. Eine Seite,
  deren Datenbank offen bleibt, kommt als eigene Seite an, ersetzt keine Zeile und steht im Bericht („… could belong to more
  than one …“).
- **Grenzen beim Räumen:** Nennt der Export von einer zweiten gleichnamigen Datenbank weder CSV noch Seite noch Link, ist sie
  nicht zu erkennen. Zieht eine Zeile in eine Datenbank, die der Export nicht oder nur gefiltert enthält, und steht sie
  nirgends, gilt sie als gelöscht (Papierkorb, mit Titel im Bericht). Fehlt die CSV einer gleichnamigen Datenbank im selben
  Ordner, kann ihre Seite zu einer gleichnamigen Zeile ohne widersprechenden Wert kommen: Diese Zeile steht dann nicht eigens
  da, und ein Wert, den nur die Seite nennt, fehlt. Ein vollständiger Export richtet das nicht immer.
- **Tabelle an der Stelle einer anderen.** Zeigt der Export dort eine andere Datenbank (etwa weil eine frühere Fassung eine
  verknüpfte Ansicht als eigene Datenbank las), tritt diese nur an ihre Stelle, wenn der Import jede Zeile der alten Tabelle über
  deren Kennung führt und daran nichts Eigenes ist. Sonst bleibt die alte Tabelle mit ihren Zeilen stehen, und der Bericht sagt es.
- **Was der Export nicht nennt, bleibt.** Eine einzeln exportierte Zeilenseite lässt Ort und Werte der Zeile stehen, ebenso eine
  Spalte, die in der Ansicht ausgeblendet ist. Steht eine Zeile im Export in einer anderen Datenbank, zieht sie nur um, wenn
  deren Liste vollständig ist. Sonst bleibt sie samt Werten, wo sie in Based steht.
- **Spaltentypen:** Errät der Import aus einer CSV einen anderen Typ als beim letzten Mal, folgt die Spalte nur, wenn kein Wert
  und keine Einheit verloren geht („5 €“). Sonst behält sie ihren Typ oder wird Text. Hat jemand in Based nur das Zahlen- oder
  Datumsformat geändert, bleibt der Typ, solange jeder Wert der Quelle hineinpasst. Sonst nimmt die Spalte sie auf, und der Bericht
  nennt das aufgegebene Format. Einen in Based gewählten Typ lässt der Import stehen und nennt jeden Wert, der nicht ganz
  hineinpasst (`reimport-number-format.test.ts`, GitHub #1066).
- **Dateien** bekommen bei jedem Import eine neue Kennung. Beim Wiedererkennen einer Zeile zählen deshalb Name, Art und Größe.
- **Grenze, angehängte CSV-Dateien:** Frühere Fassungen lasen sie im HTML-Export zusätzlich als lose Datenbanken. Diese bleiben stehen,
  die Datei kommt als Anhang dazu. Wer dort nichts geändert hat, kann die alten Datenbanken löschen.
- **Grenze, Hybrid-Import:** Der alte Aufbau wird dort noch nicht erkannt (GitHub #988).
- **Grenze, ZIP nach Hybrid oder API:** Der HTML-Export enthält je Datenbank nur die gezeigte Ansicht. Kommt er über einen Bestand
  aus der API, entfallen dort die übrigen, in Based unveränderten Ansichten; der nächste volle Hybrid- oder API-Lauf holt sie zurück.
  Eigene Ansichten, Vorlagen samt Standard und Kommentare bleiben. Test: `packages/brain/test/notion-import-mix.test.ts`.
- **Der Bericht führt hin.** Hinweise zu behaltenen Blöcken, Zeilen und Tabellen haben Sprungziele, höchstens 50 je Hinweis.
- Nicht zu unterscheiden sind Zeilen mit gleichem Titel und gleichen Werten. Wird eine Zeile ohne Seite in Based umbenannt und in
  Notion geändert, steht sie danach zweimal da.
- **Grenze, alte Doppelungen:** Frühere Fassungen fanden zu manchen CSV-Zeilen die Seite nicht und legten beides an. Der Import
  setzt die Seite jetzt in die Datenbank. Die alte Zeile daneben räumt er nur mit dem Beweis von oben, sonst bleibt sie stehen.

## Bekannte Grenzen

- Ändert sich eine Seite in Notion, setzt der nächste Lauf ihren Inhalt neu ein. Die Ansichten verknüpfter Datenbanken
  darauf bleiben dabei so, wie sie in Based stehen; Änderungen an diesen Ansichten in Notion kommen nicht nach.
- Eine in Based geänderte Ansicht bleibt als Ganzes: spätere Änderungen an ihr in Notion kommen nicht mehr an.
- Einzelne Blöcke, die in Based gelöscht wurden, kommen mit einer geänderten Seite aus Notion zurück.
- Zieht jemand eine Seite in Based um und verschiebt sie danach auch in Notion, gilt der Platz aus Notion.
- Der gewöhnliche Import (ZIP oder API ohne Hybrid) holt auf eine andere Seite verschobene, sonst unveränderte Blöcke zurück.
- Seiten, die nur im Export stehen (`onlyInZip`), haben keine Notion-Zeiten; sie zeigen den Zeitpunkt des Imports.
- ZIP-Dateien, die in Notion an einer Seite hängen, bleiben Anhänge und werden nicht ausgepackt.
- Die Reihenfolge von Unterseiten ist bis zum Laden des Elterninhalts vorläufig (nach Erstellzeit).
- Die Reihenfolge der obersten Seiten kennt weder die API noch der Dateiname; sie kommen in Suchreihenfolge.
- In Notion Gelöschtes erkennt nur ein voller Lauf, nicht der Delta-Abgleich.
- Dateien aus Datei-Eigenschaften, Icons und Covers lädt der Struktur-Lauf über die API (signierte URLs laufen
  nach einer Stunde ab). Bei sehr vielen solchen Dateien verlängert das den ersten Schritt. Eine Datei, die Notion mit
  4xx ablehnt, hält den Import nicht auf; sie steht als Warnung im Bericht.
- Zeigt ein verknüpfter Block in Notion später eine andere Ansicht derselben Quelle, erkennt ein erneuter Lauf das nicht.
- „Markdown & CSV“ (gewöhnlicher ZIP-Import): Der Export nennt keine Block-Kennungen, keine Relationen als solche und keine
  Zugehörigkeit einer Zeile zu einer benannten Ansicht. Relationsspalten können ganz fehlen; Filterwerte, weitere Ansichten,
  Farben der Optionen, Formeln, Rollups, Kommentare und Zeiten fehlen immer. Zahlen mit Dezimalkomma werden erkannt; mischt eine Spalte
  „12,5“ und „1,234“, bleibt sie Text. Gleich aufgebaute Tabellen gelten nur bei gleichen Werten als verknüpfte Ansicht.
