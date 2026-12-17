# Designsprache „Based Default“

Stand 9. 11. 2026, entschieden mit Elija (ADR 0012, Nachtrag v8/v9). Quelle der Werte: `packages/design-tokens/tokens.json`;
das teilbare Brand-Book liegt als Design-System-Artefakt „Based“ in Claude, die Entwürfe auf dem Canvas
„Based – Design“.

**Bedienelemente:** Größe, Schrift, Zustände und Einblendungen jedes Elements stehen verbindlich in
[`elements.md`](elements.md) (Element-System v11, 17. 11. 2026).

## Grundsätze

1. **Leise im Standard, aber greifbar.** Systemschrift, ruhige Farben — gruppiert wird mit Flächen
   (`surface-raised`, große Radien, Pillen), nicht mit Haarlinien. Die Seite selbst bleibt ruhig und deckend.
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
| Flächen | `canvas` #F1F1EE / #141414 (Grund) · `bg` #FFFFFF / #191919 (Seite) · `surface-raised` #F2F2EF / #262626 (Gruppen, Karten, Pillen) · `sidebar` · `selected` · `line` |
| Text | `ink` #1F1F1D / #E9E9E6 · `ink-2` (Seitentext) · `muted` #6B6A65 / #A3A29D (≥4,5:1 auf allen Flächen) |
| Aktion | `button` = Tinte, eine primäre Aktion pro Ansicht |
| Fokus, Auswahl | `focus-ring` grau / weiß (Tastatur-Fokus, fokussierte Tabelle, Zelleneditor, markiertes Medium) · `selection-bg` (markierter Text) · `selected` (Zeilen, Menüeinträge) – neutral, nie Marker (BSD-367) |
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
| Datenbankzeile/Board-Karte, seit dem letzten Blick geändert | 3-px-Strich am linken Rand |
| Graph-Knoten | `marker`-Füllung, `marker-strong`-Kontur |
| Nachricht des Hauptagenten auf Home | 3-px-Strich links |

Nie auf Buttons, Überschriften, Hintergründen, Fehlern oder für etwas, das ein Mensch getan hat. Der Marker
trägt Bedeutung nie allein: Tag, Tooltip und Screenreader-Label sagen es in Worten.

## Flächen und Elemente (v8)

- Desktop: Seitenleiste auf `canvas`, die Seite als Panel (`bg`, `shadow-panel`, Radius 16). Aktiver Nav-Eintrag
  = weiße Pille mit gefülltem Icon; Zähler als Badge.
- Tabs (Web/Desktop): ab dem zweiten Tab eine Leiste über dem Panel auf `canvas`; aktiver Tab wie der aktive
  Nav-Eintrag (`bg` + `shadow-panel`), Radius 10, Schließen-× erst beim Überfahren. Ziehen zeigt die Einfügestelle als
  `marker-strong`-Strich. ⌘-Klick/Mittelklick öffnet im Hintergrund, ⌘T/⌘W wo der Browser sie durchlässt.
- Gruppen sind Flächen: Listen in `surface-raised` mit Radius 18, Zeilen mit 40-px-Icon-Kachel.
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
  Herkunft in `muted`, Zeit rechts); Arbeit eines Agenten trägt den Marker-Strich. j/k oder ↑/↓ wandern, „e“ erledigt
  (fällige Zeile wird in ihrer Datenbank abgehakt, Hinweis mit „Undo“), Enter öffnet, Esc hebt die Auswahl auf. Ganz ohne Maus: „z“ nimmt „e“ zurück, Home/End springen ans Ende,
  „a“/⇧„a“/„d“ beantworten eine Freigabe, „i“ springt in den Composer, Esc dort zurück in die Liste (Register:
  `shell/keymap.ts`, Abschnitt „Home“). Rechts
  auf `surface-soft` die Vorschau des gewählten Eintrags mit seinen Aktionen; ohne Auswahl steht dort „Good morning“:
  ein Satz aus echten Ereignissen, die Woche als Balken je Tag, „New page“/Suche/Recent und unten der Composer mit der
  Auftragskarte. Schmal (unter 46 rem) stehen Liste und rechte Spalte untereinander. Agent- und Projekt-Detail
  als eigene Seiten (`#agent-<id>`, `#project-<id>`).
- **Seite:** Breadcrumb, Titel, Metazeile, Randspalte für Agent-Notizen, Text max. 720 px.
- **Datenbank (14. 11. 2026, Notion-Aufbau; Aussehen seit 22. 11. 2026 wie auf basednotes.app):** Ansichten als Pillen
  mit Icon, die aktive Ansicht ist die eine Pille in Tinte; inline mit nur einer Ansicht kein einzelner Tab („Table“),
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

Ein **Stencil-b aus zwei weichen Blöcken, die auf einer Basis stehen** (Variante „Soft blocks — C ·
Rendered“): Stamm und Bauch sind Blöcke, die Basis ist der Marker. Dateien in `docs/design/logo/`:

- `based-icon-light.svg`, `based-icon-dark.svg` — App-Icon (gerendert, Kachel mit 23 % Radius)
- `based-mark.svg`, `based-mark-on-dark.svg` — Zeichen ab 32 px
- `based-mark-small.svg`, `based-mark-small-on-dark.svg` — flach, für ≤ 24 px (Seitenleiste, Favicon)
- Wortmarke: Zeichen + „based“ klein, Systemschrift 650, −0,03 em. Schutzraum: eine Stammbreite.

### Logo-Intro (Ausnahme von der Bewegungsregel)

Beim ersten Start „tippt“ sich das Zeichen einmal über der Überschrift des Willkommensbildschirms
(`apps/web/src/components/LogoIntro.tsx`, Ablauf als getestete Zeitfunktion in `logoTimeline.ts`):

1. Ein gelber Punkt zieht sich in einem Zug zur Basislinie auf.
2. Eine Einfügemarke in Blockfarbe (nie Gelb) blinkt dort, wo als Nächstes getippt wird.
3. Der Stamm fällt auf die Linie, dann der Bauch. Die Linie federt nach, die Blöcke kippeln über ihre Kanten
   aus und bleiben stehen.

Das ist der einzige Ort mit Federn und Drehung – ein Markenmoment, kein UI-Übergang. Regeln: läuft genau
einmal (rund 2 s bis das Zeichen steht), nie in Schleife, nie als Ladeanzeige im Alltag; mit „Bewegung
reduzieren“ steht sofort das fertige Zeichen; das letzte Bild ist das ruhende Zeichen. Die Basis nutzt das
feste `logo-base` (bleibt gelb, auch wenn eine andere Marker-Farbe gewählt ist).

Auf basednotes.app läuft derselbe Ablauf beim Laden jeder Seite einmal im Kopf, dort als CSS
(`apps/website/scripts/build.mjs`); Hover gibt einen einzelnen „Anschlag“. Gehüpft wird nirgends mehr.

### J4 · Bereiche und Ziele

O04. Die achte Standardposition verdrängte in kleineren Fenstern die Beschriftungen. Die Schiene folgt den sieben Hauptbereichen im Zielbild. Wie in [Linear](https://linear.app/docs/sidebar-and-navigation) gibt es eine kurze gemeinsame Navigation und persönliche Direktzugriffe. „People“ ist zuerst eine Zeile der Library bei Drive. Wer sie täglich nutzt, kann ihren Knopf wie zuvor in der Schiene behalten. In einer gespeicherten Reihenfolge bleibt ihr Platz erhalten. Am Telefon bleiben die Kontakte unter „More“ direkt erreichbar. Die Kontaktdetails selbst ändern sich nicht.

Im Raster hat Schreiben Vorrang. Nach dem Abwählen der Zelle mit Esc darf die Navigation wieder auf G antworten. Die Vorschau der Folgetasten nennt auch Graph, Meetings und Coding, sofern sie im Build und mit der aktuellen KI-Einstellung erreichbar sind. Vorbild sind [Linears Tastenkombinationen](https://linear.app/docs/keyboard-shortcuts).

Der Hinweis nach G kann bei geringer Fensterhöhe die ersten Einträge über den Rand schieben. Die Ziele teilen sich die Breite wie in der [Tastaturhilfe von Gmail](https://support.google.com/mail/answer/6594). Die Reihenfolge beim Lesen bleibt erhalten.

Wenn der persönliche Direktzugriff fehlt, gab es im Kopf von People keinen Weg zurück zum Hauptbereich. Wie bei Drive zeigt der Pfad Library und die Liste. Ein Kontakt behält zusätzlich die Verknüpfung zu People. Das orientiert sich an den verlinkten Pfaden von Notion. Der persönliche Direktzugriff ändert den Ort des Inhalts nicht.
