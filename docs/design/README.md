# Designsprache „Based Default“

Stand 9. 11. 2026, entschieden mit Elija (ADR 0012, Nachtrag v8/v9). Quelle der Werte: `packages/design-tokens/tokens.json`;
das teilbare Brand-Book liegt als Design-System-Artefakt „Based“ in Claude, die Entwürfe auf dem Canvas
„Based – Design“.

**Bedienelemente:** Größe, Schrift, Zustände und Einblendungen jedes Elements stehen verbindlich in
[`elements.md`](elements.md) (Element-System v12, 21. 12. 2026).

## Grundsätze

1. **Leise im Standard, aber greifbar.** Systemschrift, neutrale Flächen — getrennt wird mit Haarlinien (`line`),
   nicht mit grauen Kacheln oder Pillen (Vorbild Macro und Notion, mit Elija am 21. 12. 2026 entschieden; die Regeln
   Schritt für Schritt stehen am Anfang von [`elements.md`](elements.md)). Blau heißt ausgewählt, neu oder die eine
   Entscheidung. Aussehen folgt der Funktion: erst klären, was man an der Stelle tut.
2. **Ein Signal.** Der Marker (weicher Textmarker-Ton) bedeutet überall genau eins: *ein Agent hat das
   geschrieben oder geändert.* Nie Deko, nie Button-Farbe, nie Status ohne Agentenbezug.
3. **Charakter auf Wunsch.** Stärke steckt im Theme, nicht im Standard: *Font → Based* schaltet Schibsted
   Grotesk ein – eine Schrift für alles: Oberfläche, Seiten, Ansichten, Meldungen (seit 23. 11. 2026; Literata ist
   nur noch die Seiten-Schrift „Serif“, auf jedem System dieselbe), *Stil → Bold* größere Titel und kräftige Überschriften (seit 18. 11. 2026 zwei
   getrennte Einstellungen – Bold wechselt die Schrift nicht mehr mit). Der Calm-Modus macht das Signal grau.
4. **Daten sehen aus wie Daten.** Feste Ziffern (`tabular-nums`) für Zahlen, Daten und Zeiten in der UI-Schrift;
   Monospace nur noch für IDs und Code (Entscheidung 14. 11. 2026).
5. **Personalisierbar.** Theme (Hell/Dunkel), Schrift (System/Based), Stil (Default/Bold), Marker (Butter/Mint/Sky/Rose), Dichte
   (Comfortable/Compact), Calm-Modus und Agent-Details sind Einstellungen. Alle Werte kommen aus Tokens
   (ADR 0009).

Warum leise: Research-Synthese vom 9. 11. — Nutzer von Notiz-Apps wollen, dass die Oberfläche zurücktritt;
erfolgreiche Apps (Obsidian, Bear) sind im Standard ruhig und lassen sich tief anpassen.

## Tokens in Kürze

| Bereich | Werte |
|---|---|
| Flächen | `canvas` #F6F6F6 / #111111 (Grund) · `bg` #FFFFFF / #191919 (Seite) · `surface-raised` #F4F4F4 / #242424 (Überfahren, Kacheln hinter Icons) · `sidebar` · `selected` · `line` |
| Text | `ink` #1C1C1C / #EBEBEB · `ink-2` (Seitentext) · `muted` #6A6A6A / #A3A3A3 (≥4,5:1 auf allen Flächen) |
| Aktion | `button` = Blau (#2369B3 / #2F74BE), eine primäre Aktion pro Ansicht; `accent-soft` für die Auswahl |
| Fokus, Auswahl | `focus-ring` blau (Tastatur-Fokus, fokussierte Tabelle, Zelleneditor, markiertes Medium) · `selection-bg` (markierter Text) – nie Marker (BSD-367) · `accent-soft` (gewählte Zeile) · `selected` (Überfahren, Menüeinträge, neutral) |
| Signal | `marker` #F1DE8A (Fläche, Tag) · `marker-strong` #E0C24A (3-px-Strich) · `marker-calm` |
| Status | Ready, Review, Blocked, Neutral als Tönungen mit Tinte; „In progress“ = Marker |
| Schrift | Default: Systemschrift, Titel 32/650, Text 16/1.68, Beschreibung 13/450 +0,005 em, Meta 12/500 +0,01 em, Tab-Label 10,5/600 +0,02 em · Font Based: Schibsted Grotesk überall · Seiten-Schrift Serif: Literata · Stil Bold: Titel 40/800, Text 17/1.7 · Mono 11,5 für Daten |
| Bedienelemente | `control-md` 32 (Standard) · `control-sm` 28 (nur dichte Daten) · `control-lg` 40 · `keycap` 20 · Beschriftung `label` 14/500 |
| Abstände | 4-px-Raster `space-1…8` · Seitenbreite 720 px · Randspalte 120 px · Icon-Leiste 56 px (`--rail-width`) + Bereichsleiste 200 px (verstellbar, zusammen 232–536 px, Standard 256) |
| Radien | 3 (Tags) · 6 (Code) · 10 (Nav, Kacheln) · 14 (Zeilen in Gruppen) · 18 (Karten, Gruppen, Popover) · 36 (Sheets) · Pille (Buttons, Picker, Tab-Leiste) · Icon 23 % |
| Icons | 2 px Strich, 24-px-Raster, runde Enden; Navigation zusätzlich gefüllt im aktiven Zustand; Touch-Ziel ≥ 44 px |
| Material | `data-material="glass"` auf Apple-Plattformen (Blur 22 px, Sättigung 180 %); sonst solid |
| Bewegung | 120/180 ms, ease-out, nur Deckkraft und Position |

Umschalter als Attribute am Wurzelelement: `data-theme`, `data-typeface="based"`, `data-style="bold"`, `data-density="compact"`,
`data-marker`, `data-calm` — siehe `packages/design-tokens/tokens.css`.

## Der Agent-Marker

| Wo | Wie |
|---|---|
| Absatz/Block, den ein Agent schrieb | 3-px-Strich `marker-strong` im Rand + Tag **Based** in der Randspalte mit Herkunft („aus deiner Aufnahme“) |
| Textstelle im eigenen Text | `marker`-Fläche hinter der Stelle |
| Datenbankzeile/Board-Karte, seit dem letzten Blick geändert | Punkt `marker-strong` (6 px): Zeile vorn, Karte oben rechts. Kein Strich am linken Rand (Elijá, 22. 12. 2026) |
| Graph-Knoten | `marker`-Füllung, `marker-strong`-Kontur |

Nie auf Buttons, Überschriften, Hintergründen, Fehlern oder für etwas, das ein Mensch getan hat. Der Marker
trägt Bedeutung nie allein: Tag, Tooltip und Screenreader-Label sagen es in Worten.

## Flächen und Elemente (v8)

- Desktop: Seitenleiste auf `canvas`, die Seite als Panel (`bg`, `shadow-panel`, Radius 16). Aktiver Nav-Eintrag
  = weiße Pille mit gefülltem Icon; Zähler als Badge.
- Tabs (Web/Desktop): ab dem zweiten Tab eine Leiste über dem Panel auf `canvas`; aktiver Tab wie der aktive
  Nav-Eintrag (`bg` + `shadow-panel`), Radius 10, Schließen-× erst beim Überfahren. Ziehen zeigt die Einfügestelle als
  `marker-strong`-Strich. ⌘-Klick/Mittelklick öffnet im Hintergrund, ⌘T/⌘W wo der Browser sie durchlässt.
- Listen sind Zeilen mit Haarlinie (`.group.lines`), 32 px hoch, ohne graue Fläche.
- Composer: graue Fassung, weißes Feld, darin Pillen **Agent · Compute · Permission** (Icon-Kreis + Label +
  Pfeil). Menüs: Popover mit Icon-Kacheln, Beschreibung, Häkchen; Compute = Auto/Fast/Deep/„Specific model…“,
  Permission = Ask every time / Ask before edits (Standard) / Work freely.
- Mobile: runde 44-px-Kopf-Buttons, Menü-Icon = zwei Striche ungleicher Länge, schwebende Tab-Leiste (Pille) mit
  gefülltem aktivem Icon und rundem Capture-Button, Capture als Sheet (Voice/Text/Photo).

## Kleine Schrift (v9)

Unter 20 px wird die Laufweite nur weiter, nie enger; kleine Größen bekommen etwas mehr Gewicht (450–600) und
Zeilenhöhe. Sekundärtext immer `muted`, nie heller. Nie eine Überschrift verkleinern. Auf Apple-Systemen
`font-optical-sizing: auto` lassen und nie „SF Pro Display“ erzwingen — die Systemschrift wählt unter 20 pt
selbst den Text-Schnitt. Ein Test prüft, dass kein Stil unter 20 px negativ gesperrt ist.

## Material je Plattform (v9)

| Plattform | Material |
|---|---|
| iOS · iPadOS · macOS | Liquid Glass nur auf schwebender Bedienung: Tab-Leiste, Kopf-Buttons, Toolbars, Seitenleiste, Sheets, Popover |
| Windows 11 | Mica für Fenster/Seitenleiste, Acrylic für Menüs (nativ über Tauri) |
| Android | Material-Flächen ohne Blur, Navigationsleiste mit Pillen-Indikator, Capture als FAB |
| Linux · Web | solide `surface-raised` + `shadow-float` |
| Barrierefreiheit | „Transparenz reduzieren“ oder Calm-Modus → überall solide |

Text, Listen und Seiten liegen nie auf Glas. Auf iOS kommt echtes Glas nur über native Leisten um die
Web-Ansicht — offene Architekturfrage.

## Muster

- **Home (eine Liste, seit 11. 12. 2026; löst den Zeitbogen aus Mockup v10 ab):** zwei Spalten. Links die Begrüßung
  mit Datum und Zählung, darunter **eine Liste** mit allem, was Aufmerksamkeit braucht, in Gruppen nach Zeit: „Needs
  you“, „Running“, „Overdue“, „Today“, „Tomorrow“, „Next 7 days“, „Finished“. Zeilen in Standardhöhe (Icon, Titel,
  Herkunft in `muted`, Zeit rechts); Arbeit eines Agenten nennt den Agenten in Worten. j/k oder ↑/↓ wandern, „e“ erledigt
  (fällige Zeile wird in ihrer Datenbank abgehakt, Hinweis mit „Undo“), Enter öffnet, Esc hebt die Auswahl auf. Ganz ohne Maus: „z“ nimmt „e“ zurück, Home/End springen ans Ende,
  „a“/⇧„a“/„d“ beantworten eine Freigabe, „i“ springt in den Composer, Esc dort zurück in die Liste (Register:
  `shell/keymap.ts`, Abschnitt „Home“). Rechts
  auf `surface-soft` die Vorschau des gewählten Eintrags mit seinen Aktionen; ohne Auswahl steht dort „Good morning“:
  ein Satz aus echten Ereignissen, die Woche als Balken je Tag, „New page“/Suche/Recent und unten der Composer mit der
  Auftragskarte. Schmal (unter 46 rem) stehen Liste und rechte Spalte untereinander. Agent- und Projekt-Detail
  als eigene Seiten (`#agent-<id>`, `#project-<id>`).
- **Seite:** Breadcrumb, Titel, Metazeile, Randspalte für Agent-Notizen, Text max. 720 px.
- **Datenbank (14. 11. 2026, Notion-Aufbau; Aussehen seit 22. 11. 2026 wie auf basednotes.app):** Ansichten als Pillen
  mit Icon, die aktive Ansicht trägt eine Unterlinie; inline mit nur einer Ansicht kein einzelner Tab („Table“),
  leerer Titel unsichtbar. Werkzeugleiste gedimmt (inline und auf der ganzen Seite), beim Überfahren oder mit Fokus voll;
  gesetzte Filter und „New“ bleiben voll. „New“ ist neutral (`surface-raised`), weil die aktive Ansicht schon in Tinte
  steht. Tabelle nur mit waagrechten Haarlinien über die ganze Breite, Spaltenkopf in `muted` ohne Typ-Icon (der Typ
  steht im Spaltenmenü), Fußzeile ohne Linie – Berechnungen erst beim Überfahren. Spalten ohne festgelegte Breite
  wachsen im gleichen Verhältnis, bis die Tabelle die Seite füllt (höchstens doppelt so breit); wer eine Spalte zieht,
  legt die Breiten fest. Status ist ein Tag wie jedes andere (eckig, ohne Punkt). Datum kurz („Feb 12“, mit Jahr nur
  außerhalb des laufenden Jahres), solange die Spalte kein eigenes Format hat. Daten in der UI-Schrift, Mono nur für IDs.
  Alle Ansichten stehen auf einer Kante: auf der Datenbank-Seite auf der des Titels (`--dbui-inset: 0`), sonst mit
  `--dbui-inset`. Board: Spalten teilen sich die Breite (höchstens doppelte Grundbreite), eine leere Spalte „No …“
  erscheint nicht, die Knöpfe im Spaltenkopf erst beim Überfahren oder mit Fokus. Timeline und Kalender: Einträge
  tragen die Farbe ihres Status (neutral bleibt grau), die Spalte „No date“ ist zu, solange nichts ohne Datum da ist.
  Liste: Zeilen hängen ihren Innenabstand heraus. Galerie: Karten ohne Bild sind eine ruhige Fläche ohne leeres Cover.
- **Seitenkopf (22. 11. 2026, wie auf basednotes.app):** oben rechts nur Stand („Edited …“), Favorit, Share, Chat und
  „•••“. Export und Papierkorb stehen im •••-Menü. Unter dem Titel steht „Created …“, „Edited …“ nicht noch einmal.
- **Hülle (11. 12. 2026, Aufbau wie Macro):** ganz links die Icon-Leiste (56 px, `canvas`): oben „Create“, dann ein
  Icon-Knopf (40 px, `control-lg`) je Bereich – Search, Home, Chat, Library, Tasks, Calendar, Agents, Connections, For you, Notifications –, unten Trash und
  Settings. Namen stehen im Tooltip; der aktive Bereich ist die weiße Pille (`bg` + `shadow-panel`). Daneben steht die
  Leiste des Bereichs (heute der Seitenbaum), verstellbar. Neue Bereiche kommen als Eintrag in `shell/sidebarNav.ts`
  dazu, nicht als Zeile im Seitenbaum.
  Passen nicht alle Bereiche in die Höhe, stehen die letzten hinter „More“ (`foldRail` in `shell/sidebarNav.ts`);
  der offene Bereich bleibt sichtbar, Trash und Settings bleiben unten.
- **Leiste je Bereich (11. 12. 2026):** ein Bereich zeigt seine eigene Leiste, indem sein Screen `<AreaSidebar>` rendert
  (`shell/areaSidebar.tsx`): Abschnitte (`AreaSection`) mit Zeilen (`BasedNavRow`) – Ordner, Kalender, Ansichten,
  Filter. Sie steht an der Stelle des Seitenbaums; Bereiche ohne eigene Leiste zeigen den Baum. In der geteilten
  Ansicht gilt die Leiste der aktiven Hälfte. → aus der Icon-Leiste führt auf die gewählte Zeile, ← zurück, ↑/↓ durch
  die Zeilen. Calendar ist das Muster (`calendar/CalendarScreen.tsx`).
  ⌘\ blendet nur diese Leiste aus, die Icon-Leiste bleibt; „Show sidebar“ steht dann oben in der Icon-Leiste
  (Überfahren zeigt die Leiste als Karte daneben). Im schmalen Fenster (unter 860 px) klappt weiter alles ein.
  Nach `g` oder `s` zeigt die Kurzanzeige nach 350 ms die Folgetasten (`chordHint` in `shell/goKeys.ts`).
- **Eingang (11. 12. 2026, Aufbau wie Macro):** zwei Bereiche in der Icon-Leiste. „Notifications“ zeigt, was passiert
  ist: links die Liste (eine Zeile je Sache, mehrere Meldungen zur selben Sache als Stapel mit „n more“, Trenner nach
  Zeit, ungelesen = Punkt in Tinte links und fetter Titel), rechts die Vorschau als ruhige Fläche (`surface`); ist der
  Bereich schmaler als 46 rem, steht nur eine der beiden, die Vorschau mit „Back“. „Mark done“ erscheint in der Zeile an der Stelle der Zeit.
  Tasten J/K, ↵, E, U; die Leiste zeigt die Zahl der ungelesenen. „For you“ schlägt vor, was als Nächstes zu tun ist:
  in der Leiste des Bereichs die Listen (Today, To do, Suggestions, Done) und Themen, im Panel eine Spalte (max. 720 px) mit Gruppen wie in
  den Einstellungen; ein Klick öffnet den Vorschlag als Dialog, erst dort wird gestartet. Erledigtes und Verworfenes
  bleibt bis zum Verlassen gedimmt stehen, mit „Undo“. Kein Zähler an „For you“. Stile: `apps/web/src/inbox/inbox.css`.
- **Geteilte Ansicht (11. 12. 2026, wie Macro):** ⌥-Klick auf eine Seite oder einen Bereich, oder „Open in split
  view“ im Rechtsklick-Menü, öffnet das Ziel neben der offenen Ansicht. Zwei Panels nebeneinander (Abstand `space-2`),
  je ein Tab mit eigenem Verlauf; die aktive Hälfte ist das Panel wie immer (`bg`, `shadow-panel`), die andere liegt
  auf `surface-soft` mit Linie statt Schatten. Leisten und ⌘K wirken auf die aktive Hälfte. Unter 720 px Platz bleibt
  nur die aktive Hälfte sichtbar. Auflösen über den Knopf am Ende der Tab-Leiste.
- **Tastatur (11. 12. 2026, „alles tastaturbasiert“):** Jede Taste steht im Register `apps/web/src/shell/keymap.ts`.
  Der Hülle gehören ohne Modifikator `g` + Buchstabe (Sprung in einen Bereich, Feld `jump` in `NAV`), `c` (Create),
  `/` (Suche) und `s` + Taste (geteilte Ansicht); ⌥Enter öffnet das fokussierte Ziel daneben. Listen in allen
  Bereichen nutzen `shell/listKeys.ts`: j/k oder ↓/↑, Enter, ⌥Enter, e = erledigt, x = auswählen, Esc. Eigene Tasten
  eines Bereichs stehen im Register mit `scope: "area"` und dem Namen des Bereichs. In Textfeldern, Menüs, Dialogen,
  Tabellen und im Editor gelten einfache Tasten nie.
- **Seitenleiste (22. 11. 2026, wie auf basednotes.app):** ohne Teamspaces gibt es keinen Abschnitt „Teamspaces“ und
  keine Zeile „Create a teamspace“. Angelegt wird über „•••“ am Abschnitt „Private“ („New teamspace…“); mit dem ersten
  Teamspace erscheint der Abschnitt mit seinem „+“ wie bisher.
- **Abschnitt („Section“):** Toggle-Überschrift mit Hintergrundfarbe = Fläche (Radius 14) um Überschrift und Inhalt,
  Farbe aus den Block-Tokens, Linien darin leiser; eingebettete Datenbanken liegen ohne eigene Fläche darin. Slash
  „Section“ legt eine graue an, die Farbe kommt über Blockmenü → Color.
- **Graph:** Projekte gefüllt in Tinte, Seiten als Ringe, Agent-Änderungen im Marker.
- **Einstellungen → Darstellung:** Theme, Stil, Marker, Dichte, Calm, Agent-Details.
- **Icons:** Linien auf 24-px-Raster, 2 px, runde Enden; gefüllt im aktiven Zustand. Kein Emoji, kein „Sparkle“ für KI.
- **Ton:** kurz, aktiv, Buttons nennen die Aktion („Ask“, „Approve“). Agenten sagen, was sie taten und was
  sie brauchen.

## Logo

Ein **b in einem Strich mit blauem Punkt im Bauch** (Elijá, 22.12.2026). Es ist das Zeichen von Publit, oben und
unten gespiegelt: gleiche Rundung, gleiche Strichstärke, der Punkt blau statt gelb. Flach, ohne Verlauf und Schatten.

- **Farben:** Strich #1D1D1F, Punkt #0A66F0 auf Weiß; dunkel Strich #F5F5F7, Punkt #1470F5 auf #1C1C1E. Kein Gelb.
- **Eine Quelle:** `docs/design/logo/build.mjs` enthält die Geometrie und schreibt alle SVG- und PNG-Dateien (Web, Website,
  Mac, iPhone hell und dunkel, Watch). Nie eine Datei von Hand ändern; `apps/web/src/logoFiles.test.ts` prüft das.
- `based-icon-light.svg`, `based-icon-dark.svg`: App-Icon (Kachel mit 23 % Radius und Haarlinie).
- `based-mark.svg`, `based-mark-on-dark.svg`: das Zeichen allein, für jede Größe ab 16 px.
- Wortmarke: Zeichen + „based“ klein, Systemschrift 650, −0,03 em. Schutzraum: eine Stammbreite.

### Logo-Intro (Ausnahme von der Bewegungsregel)

Beim ersten Start zeichnet sich das Zeichen einmal über der Überschrift des Willkommensbildschirms
(`apps/web/src/components/LogoIntro.tsx`, Ablauf als getestete Zeitfunktion in `logoTimeline.ts`):

1. Der Strich läuft in einem Zug den Stamm hinunter, um den Bauch und zurück zum Stamm.
2. Der blaue Punkt setzt sich hinein und gibt dabei einmal kurz nach.

Das ist ein Markenmoment, kein UI-Übergang. Regeln: läuft genau einmal (rund 1,5 s), nie in Schleife, nie als
Ladeanzeige im Alltag; mit „Bewegung reduzieren“ steht sofort das fertige Zeichen; das letzte Bild ist das ruhende
Zeichen. Der Punkt nutzt das feste `logo-dot` (bleibt blau, auch wenn eine andere Farbe gewählt ist).

Auf basednotes.app läuft derselbe Ablauf beim Laden jeder Seite einmal im Kopf, dort als CSS
(`apps/website/scripts/build.mjs`); Hover lässt nur den Punkt einmal kurz nachgeben.

## Arbeiten mit der Tastatur · 18.12.2026

Ein Pfad, ein Titel, eine vorrangige Aktion. Wie in Notion steht direkt unter einem Zeilentitel die
Feldliste. Die Seitenvorschau und die ganze Seite beziehen ihre Felder aus demselben Schema und nutzen die
Editoren der Tabelle. Die Vollseite lädt bei Bedarf nur das fehlende Schema. Eine gesperrte Datenbank bleibt
auch beim direkten Öffnen gesperrt. Die Titelzeile einer Datenbank lässt möglichst viel Platz für Daten.

Wie in Linear bleiben Stand, Zuständigkeit und Zeit in einer Zeile. Werkzeuge erscheinen auch bei Tastaturfokus.
Die Dichte gilt für die sichtbare Zeile und für die Berechnung der Scrollposition. Bei wenig Platz weicht zuerst
ergänzender Text. Wie bei Superhuman stehen Tasten direkt an der Aktion und als kurze Übersicht am Rand der
Arbeitsfläche. Die Leiste zeigt nur gerade verfügbare Befehle. Keine neuen Farben, Schriften oder Bewegungen.
