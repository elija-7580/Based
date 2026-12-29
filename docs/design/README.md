# Designsprache „Based Default“

Stand 22. 12. 2026 (v13), entschieden mit Elija (ADR 0012, Nachträge v8/v9/v13). Quelle der Werte: `packages/design-tokens/tokens.json`;
das teilbare Brand-Book liegt als Design-System-Artefakt „Based“ in Claude, die Entwürfe auf dem Canvas
„Based – Design“.

**Bedienelemente:** Größe, Schrift, Zustände und Einblendungen jedes Elements stehen verbindlich in
[`elements.md`](elements.md) (Element-System v13, 22. 12. 2026).

## Grundsätze

1. **Der feste Grund unter deiner Arbeit.** Systemschrift, weiße Flächen bis an den Rand, eine Linie dazwischen, keine
   Kacheln. Weich wie Apple, geordnet wie Notion, schnell wie Linear. Aussehen folgt der Funktion: erst klären, was man an
   der Stelle tut. Die Regeln Schritt für Schritt stehen am Anfang von [`elements.md`](elements.md).
2. **Ein Zeichen, eine Farbe.** Der Kreis zeigt überall den Stand: offen, in Arbeit, wartet auf dich, fertig. Blau heißt
   „das wartet auf dich“, „das ist neu“ oder „die eine Entscheidung“. Der Marker (Textmarker-Ton) steht nur hinter Text,
   den ein Agent in einer Seite geschrieben hat; nie Deko, nie Button-Farbe, nie Status.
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
| Flächen | `bg` = `canvas` #FFFFFF / #1C1C1E (jede Fläche) · `sidebar` #F5F5F7 / #262628 (die einzige getönte Spalte) · `surface-raised` #F2F2F5 / #2E2E31 (Überfahren, Marken) · `surface-card` #FFFFFF / #2A2A2D (obenauf) · `selected` #E8E8ED / #3A3A3E · `line` #EBEBEF / #303033 |
| Text | `ink` #1D1D1F / #F5F5F7 · `ink-2` (Seitentext) · `muted` #6E6E73 / #A3A3AA (≥4,5:1 auf allen Flächen) |
| Aktion | `button` = Blau (#0A66F0 / #1470F5), eine primäre Aktion pro Ansicht; `accent` #0A66F0 / #5CA3FF für Text, Punkt und Icon; `accent-soft` für die Auswahl mit Vorschau |
| Fokus, Auswahl | `focus-ring` blau (Tastatur-Fokus, fokussierte Tabelle, Zelleneditor, markiertes Medium, Einfügestelle beim Ziehen) · `selection-bg` (markierter Text) – nie Marker (BSD-367) · `accent-soft` (gewählte Zeile) · `selected` (Ort in der Navigation) |
| Signal | `marker` #F1DE8A (Fläche, Tag) · `marker-strong` #E0C24A (Strich am Absatz) · `marker-calm`, nur für Text von Agenten in Seiten |
| Status | Kreis: `ring` (offen), `ink` (in Arbeit), `button` (wartet auf dich), `tick` (fertig), `danger` (gescheitert); immer mit Wort |
| Schrift | Default: Systemschrift, Titel 32/650, Text 16/1.68, Beschreibung 13/450 +0,005 em, Meta 12/500 +0,01 em, Tab-Label 10,5/600 +0,02 em · Font Based: Schibsted Grotesk überall · Seiten-Schrift Serif: Literata · Stil Bold: Titel 40/800, Text 17/1.7 · Mono 11,5 für Daten |
| Bedienelemente | `control-md` 32 (Standard) · `control-sm` 28 (nur dichte Daten) · `control-lg` 40 · `keycap` 20 · Beschriftung `label` 14/500 |
| Abstände | 4-px-Raster `space-1…8` · Seitenbreite 720 px · Randspalte 120 px · eine Leiste, Standard 256 px, verstellbar; eingeklappt 48 px |
| Radien | 4 (Tags) · 6 (Code, Blockauswahl) · 9 (Zeilen, Knöpfe, Felder) · 12 (Menüs, Karten) · 14 (Schwebendes) · 36 (Sheets) · Pille (Zähler, Gesichter) · Icon 23 % |
| Icons | 2 px Strich, 24-px-Raster, runde Enden; Navigation zusätzlich gefüllt im aktiven Zustand; Touch-Ziel ≥ 44 px |
| Material | `data-material="glass"` auf Apple-Plattformen (Blur 22 px, Sättigung 180 %); sonst solid |
| Bewegung | 120/180 ms, ease-out, nur Deckkraft und Position |

Umschalter als Attribute am Wurzelelement: `data-theme`, `data-typeface="based"`, `data-style="bold"`, `data-density="compact"`,
`data-marker`, `data-calm` — siehe `packages/design-tokens/tokens.css`.

## Der Agent-Marker

| Wo | Wie |
|---|---|
| Absatz/Block, den ein Agent schrieb | Tag **Based** mit Herkunft („aus deiner Aufnahme“). Kein Strich am linken Rand (Elijá, 22. 12. 2026) |
| Textstelle im eigenen Text | `marker`-Fläche hinter der Stelle |
| Datenbankzeile/Board-Karte, seit dem letzten Blick geändert | ruhiger Punkt in `muted` mit dem Namen „Changed by Based“ (seit 22. 12. 2026, kein Gelb) |
| Graph-Knoten | `marker`-Füllung, `marker-strong`-Kontur |

Nie auf Buttons, Überschriften, Hintergründen, Fehlern oder für etwas, das ein Mensch getan hat. Der Marker
trägt Bedeutung nie allein: Tag, Tooltip und Screenreader-Label sagen es in Worten.

## Flächen und Elemente (v8)

- Desktop: eine Leiste auf `sidebar`, daneben die Seite auf `bg` bis an den Rand, eine Linie dazwischen. Aktiver Eintrag
  = `selected`, Name 600, Icon gefüllt; Zähler als Zahl in `accent`, wenn etwas neu ist.
- Tabs (Web/Desktop): ab dem zweiten Tab eine Leiste über dem Panel auf `canvas`; aktiver Tab wie der aktive
  Nav-Eintrag (`bg` + `shadow-panel`), Radius 10, Schließen-× erst beim Überfahren. Ziehen zeigt die Einfügestelle als
  Linie in `focus-ring`. ⌘-Klick/Mittelklick öffnet im Hintergrund, ⌘T/⌘W wo der Browser sie durchlässt.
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
  legt die Breiten fest. Status ist ein Kreis mit Text (v13). Datum kurz („Feb 12“, mit Jahr nur
  außerhalb des laufenden Jahres), solange die Spalte kein eigenes Format hat. Daten in der UI-Schrift, Mono nur für IDs.
  Alle Ansichten stehen auf einer Kante: auf der Datenbank-Seite auf der des Titels (`--dbui-inset: 0`), sonst mit
  `--dbui-inset`. Board: Spalten teilen sich die Breite (höchstens doppelte Grundbreite), eine leere Spalte „No …“
  erscheint nicht, die Knöpfe im Spaltenkopf erst beim Überfahren oder mit Fokus. Timeline und Kalender: Einträge
  sind grau und tragen den Kreis ihres Status (elements.md, v13 Punkt 8), „No date“ ist zu, solange nichts ohne Datum da ist.
  Liste: Zeilen hängen ihren Innenabstand heraus. Galerie: Karten ohne Bild sind eine ruhige Fläche ohne leeres Cover.
- **Seitenkopf (22. 11. 2026, wie auf basednotes.app):** oben rechts nur Stand („Edited …“), Favorit, Share, Chat und
  „•••“. Export und Papierkorb stehen im •••-Menü. Unter dem Titel steht „Created …“, „Edited …“ nicht noch einmal.
- **Hülle (22. 12. 2026):** eine beschriftete Leiste mit sieben Bereichen (seit 24. 12.; Zugehöriges in der Spalte des
  Bereichs, siehe `elements.md` Punkt 12), darunter Favorites und Recent, unten Sync, Papierkorb und Einstellungen. Neue Bereiche kommen als Eintrag in `shell/sidebarNav.ts` dazu.
  Rechtsklick pinnt, verschiebt oder blendet aus, Ziehen sortiert um; das gilt pro Gerät. ⌘\ klappt auf eine schmale
  Spalte mit Symbolen ein; „Show sidebar“ steht dann oben darin (Überfahren zeigt die Leiste daneben). Zeichen in Zeilen
  ohne eigenes Icon sind Strichzeichen in `muted`.
- **Leiste je Bereich (22. 12. 2026):** ein Screen rendert `<AreaSidebar sub={…}>` (`shell/areaSidebar.tsx`). `sub` sind die
  Orte des Bereichs (Task list, Requests …) und stehen eingerückt unter seiner Zeile; `children` sind Listen, die nur dort
  gebraucht werden (Kalender, Ordner, Chats), und stehen anstelle des Seitenbaums. In der geteilten Ansicht gilt die
  Leiste der aktiven Hälfte. ↑/↓ durch die Zeilen; aus dem Seitenbaum führt ← zum offenen Bereich. Im schmalen Fenster
  (unter 860 px) klappt alles ein.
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

Das **schwarze B geht los** (Elijá, 25. 12. 2026): das große B aus der Überschriftenschrift der Website (Special Gothic
Expanded One, OFL 1.1), nach vorn geneigt, mit Beinen mitten im Schritt. Einfarbig, ohne Gesicht, Verlauf und Schatten.

- **Farben:** #1D1D1F auf Weiß; dunkel #F5F5F7 auf #1C1C1E. Kein Blau: das bleibt dem, was ein Mensch entscheidet.
- **Klein:** unter 24 px steht das B aufrecht und ohne Beine (`based-still.svg`): Chat, Mac-Icon bis 32 px und, auf weißer Kachel, der Browser-Tab (`based-tab.svg`; Safari färbt SVG-Symbole im Dunkelmodus nicht um und merkt sie sich nach Dateinamen, ein geändertes Zeichen braucht also einen neuen).
- **Eine Quelle:** `docs/design/logo/build.mjs` enthält die Geometrie und schreibt alle SVG- und PNG-Dateien (Web, Mac,
  iPhone hell und dunkel, Watch, Marketing), danach `desktop-icons.mjs` die Icons der Mac-App. Nie eine Datei von Hand
  ändern; `apps/web/src/logoFiles.test.ts` prüft das.
- `based-icon-light.svg`, `based-icon-dark.svg`: App-Icon (Kachel mit 23 % Radius und Haarlinie).
- `based-mark.svg`, `based-mark-on-dark.svg`: das Zeichen allein, ab 24 px.
- Die Website auf basednotes.app zeigt das alte b, bis die neue (`apps/website/src/next`) sie ersetzt.

### Logo-Intro (Ausnahme von der Bewegungsregel)

Beim ersten Start kommt das B über der Überschrift herein (`apps/web/src/components/LogoIntro.tsx`, Ablauf als getestete
Zeitfunktion in `logoTimeline.ts`): fünf Schritte von links, der Gang läuft aus, und es bleibt mitten im Schritt stehen.

Das ist ein Markenmoment, kein UI-Übergang. Regeln: läuft genau einmal (1,5 s), nie in Schleife, nie als Ladeanzeige im
Alltag; mit „Bewegung reduzieren“ steht sofort das fertige Zeichen; das letzte Bild ist das ruhende Zeichen.

## Einstieg: der Charakter der Website

Elijá, 25. 12. 2026: „Vielleicht können wir diesen Charakter auch ein bisschen in das Onboarding von Based bringen.“ Beim
ersten Start und in der Tour gilt eine Ausnahme von „Eine Farbe“ und „keine Kacheln“:

- **Tisch** (`Desk` in `apps/web/src/screens/Desk.tsx`): eine farbige Fläche von Rand zu Rand mit Punkten, Titel und einem
  Satz, je Schritt eine Farbe (`desk-*`). Die erste Frage steht ganz auf dem gelben Tisch. In Dunkel bleibt er hell.
- **Figuren:** Büropapiere mit Beinen aus der Website, eine je Schritt (dazu eine je Vorlage), immer auf der Kante des Tischs. Nur Schmuck
  (`alt=""`). Keine eigenen erfinden: `node docs/design/figures/build.mjs` holt sie aus `apps/website/src/next/lib/ink.mjs`.
- **Blauer Kugelschreiber:** höchstens einer im Titel (gedrucktes Wort durchgestrichen, das richtige daneben) und eine
  Anmerkung. Er ist immer ein Mensch. Vorgelesen wird nur, was stimmt. Die Wörter sind Umrisse (`pen.py`), keine Schrift.
- **Darunter** ist es wieder die App: weiße Fläche, Zeilen mit Linien. „Your data“ liest sich als Vertrag mit Paragrafen.
- **Vorlagen** (letzter Schritt; Elijá, 26. 12. 2026, zu den Karten mit grauen Symbolen: „diese kacheln schauen da nicht so
  cool aus“): jede hat einen eigenen kleinen Tisch in ihrer Farbe, der Name steht oben, die Figur unten auf der Kante. Vier
  in einer Reihe, am Telefon zwei. Kein Symbol, kein Schatten. „Import from Notion“ und „Start empty“ sind Zeilen mit Pfeil.
- **Einrichten mit KI** (Elijá, 26. 12. 2026: „so wirklich ein gut durchgeführtes Onboarding … nicht nur Daten importieren,
  sondern eigentlich gesamten Kontext geben“): vier Schritte zwischen „Your data“ und „This is a beta“, jeder überspringbar.
  Modelle verbinden, Team mit einem Modell je Agent, Wissen aus anderen Assistenten, andere KI-Apps am selben Gedächtnis.
  „Skip“ führt zur Wahl am Ende, „Not now“ nur zum nächsten Schritt. Das Team ist ein Vorschlag als Liste: jede Zeile lässt
  sich ändern, ein Satz an den Main Agent ergänzt sie, angelegt wird erst mit dem Knopf. Übernommene Memories sieht man
  vor dem Speichern; Privates bleibt draußen, bis man es dazunimmt. „team“ gibt es erst mit einem Modell. Am Telefon, im
  Build ohne AI und beim erneuten Öffnen fehlen alle vier. Code: `screens/AiSetup.tsx`, Regeln fürs Team: `team/onboardingTeam.ts`.
- **Am Telefon** reicht der Tisch hinter die Uhr, der Knopf weiter liegt auf jedem Schritt an derselben Stelle unten (50 px,
  volle Breite), „Back“ und „Skip“ leise darunter. Man wischt durch die Schritte. Es gibt noch keine Leiste.
- **iPhone-App, eine Ausnahme mehr** (Elijá, 25. 12. 2026, 18:03: „Funktionen sollen ruhig sein, aber halt das Onboarding und
  teilweise … diese Maskottchen“): Figuren dürfen dort auch stehen, wo noch nichts zu tun ist (beim Öffnen, im leeren
  Fragen-Blatt, in leeren Listen). Arbeit, Suche und Fehler bleiben ohne. Quelle `FigurePaths.swift`, erzeugt aus denselben SVGs.
  Den ersten Start selbst zeichnet dort SwiftUI (`StartScreen.swift`), mit denselben Texten, Farben, Figuren und Strichen;
  was er sagt und tut, beschreibt weiter das Web (`mobile/nativeStart.ts`).
- Ein Witz je Schritt, nie in Knöpfen, Fehlern oder dem, was man zum Entscheiden braucht.

## Figuren in leeren Bereichen

Elijá, 25. 12. 2026: Mac und iPhone sollen „stimmig sein“. Dieselben Tische und Figuren stehen klein dort, wo ein Bereich
noch leer ist (`EmptyDesk` in `apps/web/src/screens/Desk.tsx`), und die Tischfarben auf den Karten von „Jump back in“ und
hinter den Gesichtern der Agenten. Arbeitsschirme bleiben ruhig:

- **Eine Figur je Fläche**, je Bereich immer dieselbe Farbe und Figur (`EMPTY` in `Desk.tsx`).
- **Kein Kasten** (Elijá, 28. 12. 2026): sie steht frei auf einem flachen Boden in der Farbe des Bereichs. Sie wartet oder arbeitet, sie läuft nicht. In Dunkel sind die Striche hell. Im leeren Chat steht sie über dem Feld.
- **Nur wenn wirklich noch nichts da ist.** Nie bei einer Suche ohne Treffer, einem Filter, einem Fehler, im Papierkorb oder
  neben Arbeit. Auf Home steht deshalb keine.
- **Nur Schmuck:** Titel, Satz und nächster Schritt darunter sagen alles. Kein Stift, kein Witz.

## Arbeiten mit der Tastatur · 18.12.2026

Ein Pfad, ein Titel, eine vorrangige Aktion. Wie in Notion steht direkt unter einem Zeilentitel die
Feldliste. Die Seitenvorschau und die ganze Seite beziehen ihre Felder aus demselben Schema und nutzen die
Editoren der Tabelle. Die Vollseite lädt bei Bedarf nur das fehlende Schema. Eine gesperrte Datenbank bleibt
auch beim direkten Öffnen gesperrt. Die Titelzeile einer Datenbank lässt möglichst viel Platz für Daten.

Wie in Linear bleiben Stand, Zuständigkeit und Zeit in einer Zeile. Werkzeuge erscheinen auch bei Tastaturfokus.
Die Dichte gilt für die sichtbare Zeile und für die Berechnung der Scrollposition. Bei wenig Platz weicht zuerst
ergänzender Text. Wie bei Superhuman stehen Tasten direkt an der Aktion und als kurze Übersicht am Rand der
Arbeitsfläche. Die Leiste zeigt nur gerade verfügbare Befehle. Keine neuen Farben, Schriften oder Bewegungen.
