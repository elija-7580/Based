---
name: based-design
description: Pflicht vor jeder sichtbaren Änderung an Based Next (apps/web, apps/desktop, packages/editor, packages/database-ui, packages/ui) – Designsprache „Based Default“, Based-Bausteine auf Astryx, Tokens, Selbstprüfung.
---

# Based-Design anwenden

Quelle der Wahrheit: `docs/design/README.md` (Designsprache „Based Default“, ADR 0012),
**`docs/design/elements.md` (Element-System v13: Größe, Schrift, Zustände, Einblendungen jedes Bedienelements –
vor jeder sichtbaren Änderung ganz lesen)** und `docs/design/astryx.md` (Bausteine und Regeln). Werte nur aus `packages/design-tokens/tokens.json` (ADR 0009).
Bei Widerspruch zum Astryx-Block in `CLAUDE.md` gewinnt Based.

## Vor dem Bauen

1. Betroffene Oberfläche im Browser ansehen (1280 × 820, hell und dunkel) und mit dem Design-Kit vergleichen:
   Einstellungen → Diagnostics → „Open design kit“ (`#prefs-kit`).
2. Für jedes Element den Eintrag in `docs/design/elements.md`, Abschnitt 4, suchen und dessen Baustein nehmen.
   Kurzfassung:

| Element | Baustein |
|---|---|
| Button, Icon-Button | `BasedButton` (`primary` nur einmal pro Ansicht, sonst `secondary`/`ghost`/`danger`) |
| Menü an einem Auslöser (auch Slash, @, Blockmenü, Turn into, Filter, Sortierung) | `BasedMenu` – Zeilen mit Icon-Kachel, Label, optional Beschreibung und Häkchen |
| freies Popover (Link, Farbe, Formatleiste) | `BasedPopover` |
| Dialog, Rückfrage | `BasedDialog`, `BasedConfirm` |
| Eingabefeld, Suchfeld | `BasedField` – Fläche, kein Rahmen |
| Ansicht umschalten (2–5 Einträge) | Umschalter (`BasedSwitcher`; bis es ihn gibt `BasedTabs`), Höhe `md` |
| Filter, Auswahl mit Menü | `BasedPicker` (weiß mit feiner Kante) + `BasedMenu` |
| Titel, Anzahl und Aktionen eines Bereichs | `AreaTopbar` + `<AreaActions>`, nie ein eigener Kopf im Screen; ein Textknopf (`main`, Taste N), Seltenes in `more` (elements.md „Ordnung der Knöpfe“) |
| Dreispaltige Arbeitsfläche | `BasedChoiceRow`, `BasedGroupHead`, Vorschau hinter einer Linie |
| Stand, Fortschritt | `StatusCircle` mit `circleOf(status)`, `ProgressCircle` aus `@based/ui` |
| Tastenkürzel | `BasedKeys` – eine flache Kappe je Kombination; im Knopf nur der Buchstabe (`keys`) |
| fehlt | neuen Wrapper in `packages/ui/src/astryx` anlegen, ins Design-Kit aufnehmen, testen – nicht in der View basteln |

3. Views importieren nur `@based/ui/astryx`, nie `@astryxdesign/core` direkt.

## Regeln, die am häufigsten verletzt werden

- **Größe:** `size` weglassen (= `md`, 32 px). `size="sm"` nur in `packages/database-ui`. Der Wächter zählt mit.
- **Schrift:** alles Anklickbare mindestens 14 px (`label`/`ui`). `meta` (12 px) nur für Zeit, Anzahl,
  Gruppenüberschrift. Mono nur für IDs und Code.
- **Ein Rahmen zur Zeit:** höchstens ein Fokusrahmen auf dem Bildschirm, am innersten Element; Behälter (Tabelle,
  Liste, Block) zeichnen keinen. Einzige Fokusfarbe ist `focus-ring`.
- **Einblendungen:** nur Tooltip, Menü/Popover, Dialog/Seitenblatt, Hinweis – mit den Zeiten aus `elements.md`.
  Keine neuen `@keyframes`, nichts verschiebt den Inhalt.
- **Ein Menü:** jede Liste, aus der man wählt, ist `BasedMenu` (auch Sprachliste, `<select>`, Kontextmenü).

- Kein BlockNote-/Ariakit-Standardaussehen: Editor-Menüs und -Toolbars sehen aus wie das Seitenmenü.
- Keine rohen `<button>`, keine neuen eigenen `.menu`/`.dialog`/`.popover`-Klassen.
- Keine festen Hex-, px- oder ms-Werte: `var(--…)` aus `tokens.css` (Ausnahmen: 1-px-Linie, 3-px-Marker-Strich).
- **Zuerst „Gestaltung seit 22. 12. 2026 (v13)“ am Anfang von `docs/design/elements.md` lesen und Punkt für Punkt anwenden.**
- Volle Flächen, getrennt durch eine Haarlinie (`line`); keine Karte auf einem Grund, keine Kacheln, keine Striche links. Blau nur für „wartet auf dich“, Neues und die eine Entscheidung; Rot nur für gescheitert und löschen.
- Stand immer mit `StatusCircle` (Projekte `ProgressCircle`) und dem Wort daneben, nie mit farbigem Punkt oder Pille.
- Orte eines Bereichs in `<AreaSidebar sub>`, nie eine zweite Leiste im Screen.
- Marker nur hinter Text, den ein Agent in einer Seite geschrieben hat – nie Button, Fokus, Status oder Deko.
- Kleine Schrift (< 20 px) nie negativ gesperrt, Sekundärtext `muted`, kein „SF Pro Display“ erzwingen.
- Icons: 2-px-Strich, 24-px-Raster, aktiv gefüllt. Kein Emoji, kein Sparkle für KI.
- Keine System-/Apple-Elemente (auch kein natives Kontextmenü): jeder Klick öffnet Based-UI.
- UI-Beschriftungen sind nicht als Text markierbar (`user-select: none`), Inhalte schon.
- Bewegung 120/180 ms, ease-out, nur Deckkraft und Position.

## Selbstprüfung vor „fertig“

```sh
# in den geänderten Dateien darf nichts davon neu auftauchen
git diff -U0 main -- 'apps/**/*.tsx' 'packages/**/*.tsx' | grep -E '^\+.*(<button|@astryxdesign/core|#[0-9a-fA-F]{3,8}\b)'
git diff -U0 main -- '*.css' | grep -E '^\+.*([^-]\b[0-9]+px|@keyframes)'
git diff -U0 main -- 'apps/**/*.tsx' 'packages/editor/**/*.tsx' | grep -E '^\+.*size="sm"'
node ci/design-guard.mjs
```

Dann die Checkliste aus `docs/quality/checklist.md` (drei Größen, hell/dunkel, alle Zustände), Bildschirmfotos
nach `docs/design/screens/`. Was du nebenbei Unpassendes siehst: eigener Backlog-Eintrag
„Design · Umstellung …“ oder „Feinschliff · …“, nicht im selben Commit mitändern.
