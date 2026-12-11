# Drive

Stand 11. 12. 2026. Ein Dateibereich für Dokumente und PDFs neben den Notizen, im Aufbau nach dem Vorbild Macro
(„Drive“): Aufbau und Verhalten nachgebaut, kein Code übernommen. Zum Anzeigen von PDFs dient pdf.js (`pdfjs-dist`,
Apache-2.0 – dieselbe Bibliothek wie beim PDF auf dem Whiteboard).

## Was es kann

- Eintrag „Drive“ in der Icon-Leiste, Befehl „Drive“ in ⌘K, Adresse `#drive`.
- Reiter **My Drive** (Ordner und Dateien, Ordner zuerst), **Recent** (die 50 zuletzt hinzugefügten oder geänderten
  Dateien), **Starred**, **Trash**.
- **New → Upload files / New folder**; Dateien lassen sich auch auf den Bereich oder auf einen Ordner ziehen. Grenze
  je Datei: 100 MB (`DEFAULT_MAX_ASSET_BYTES`).
- Ordner beliebig verschachtelt, Pfad oben (jede Stufe ist ein Ziel beim Ziehen). Verschieben durch Ziehen auf einen
  Ordner oder „Move to…“.
- Zeile: Klick öffnet, ⌘/Strg-Klick und Umschalt-Klick wählen aus, Rechtsklick oder „…“ öffnet das Menü (Open,
  Rename, Move to, Star, Download, Move to Trash). Tasten: siehe unten.
- Suche gilt im offenen Ordner und allem darunter (nach Name), Filter nach Art, Sortierung über die Spaltenköpfe.
- Papierkorb: zurückholen, endgültig löschen (mit Rückfrage), „Empty Trash“. Ein Ordner nimmt seinen Inhalt mit.
- Öffnen: PDF (alle Seiten, Zoom, „Fit width“, Text markieren), Bilder, Audio/Video, Text und Code, CSV als
  Tabelle. Alles andere bietet den Download an.

## Leiste des Bereichs

Wie bei Macro hat Drive eine eigene Leiste neben der Icon-Leiste (`drive/DriveSidebar.tsx`, Baustein `AreaSidebar`):
oben die Ansichten My Drive, Recent, Starred und Trash (mit Zähler), darunter die Ordner der obersten Ebene mit
Zähler und einem Plus für „New folder“. Der Reiter-Umschalter über der Liste ist dafür entfallen; die Überschrift
nennt die Ansicht. Mit ausgeblendeter Leiste wechseln `1`–`4` die Ansicht.

## Suche im Inhalt

Ab zwei Zeichen sucht das Suchfeld (`f`) auch im Text von PDFs (seitenweise, dieselbe Auslese wie für Chat und
Agenten in `drive/aiTools.ts`), Text- und CSV-Dateien, über das ganze Drive. Unter der Liste stehen die Treffer mit
Datei, Seite und einem Ausschnitt; Enter öffnet das PDF auf dieser Seite (`#drive-file-<id>@<Seite>`). Der Text wird
nur für die Sitzung gemerkt (`drive/contentIndex.ts`), nichts wird gespeichert. Bis 300 Seiten je PDF; gescannte
PDFs ohne Textebene findet die Suche nicht (kein OCR).

## Tastatur

Alles geht ohne Maus (Elija, 11. 12. 2026). Die Tasten gelten im ganzen Bereich, auch ohne Klick in die Liste, aber
nie in einem Textfeld und nie unter einem Menü oder Dialog. Listen-Tasten wie in Home; `g`, `c`, `/` und `s`
gehören der Hülle und sind hier frei gelassen. Die eigenen Tasten stehen im Register (`shell/keymap.ts`, „Drive“).

| Taste | Liste | Dateiansicht |
| --- | --- | --- |
| `j` / `k`, ↓ / ↑ | nächste / vorige Zeile | – |
| Enter, `l` | öffnen | – |
| Esc, `h` | Auswahl aufheben, sonst eine Ebene hinauf | zurück zur Liste |
| ← / → | – | vorige / nächste Datei im Ordner |
| `x`, ⌘A | auswählen, alles auswählen | – |
| `f` | Suche im Drive (↓ oder Enter zurück in die Liste) | – |
| `n`, `u` | neuer Ordner, Dateien hochladen | – |
| `1`–`4` | My Drive, Recent, Starred, Trash | – |
| `r`, F2 | umbenennen (im Papierkorb: wiederherstellen) | ebenso |
| `m`, `b`, `d` | verschieben, Stern, herunterladen | ebenso |
| `.` | Menü der Zeile | Menü der Datei |
| `e`, Entf | in den Papierkorb (dort: endgültig löschen, mit Rückfrage) | in den Papierkorb |

## Wie es gespeichert ist

Dateien und Ordner sind Records im Workspace (`driveFile`, `driveFolder`; `packages/core/src/drive/drive.ts`,
`docs/data-format.md`). Sie synchronisieren wie Seiten. Die Bytes liegen im Dateispeicher des Syncs unter ihrem
SHA-256 – demselben Speicher wie Bilder und Anhänge in Seiten (BSD-78): pro Gerät lokal, mit Sync-Server werden sie
hochgeladen und auf anderen Geräten bei Bedarf geholt. Ohne Server bleibt eine Datei auf dem Gerät, auf dem sie
hinzugefügt wurde; die Dateiansicht sagt das. Sicherung und Based-Archiv nehmen die Dateien mit.

„Delete forever“ entfernt den Record. Die Bytes bleiben im Dateispeicher (dieselbe Datei kann in einer Seite
hängen); ein Aufräumen ungenutzter Bytes gibt es noch nicht.

Auf beta ist Drive ausgeblendet (`shell/beta.ts`).

## Noch offen

- Inhalt von PDFs und Dokumenten durchsuchen (Volltext, Vektor-Gedächtnis) und für Agenten lesbar machen.
- Ordner hochladen, Rasteransicht, Vorschau für Word/Excel/PowerPoint.
- Dateien aus dem Drive in eine Seite einfügen und umgekehrt Anhänge aus Seiten im Drive zeigen.
- Suche in einem PDF, Anmerkungen.
