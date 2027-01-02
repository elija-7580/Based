# Element-System (v13)

Stand 22. 12. 2026. Diese Datei legt fest, **wie jedes Bedienelement in Based aussieht und sich verhält** – Größe,
Schrift, Fläche, Zustand, Einblendung. Sie ergänzt `README.md` (Designsprache, Farben, Marker) und `astryx.md`
(Bausteine im Code). Für alles, was man anklicken, antippen oder ausfüllen kann, gilt diese Datei zuerst.

Wer eine sichtbare Stelle baut oder ändert, nimmt ein Element aus Abschnitt 4. Gibt es keins, das passt, wird
**erst hier** ein neues beschrieben (mit Baustein in `packages/ui/src/astryx` und Eintrag im Design-Kit
`#prefs-kit`), dann gebaut. Einzelfälle in einer View gibt es nicht.

Für die Web-Bausteine gelten Abschnitte 1–5 und die Ergänzungen in Abschnitt 7. Für native Apps die
Plattformabschnitte zu SwiftUI und Compose beachten. Frühere Entwürfe und Messwerte sind historisch.

## Gestaltung seit 22. 12. 2026 (v13)

Mit Elijá am 22. 12. 2026 an echten Screens entschieden (drei Runden, die dritte angenommen: „Machen wir es mal so und
ich kann ja Stück für Stück verbessern.“). Richtung: Apple, Notion und Linear; weich, ruhig, ohne Erklärung verständlich.
**Dieser Abschnitt gilt vor allem, was weiter unten älter ist.** Nennt eine ältere Zeile noch „Fläche `surface-raised`“
für Gruppen, Karten, Felder oder Knöpfe, gilt stattdessen Weiß (`bg`). Nennt sie einen Marker-Strich links, einen
Präsenzpunkt oder eine getönte Kachel, gilt Punkt 3. Wer einen neuen Screen baut, geht diese Liste von oben nach unten durch.

**0 · Funktion zuerst.** Vor dem Aussehen steht ein Satz: Was tut man hier als Erstes, was als Zweites? Das Erste steht
oben links und ist ohne Klick zu sehen (Lauf-Seite: Freigabe, Ergebnis, nächster Schritt, erst dann der Ablauf).

**1 · Eine Farbe.** Alles ist weiß, grau und `ink`. Blau (`accent`, `button`) heißt nur dreierlei: das wartet auf dich, das
ist neu, das ist die eine Entscheidung. Rot (`danger`) heißt gescheitert oder löschen, sonst nichts; auch Überfälliges ist
`ink`, fett statt rot. Der Marker (Gelb) steht nur noch hinter Text, den ein Agent in einer Seite geschrieben hat.

**2 · Volle Fläche.** Am Desktop reicht jede Fläche bis an den Fensterrand; Leiste, Inhalt und rechte Spalte trennt genau
eine Linie (`line`). Keine Karte auf einem Grund, keine Kacheln nebeneinander, keine Rahmen um Listen. Abschnitte trennt
Abstand oder eine Linie. Eine Kante bekommt nur, was obenauf liegt: Menü, Knopf, Eingabe, Board-Karte.

**3 · Der Kreis zeigt den Stand.** Überall dasselbe Zeichen (`StatusCircle`): leerer Ring = offen, halber Bogen = in
Arbeit, blau mit Punkt = wartet auf dich, grau mit Haken = fertig, rot mit × = gescheitert, grau mit Strich = gestoppt.
Projekte zeigen ihren Fortschritt als Bogen (`ProgressCircle`), To-dos in Seiten haben denselben runden Haken. Der Stand
steht immer auch als Wort daneben oder im Namen der Zeile. Keine Striche links an Karten und Zeilen, keine Farbkacheln.

**4 · Eine Kopfzeile.** Jeder Bereich hat genau eine: Pfad und Titel links (`AreaTopbar`, der Titel ist das `h1`), rechts
Anzahl (`.area-count`, nur wenn Suche oder Filter sie zur Antwort machen) und Aktionen über `<AreaActions>` (`shell/AreaActions.tsx`). Der Screen selbst wiederholt weder
Titel noch Pfad. Detailseiten (Person, Lauf, Projekt) tragen ihren Namen als `h1` in `heading` im Inhalt. Darunter folgt
höchstens **eine** Zeile mit Umschalter, Filter und Suche.

**5 · Knöpfe.** Weiß mit weicher Kante (`shadow-control`), Radius `radius-control`, keine graue Pille. Kapseln am Rechner probiert und verworfen („die runden Knöpfe finde ich nicht so nice“, Elijá, 28. 12. 2026). Anlegen („New …“,
„Compose“) und „Assign task“ sind `secondary`; einzige Ausnahme ist „New“ in der Werkzeugzeile einer Datenbank als ganzer
Seite, die sonst keinen Knopf in der Kopfzeile hat. `primary` (Blau) trägt nur die eine Entscheidung: „Allow“, „Send“,
der Abschluss eines Dialogs; sie steht rechts, die Absage links daneben. Wer nur weiterführt („Open run“), ist nie blau. Selten Gebrauchtes ist `ghost` oder steht im Menü.
In Ruhe steht an keinem Knopf eine Taste (Elijá, 24. 12. 2026); sie erscheint, solange ⌘ gehalten wird, nie als Zeile am Ende einer Liste. Kein Knopf schwebt allein
im Inhalt: er gehört in die Kopfzeile oder an die Überschrift seines Abschnitts. Die eine Ausnahme ist der Hauptagent unten
rechts (`AgentButton`, Elijá, 28. 12. 2026): ein Reiter am unteren Rand, auf jeder Seite an derselben Ecke, `md`, `bg` mit Kante
`control-edge`, oben rund, ohne Schatten. Er sagt in Worten, worum es geht („Ask about this project“, `chat/askAbout.ts`, nie der
Titel). Arbeitet er oder braucht er ein Ja, steht dort der Kreis mit „Main agent is working“ oder „Main agent needs you“ (dann
`accent-soft`). Kein rundes Zeichen mit Gesicht: Das gehört Notion. Listen lassen am Ende Platz für ihn (`html[data-agent-button]` in `chat.css`); ein neuer Rollbereich, der bis in die Ecke reicht, kommt dort dazu.
Kein Bereich hat daneben ein eigenes Feld für den Hauptagenten, nur Home.

**6 · Felder.** Weiß mit feiner Kante; Fokus zeichnet `focus-ring`. Mehrere Zeilen eines Blatts (Mail schreiben) trennt
eine Linie, die Felder darin haben keinen eigenen Rahmen.

**7 · Zeilen.** Einzeilig, `md` (32): Kreis oder Icon, Titel in `ink`, Kontext in `description`, Zeit rechts. Zwei Zeilen
nur, wo der zweite Satz zur Wahl nötig ist (Eingang, Connections, Einstellungen). Gewählt ist `selected`, in
Listen wie in der Navigation; überfahren `surface-raised`. Kein blauer Balken (Elijá, 26. 12. 2026: „das ist ja richtig arsch“).
Eine Aktion am Zeilenende löst die Zeit ab, sie liegt nie über einem Verlauf.

**8 · Datenbank.** Nur waagrechte Linien. Status als Kreis mit Text, „Priority“ als Balken mit Text (`PriorityIcon`:
ein bis drei Balken, „Urgent“ ein volles Feld mit „!“), jede andere Auswahl als neutrale Marke (`surface-raised`) mit
kleinem Farbpunkt. Die aktive Ansicht trägt eine Unterlinie. **Aufgaben** („All tasks“) stehen nach Status gruppiert:
zuerst, was auf dich wartet, dann was läuft, was offen ist, zuletzt Fertiges mit leisem Namen; leere Gruppen fehlen.
„New“ steht einmal, am Ende der offenen. Der
Gruppenkopf ist Kreis, Name (`heading`) und Anzahl; beim Überfahren kommen davor im Rand der Pfeil und „+“ für eine
Aufgabe mit diesem Status, bei geschlossener Gruppe steht der Pfeil immer da. Der Knopf zur Gruppe sagt, wonach
gruppiert ist („Grouped by status“). Beim Öffnen ist die erste Zeile nur leise getönt (`data-rest`): Zellrahmen und
Werkzeuge kommen mit der ersten Taste oder dem ersten Klick. Die Spalte „Status“ entfällt, dafür steht der Kreis vor dem Namen: ein Klick oder **S** öffnet sein Menü.
Die Gruppen sind nur Anzeige (`taskListGroup`), eine eigene Wahl unter „Group“ geht vor. Test: `e2e/tasks-area.spec.ts`.

Die übrigen Ansichten (seit 23. 12. 2026, Test `e2e/database-look.spec.ts`):

- **Board:** Spalten ohne eigene Fläche, `space-5` auseinander. Kopf wie ein Gruppenkopf (Kreis, Name in `heading`,
  Anzahl), darunter Karten in `bg` mit Kante `line`. Eine Fläche (`surface-raised`) hat die Spalte nur, solange eine Karte
  über ihr hängt. Genauso die Boards für Läufe und GitHub-Issues (`.runs-col`).
- **Timeline und Kalender:** Einträge sind grau (`surface-raised`), davor steht der Kreis des Status. Hellblau
  (`accent-soft`) ist nur, was auf dich wartet; Fertiges und Gestopptes steht in `muted`. Passt der Name nicht in einen
  kurzen Balken, steht er ganz daneben. Heute ist eine blaue Linie hinter den Balken, im Kalender ein blauer Kreis.
- **Dashboard:** Jedes Widget ist ein Abschnitt: Überschrift mit Linie, darunter die Ansicht. Keine Kachel, kein Rahmen.
- **Diagramm:** Balken stehen über ihrem Namen und haben deshalb eine ruhige graue Farbe; Farben je Wert wählt man unter
  „Chart options“. Kreis und Donut brauchen Farben zum Unterscheiden, dort sind sie abgeschwächt.
- **Karte und Formular:** Was keinen Ort hat, steht rechts hinter einer Linie; Fragen trennt eine Linie.
- **Kleine Knöpfe:** Die nicht gewählte Ansicht, „New“, „+2 more“ und die Zähler stehen in `muted`, nur das Gewählte in `ink`.
- **Telefon:** Ansicht und Werkzeuge stehen in einer Zeile; die Pille zeigt nur den Namen und kürzt ihn.

**9 · Liste und Vorschau.** Auswahl links öffnet rechts die Vorschau hinter einer Linie, ohne eigene Fläche. Unter 38rem
ersetzt sie die Liste.

**10 · Telefon.** Dieselbe Kopfzeile; passen die Aktionen nicht neben den Titel, brechen sie darunter um.

**11 · Seite: Auswahl und Menüs (Elija, 22. 12. 2026: „wie wir es hatten … glassy … ganz umrandet“).** Ein ausgewählter
Block liegt ganz in einem Kasten mit runden Ecken (`radius-sm`, 7 % `ink`), nie nur eine Linie links. Menüs am Desktop
sind auf Apple-Systemen Glas: `glass-fill` deckt 60 %, dahinter Unschärfe; die Seite scheint durch. Mehrere
ausgewählte Blöcke hintereinander bilden einen Kasten. Tests: `e2e/marquee.spec.ts`, `e2e/page-work.spec.ts`.
Ein Rechtsklick-Menü zeigt alle Befehle auf einmal und scrollt erst am Fensterrand (`tall`); Auswahllisten scrollen früher.

**12 · Eine beschriftete Leiste mit festen Plätzen.** Links steht eine einzige Leiste (`sidebar`, der einzige getönte
Streifen) mit sieben Bereichen in Worten: Home, Inbox, Tasks, Calendar, Mail, Agents, Library (Elija, 24. 12. 2026:
„schauen, ob man welche zusammenlegen kann“). Was zu einem Bereich gehört, steht als Zeile in dessen Spalte daneben
(`AreaFamily`, Liste `AREA_FAMILY` in `shell/sidebarNav.ts`): Projects bei Tasks, Chat bei Agents, Meetings bei
Calendar, People, Drive und Graph bei Library, „Today“ neben der eigenen Seite bei Home; die Leiste markiert dabei den
Bereich. In der Spalte ist immer nur eine Zeile gefüllt: Ist unter People oder Drive ein Ort gewählt, bleibt deren Zeile
nur fett. „More“ gibt es nur noch, wo die Spalte fehlt (Fenster unter 70rem, eingeklappte Leiste) oder der Bereich
ausgeblendet ist. Selbst Angeheftetes bleibt möglich. Fehlt die Spalte, stehen die Orte des Bereichs als Reiter über dem Inhalt
(Agents: `.area-strip` mit `BasedTabs`). Neben Leiste und Spalte bleiben dem Inhalt bei 1280 px rund 816 px: Agents zeigt
dort zwei Spalten, die Vorschau erst ab 60rem Inhalt. Darunter Favorites und Recent, ganz unten Stand des Syncs,
Papierkorb, Einstellungen. Eingeklappt (⌘\) bleibt eine schmale Spalte nur mit Symbolen.
Seit 24. 12. 2026 (Elija: „dass ich immer aufs Gleiche hinklicken kann und … das Richtige immer zur gleichen Position
erwische, außer ich klappe etwas aus“) gilt: **Kein Eintrag der Leiste verschiebt sich von selbst.** Die Leiste sieht in
jedem Bereich gleich aus. Was ein Bereich selbst braucht (Unterseiten, Postfächer, Ordner, Kalender), steht in seiner
eigenen Spalte rechts neben der Leiste (`AreaColumn`), nicht in ihr. Ein Bereich aus „More“ steht, solange er offen ist,
auf dem Platz von „More“ (das daneben als Symbol bleibt) und bekommt keine zusätzliche Zeile. „Recent“ ordnet sich
nicht um: Was dort steht, behält seinen Platz, Neues nimmt den frei gewordenen. Zähler, Ladezustände und die gewählte
Zeile ändern keine Höhe und keine Einrückung. „Private“ und Teamspaces stehen nur mit der Einstellung „Show all pages
in the sidebar“ in der Leiste (Elija: „warum es Private überhaupt geben soll, wenn es eh eine Library gibt“); alle
Seiten stehen in der Library, die deshalb immer bei den Bereichen steht. Test: `apps/web/e2e/sidebar-steady.spec.ts`.
Seit 25. 12. 2026 (Elijá: „wenn ich auf Chat drücke, wechselt die komplette Ansicht“) gilt das auch in der Spalte: Die
Orte von Agents und Tasks stehen bei Chat, einem Lauf und Projects an derselben Stelle weiter (`shell/areaPlaces.tsx`,
die Leiste zeichnet sie, nicht der Screen). Eigene Listen (Chats, Projekte als Filter) kommen darunter dazu.

Seit 01. 01. 2027 (Elijá: „bitte auch die Seitenleiste fixen“) hat die Leiste genau **zwei Kanten**: Jedes Zeichen steht
mittig in einer Spalte von `space-5`, jeder Name beginnt `space-2` dahinter. Das gilt für Workspace, Create, Bereiche,
Seiten und die Knöpfe am Fuß. „Create“ ist eine Zeile, nur ihr Plus ist eine Fläche. Eine Überschrift steht dicht über
ihren Zeilen und mit Abstand unter dem Abschnitt davor. Gefüllt ist immer nur eine Seite: Steht die offene auch unter
Favorites, ist sie dort nur fett. **Überfahren ist nur ein Hauch** (45 % von `selected`), gewählt ist die volle Fläche
`selected`, und zwei Flächen berühren sich nie (2 px Luft, die Klickfläche bleibt lückenlos); das gilt auch in der Spalte
daneben. Aktionen einer Zeile erscheinen beim Überfahren oder mit dem Fokus. Zeilen bleiben
auch im niedrigen Fenster `control-md` hoch. Tests: `apps/web/e2e/sidebar-look.spec.ts`, `Sidebar.test.tsx`.

**Zurück und Vor gehen immer genau eine Ansicht.** Jeder Klick auf einen Bereich, einen Reiter, ein Postfach, eine
Liste oder einen Chat ist ein Schritt und steht in der Adresse (`#tasks~requests`, `#mail~sent`; `useAreaView`). Nur
„Back“ und Escape einer Ansicht führen auf ihre Liste, ohne einen neuen Schritt anzulegen (`navigate(r, { up: true })`).
Aus einer Seite nach Home ist ebenfalls eine Rückkehr: Zurück öffnet die Seite nicht wieder (Elijá, 22. 12. 2026).
Die Einstellungen bleiben zusammen ein Halt. Die Knöpfe dafür stehen in jedem Kopf, auch im Chat. Test:
`apps/web/e2e/back-and-sidebar.spec.ts`.

**Zurück am Telefon** (Browser, seit 27. 12. 2026, `phone/phoneBack.ts`): erst Menü, dann Blatt, dann Ebene, dann die Seite,
wie in der Android-App. Was offen ist, schließt wie mit Escape, Ungesichertes behält also seine Rückfrage oder seinen Entwurf. Auf der
ersten Ansicht verlässt Zurück Based erst, wenn nichts mehr offen ist. Neue Blätter und Menüs aus `@based/ui/astryx` brauchen
dafür nichts. Am Rechner und in den Apps bleibt es, wie es ist. Test: `apps/web/e2e/phone-back.spec.ts`.

**13 · Ecken und Tiefe.** `radius-md` 9 für Zeilen und Knöpfe, `radius-lg` 12 für Menüs und Karten, `radius-xl` 14 für das,
was schwebt. Schatten nur für das, was wirklich darüber liegt; Flächen haben keinen.

**14 · Schrift.** Titel fett (700) und groß, Überschriften 650, Bedienung 500. Hierarchie entsteht durch Größe und Gewicht,
nicht durch Farbe oder Versalien. Lose Sätze ohne Aufgabe („1 agent is working …“) entfallen.

**15 · Ruhe (1. 1. 2027).** Elijá: „komplett voller unnötigen beschreibungen und nicht mit usable element“. Vorbild sind Linear, Things,
Superhuman, Raycast, Attio, ChatGPT, Claude und Apples HIG; übernommen sind Muster, kein Code und keine Gestaltung. Für jeden Screen gilt:
1. **Kein Satz, der erklärt, was man sieht.** Kein Einleitungssatz unter dem Titel, keiner über einer Liste, sobald etwas darin steht.
2. **Normales schweigt.** „Connected“, „On this device“, „Off“, „No limit“, „0 items“ und leere Felder stehen nicht da. Ein Zustand
   erscheint nur, wenn er vom Üblichen abweicht oder jemand handeln muss, und dann an der Sache selbst, mit dem Knopf, der ihn behebt.
3. **Zeile:** ein Titel und höchstens ein Zusatz. Eine zweite Zeile nur, wenn man ohne sie nicht wählen kann. Selten gebrauchte Knöpfe
   einer Zeile erscheinen mit Zeiger, Fokus oder Auswahl (am Telefon im Menü) und verschieben dabei nichts. Der eine Knopf, für den
   die Zeile da ist („Connect“, „Allow“), bleibt sichtbar.
4. **Einstellung:** Name und Regler. Ein Hilfssatz nur, wenn der Name nicht sagt, was sich ändert, oder wenn Geld, Datenverlust, Rechte
   oder Daten an Dritte dranhängen; ein Satz, was bei „an“ passiert. Anderes steht im Tooltip oder hinter „Advanced“.
5. **Leer:** Überschrift (bis sechs Wörter), höchstens ein kurzer Satz, ein Knopf. Auf einem Screen mit mehreren leeren Teilen: nur Text.
6. **Zahlen** heißen „wartet auf dich“, nie „so viele gibt es“. Dieselbe Zahl steht einmal.
7. **Jede Sache einmal** je Screen: Name, Zustand, Aktion. Was die Spalte sagt, wiederholt der Inhalt nicht.
8. **Nie still wegfallen dürfen:** Fehler und ihr Ausweg, Folgen vor dem Löschen, Senden, Teilen und Bezahlen, was ein Agent darf,
   wohin Daten gehen, Namen für Vorlesehilfen. Wer einen Satz streicht, prüft das zuerst.

**16 · Von rechts nach links (26. 12. 2026).** Beginnt eine Zeile im Editor mit einem arabischen oder hebräischen
Buchstaben, trägt sie `dir="rtl"` (`packages/editor/src/blocks/direction.ts`): Text, Punkt, Nummer, Haken, Pfeil und
Zitatstrich stehen rechts, Eingerücktes rückt von rechts ein. Griff und Plus bleiben links. Titel und Tabellenzellen
nehmen `dir="auto"`. Neue Zeilen-Teile deshalb mit `inline-start`/`inline-end` bauen, nicht mit links und rechts. Test:
`e2e/text-direction.spec.ts`.

**17 · Einstieg.** Beim ersten Start und in der Tour steht der Titel auf einem farbigen Tisch mit einer Figur der Website
(`Desk`, Tokens `desk-*`). Vorlagen sind kleine Tische (`.welcome-template`), die Wege davor Zeilen mit Pfeil
(`.welcome-choice`). Schritte zum Einrichten nehmen `SetupFrame` und `SetupRow` (`screens/setup/SetupFrame.tsx`): Zeichen,
Name, ein Satz, rechts eine Bedienung oder „✓ Connected“; Anmeldung, Schlüssel und Befehl klappen in der Zeile auf. Ihre
Knöpfe bleiben beim Rollen unten stehen, Pfeiltasten blättern nur von dort. So groß nur dort; klein auch in leeren Bereichen. Regeln in `README.md`, „Einstieg“ und „Figuren in
leeren Bereichen“.

### Fenster nur im Notfall (seit 22. 12. 2026)

Elija: „allgemein popups reduzieren“, „eher so einzelne Felder“. Bevor ein `BasedDialog` entsteht, gilt diese Reihenfolge:

1. **Ein Wert** wird dort geändert, wo er steht: `BasedInlineName` in der Zeile oder im Titel, `BasedPicker` für eine Wahl.
2. **Mehrere Angaben** stehen als `BasedInlineForm` auf der Seite: Anlegen und Bearbeiten anstelle der Liste, Einzelnes zu
   einem Objekt unter dessen Kopf, Termine in der Spalte neben dem Kalender. Dahinter Liegendes bleibt eingehängt (`.form-behind`).
   Ab 34 rem Breite steht der Name links neben dem Feld. Hat eine Zeile mehrere Felder (Datum und Uhrzeit), bekommt das
   Formular `form-stacked`: dort steht jeder Name in jeder Breite über seinem Feld. Zeilen mit eigenem Namen und eigener
   Bedienung (`Row`) stehen in `.form-wide` und nehmen die ganze Breite.
   Kommentare zu einer Seite stehen in einer Spalte neben dem Text (`.page-talk`, 21 rem), unter 52 rem Breite als Streifen
   darüber. Der Text bleibt dabei beschreibbar. Personen, Firmen, Pipelines und Meilensteine folgen derselben Regel (25. 12. 2026).
3. **Einstellungen einer Ansicht** stehen in der Ansicht oder in Settings, nie an beiden Orten.
4. **Ein `BasedDialog`** bleibt für: Freigaben nach außen, Anmeldung und Codes, Wechsel des Servers und die Suche nach einem
   Ziel (Verschieben). Löschen und anderes Unumkehrbares fragt `BasedConfirm`.

**Kein Fenster steht mehr in der Mitte, nichts wird abgedunkelt** (Elijá 26. 12. 2026: „die ui mit den popups im fenster mag ich
echt nicht“, danach „Ja, überall so“). Ab 640 px Breite, außer am Telefon:

- `BasedDialog`, `BasedSheet`, Import, Export und der Versionsverlauf sind eine Fläche am rechten Rand: volle Höhe, Fläche `bg`,
  links eine Haarlinie, `shadow-panel`. Sie kommt von rechts. Escape und (ohne Eingabe) ein Klick daneben schließen.
- `BasedConfirm` steht 20 rem breit direkt unter oder über dem Knopf, der fragt, bei einem Menü an der Stelle des Klicks. Ist
  beides unbekannt, steht sie in der Mitte. Der Fokus liegt wie bisher auf „Cancel“.
- „New idea“ schreibt auf Home und im Eingang direkt auf der Seite. Von woanders (⌘K, „Create“) ist es die Fläche am Rand.
- Suche (⌘K) und „Create“ bleiben oben in der Mitte, ohne Abdunkeln.
- Am Telefon und unter 640 px bleiben es Blätter von unten.

### Projekte und Monat auf einen Blick (seit 25. 12. 2026)

- **Projekte-Liste:** je Zeile Name mit Fortschrittskreis und Ziel, der nächste Schritt (Entscheidung oder laufende Arbeit,
  sonst die nächste fällige Aufgabe) mit Fälligkeit und nächstem Meilenstein, die Zuständigen, die Zahl der erledigten
  Aufgaben. Budget nur, wenn eines gesetzt oder etwas ausgegeben ist. „Ready“ steht nirgends, weil es nichts sagt.
- **Monat:** eine Woche ist so hoch wie ihr vollster Tag, zwischen drei und sieben Zeilen, auf großen Bildschirmen mehr. Termine und
  Aufgaben teilen sich den Platz (`calendar/monthRoom.ts`). Was fehlt, steht als eine Zahl neben dem Datum;
  ein Klick klappt den Tag an seinem Platz auf (26. 12. 2026), Monat und Datum bleiben.
- **Meetings** ist ein Eintrag; „Calls“ gibt es als Namen nicht mehr. Voice notes stehen daneben. Calendar, Meetings und Voice notes stehen in der Spalte immer
  zuoberst in dieser Folge (`CalendarPlaces`); ohne Spalte sind es die drei Felder eines Umschalters im Kopf, der dort den Titel ersetzt.

### Ordnung der Knöpfe (seit 22. 12. 2026)

Elija: „das funktionen und buttons oft sehr random sind.“ Seitdem gilt auf jedem Screen dieselbe Ordnung. Ein Test in
`e2e/polish.spec.ts` („Ordnung der Knöpfe“) prüft sie für alle Bereiche.

1. **Kopfzeile rechts, immer in dieser Reihenfolge:** Anzahl · höchstens **ein** Textknopf · geteilte Ansicht · „More“ (⋯)
   ganz rechts. In einer Seite stehen vor der geteilten Ansicht Favorit, Teilen und Kommentare als Symbole.
2. **Der eine Textknopf** ist das, was man hier am häufigsten tut (`main` von `<AreaActions>`). Er trägt überall die Taste
   **N**, auch wenn er ein Menü öffnet (`BasedMenu keys`). Ein Plus hat er nur, wenn er etwas anlegt.
3. **Alles Seltene steht in „More“** (`more`), nur mit Namen. Eine Beschreibung steht dort
   bloß, wenn die Aktion eine Folge hat oder Daten hinausgehen. Kein zweiter Knopf im Kopf, auch nicht als Symbol.
4. **Orte sind keine Aktionen.** Wohin man wechseln kann, steht in der Spalte des Bereichs. Umschalter mit denselben Orten
   erscheinen nur, wenn die Spalte fehlt (Leiste eingeklappt oder Fenster schmaler als 1120 px, `useAreaSidebarShown`).
5. **Ein Name je Aktion:** „New …“ legt an, „Assign task“ gibt einem Agenten Arbeit, „New idea“ (Q) hält eine Idee fest.
   „Open …“, „Edit …“. Drei Punkte am Ende, wenn noch etwas auszufüllen ist, außer am Textknopf im Kopf. Menschen heißen
   „Person“, nie „Contact“ oder „Customer“; der Dialog heißt wie der Knopf, der ihn öffnet.
6. **Zeilen:** Klick öffnet, ⋯ am Zeilenende zeigt Weiteres. Aktionen einer Auswahl stehen rechts in der Leiste über der
   Liste, nie darunter. Gewählte Zeilen zeigen ein gefülltes Kästchen (16 px) und eine ruhige Fläche, keinen Rahmen
   je Zeile; steht die Liste neben einer Lesefläche, stehen die Aktionen dort (Mail, 24. 12. 2026).
7. **Datenbank:** links die Ansichten, rechts immer Anzahl · Filter · Sort · Group · Suche · Einstellungen · „New“. Filter,
   Sort und Group öffnen dieselbe Liste der Felder (`PropertyPicker`): ein Klick aufs Feld setzt die Regel. Der aktive
   Reiter, Rechtsklick auf einen Reiter und der Knopf „View settings“ öffnen dasselbe Blatt. Neue Listen, Boards und
   Galerien zeigen die ersten drei Felder (Status, Auswahl, Person, Datum). Karten weiß mit feiner Kante.
   Nach dem Anlegen einer Spalte bleibt das Popover offen und ihr Name steht markiert zum Tippen bereit (26. 12. 2026);
   Enter, Escape oder ein Klick daneben übernimmt ihn. Relation, Rollup und Formel zeigen darunter ihre Einstellungen.
8. **Leerzustand:** `BasedEmpty` mit derselben Aktion, demselben Namen und derselben Taste wie im Kopf. Solange er dasteht,
   fehlt der Knopf im Kopf; die Taste geht weiter.

### Einstellungen: Übersicht, drei Gruppen, keine Reiter (seit 25. 12. 2026)

Elijá, 25. 12.: „bitte die Einstellungen krass überarbeiten“. Vorher (22. bis 24. 12.) standen Seiten als Reiter über dem
Titel; das versteckte sie und ließ zwei Leisten gleichzeitig stehen. Jetzt:

1. **Übersicht zuerst.** ⌘, und „Settings“ öffnen `#prefs`, die Übersicht (`screens/settings/OverviewPage.tsx`): oben, was
   dich braucht (Sync gestört, kein Modell, Verbindung abgelaufen; sonst fehlt der Teil), dann die Dinge, die man wirklich
   umstellt (Theme, Chat model, What Based may do alone), dann der Stand mit einem Weg dorthin. Sie speichert nichts Eigenes.
2. **Leiste in drei Gruppen:** Workspace (General, Sync & server, Connections), AI (Models, Agents, Skills & memories,
   Based MCP), App (Appearance, Sidebar, Home & pages, Meeting notes, About). Der Name sagt, wonach man sucht. Keine Reiter.
3. **Eine Seite hat genau einen Ort** (`SETTINGS_PAGES` in `apps/web/src/shell/settings.ts`): in der Leiste; mit `under`
   eine Ebene tiefer, als Zeile am Ende der Seite darüber und mit einem Weg zurück (Activity log, This device, Advanced,
   Privacy, Diagnostics), für Seltenes; oder mit `into` als Abschnitt auf einer anderen Seite (Import, Language, Updates,
   Billing, Memories, Inbox captures), für Kleines. Nie zwei Ebenen tief. Kennungen, Adressen (`#prefs-<id>`) und Suche
   bleiben; eine alte Adresse öffnet die Seite und rollt zum Abschnitt.
4. **Keine Kästen.** `Group` ist eine Liste: über jeder Zeile eine Haarlinie, alle gleich lang und bündig mit dem Titel. Name
   (650) und Satz links, eine Bedienung rechts, die sofort wirkt. „Save“ nur bei Textfeldern, ohne Linie darüber.
5. **Kurz.** Höchstens etwa zwei Fensterhöhen. Eine Einstellung steht einmal; was in einem Bereich selbst geht (Projekte),
   steht nicht noch einmal hier. Auf einer Seite heißt nur eine Zeile „Status“.
6. **Auswahl:** zwei bis vier kurze Wörter als Umschalter, längere mit Erklärung als `BasedPicker` (Freigaben).

| Baustein | Quelle | Regel |
|---|---|---|
| Wegzeile | `LinkRows` (`screens/settings/parts.tsx`) | Zeichen, Name, Stand oder Satz, Pfeil. Ganze Zeile klickbar. Nur für Wege, nie für Schalter. |
| Wahl mit Vorschau | `ThemeChoice` (`screens/settings/ThemeChoice.tsx`) | Umschalter mit kleinen Fenstern statt Wörtern; Farben über `data-theme` aus den Tokens. Nur wo das Aussehen gewählt wird. |

Tests: `e2e/settings.spec.ts` („Aufbau: …“, „Übersicht: …“, „Alte Adressen …“).

### Karten für Angebote und Felder auf der Seite (seit 22. 12. 2026)

Elija, 22. 12.: „bitte allgemein popups reduzieren“, „eher so einzelne Felder“. Angebote, die man verbindet
(Connections), sind Karten in einem Raster (`.conn-cards`, `.conn-card`): Haarlinie, `radius-lg`, Zeichen in
`icon-lg`, Name, ein Satz, darunter eine Zeile `meta` mit den Angaben; rechts im Kopf genau ein Knopf („Connect“).
Nichts wird gekürzt, Text bricht um, die Angaben nur zwischen zwei Angaben. Der Knopf öffnet die Felder **in der
Karte**, die dann die ganze Breite nimmt (`data-open`); Esc und „Back“ schließen sie. Bearbeiten öffnet die Felder
in der Zeile. Ein Fenster gibt es nur für die Rückfrage vor dem Entfernen. Zeichen der Anbieter: Regel in
`docs/connections.md`, Abschnitt „Logos“ (Original nur, wo der Anbieter es erlaubt, sonst neutrales Zeichen oder
Buchstabe). Tests: `e2e/connections.spec.ts` („Karten: nichts läuft über den Rand …“), `e2e/settings.spec.ts`.


### Vorlagen (28.12.2026)

Elijá: „So ähnlich wie Notion Templates“. Library → Templates (`apps/web/src/templates/`), ein Ort für alles, womit man anfangen kann.

- **Karte mit Bild** (`BasedOfferCard` in `BasedOfferGrid`, `packages/ui/src/astryx/offer.tsx`): farbiger Tisch wie im Einstieg
  (`data-tone`, auch in Dunkel hell), darauf eine kleine Zeichnung der Ansicht (`BasedShapePicture`: Board, Tabelle, Liste,
  Kalender, Zeitachse, Galerie, Seite), darunter Name und ein Satz, nichts gekürzt. Keine Kante um die Karte. Gewählt trägt der
  Tisch einen Ring in Tinte. Der Ton sagt die Gruppe: Work `sky`, Personal `sun`, Knowledge `mint`, eigene `lilac`.
- Nur für Vorlagen. Arbeit, Listen und Objekte stehen weiter auf Weiß.
- **Reihenfolge:** „Your templates“ zuerst, dann die Gruppen. Oben Chips für die Gruppe und die Suche.
- **Vorschau** wie im Eingang rechts hinter einer Linie: was man bekommt, mit Spalten und ersten Einträgen. „Use template“ ist der eine
  gefüllte Knopf; er legt die Seite oben unter Private an und öffnet sie. Unter 44 rem ersetzt die Vorschau die Karten.
- **Eigene:** „Save as template…“ im Menü einer Seite (Kopf und Seitenleiste). Name, Satz und, wenn es Einträge gibt, ob sie
  mitkommen, stehen als Formular auf der Seite, kein Fenster. Umbenennen, „Save as file“ und Löschen (mit Undo) im Menü der Vorschau;
  „Add from file…“ unter „More“.
- Pfeiltasten gehen über das Raster, Enter öffnet, Escape schließt die Vorschau und gibt den Fokus an die Karte zurück.

### Einrichtung beim Anbieter: „Copy setup prompt“ (seit 22. 12. 2026)

Verlangt ein Formular vorher Schritte beim Anbieter (OAuth-Client, App-Passwort, Zugriffstoken), steht direkt über den
Feldern ein Knopf `secondary` „Copy setup prompt“ mit einem Satz in `description` daneben (`SetupPrompt` in
`apps/web/src/connections/SetupPromptButton.tsx`, `.conn-setup-prompt`). Nach dem Klick heißt er „Copied“. Kein Fenster,
keine Vorschau. Inhalt und Regeln des Prompts: `docs/connections.md`, „Setup prompt“.

### Arbeitsfläche in Spalten

`BasedChoiceRow` (wessen Arbeit sieht man) · `BasedGroupHead` (zuklappbare Gruppe mit Anzahl) · Vorschau. Gebaut in
Agents (`packages/ui/src/astryx/workspace.tsx`). Aufgaben und Agenten stehen nie gemischt in einer Liste.

### Platz, Zähler und Teiler (25. 12. 2026)

Aus einem Durchgang über alle Bereiche in 900 × 600, 1280 × 820 und 1728 × 1000:

- **„Needs you“ zählt überall gleich:** nur Freigaben und Fragen, auf Home wie im Eingang. Mail-Antworten und Ideen zum
  Durchsehen stehen in der Gruppe „To review“ darunter.
- **Eine Freigabe nennt ihre Seite:** in den Einzelheiten (`ApprovalDetails`) Titel als Link, Ort („In Haus / Garten“,
  „Top level“), Zahl der Unterseiten und der Anfang des Textes, bevor „Allow“ kommt. Die Vorschau daneben ist mindestens 22.5rem breit.
- **Knöpfe bleiben bei ihrer Bitte:** Text und Knöpfe einer Bitte unter „Needs you“ sind zusammen höchstens 46rem breit; Zeile und Trennlinie reichen bis zur Kante von „Projects“.
- **Eingabefeld auf Home:** in niedrigen Fenstern (≤ 43rem) in Ruhe eine Zeile, mit Fokus oder Text wieder ganz.
- **Reiter einer Datenbank:** passt nicht jede Ansicht, steht der Rest mit Namen im Menü „More views“; die gezeigte bleibt stehen.
- **Runs im schmalen Fenster:** unter 720 px Liste mit denselben Gruppen statt Board (`narrowList`). Es rollt nur die Liste.
- **Agents:** wer arbeitet, ist am Schreibtisch immer eine senkrechte Liste (Elijá, 26. 12. 2026). Reicht es nicht für drei Spalten, liegt die Vorschau unter den Aufgaben; nur am Telefon ist die Auswahl eine Zeile zum Schieben.
- **Liste und Vorschau:** ohne Auswahl gehört die Fläche der Liste (höchstens 64rem). Mit Auswahl trennt `PaneDivider` beide
  (ziehen, Pfeiltasten, Doppelklick setzt zurück); die Teilung merkt sich das Gerät.
- **Leere Suche:** Satz mit dem Suchtext und „Clear search“ (`ghost`); der Fokus geht zurück ins Feld.
- **Prozent nur mit Nenner:** „4 of 11“, die Prozentzahl daneben in `meta`.

### Mac und iPhone aus einem Guss (seit 25. 12. 2026)

Elija, 25. 12. 2026: „Es soll halt stimmig sein und beides für die usage optimiert“. Gemeinsam sind Zeichen, Farben, Figuren,
Wörter und Reihenfolge; die Anordnung gehört dem Gerät. Am Rechner keine weißen Karten auf Grau und keine Einfassung ganzer Flächen.

- **Bereichsname** im Kopf (`AreaTopbar`, `.chat-title`) in Überschriftgröße, der Pfad davor bleibt `label`.
- **„Jump back in“** auf Home (`BasedJumpCard` mit `tone`): zuletzt Geöffnetes als fünf, vier oder drei Karten je nach Breite, nie
  zum Schieben. Der Name hat zwei Zeilen, die Zeit steht in allen Karten auf derselben Höhe. Farbe je Seite aus ihrer Kennung (`home/pageTone.ts`), oben die Farbfläche, das Zeichen halb darauf, Name, Zeit.
  Kein Rand, weicher Schatten (`shadow-soft`). Dieselbe Farbe trägt die Seite selbst über dem Titel, solange sie kein eigenes Icon hat (`.page-sign`, Klick: Icon wählen). In Zeilen (Seitenspalte, Library) bleibt das Zeichen grau: „viel zu bunt“ (22. 12. 2026).
  Abschaltbar („Recent pages“). Im leeren Workspace heißt der Abschnitt „Start here“ und trägt den Schnellstart.
- **Gesichter der Agenten** (`BasedFaces`): Anfangsbuchstabe auf einem der fünf Tische, derselbe Agent überall in derselben Farbe
  (`faceTone`, auch am iPhone).
- **Wer eine Seite offen hat** (`BasedPresence`, seit 26. 12. 2026): links von „Share“ je Gerät ein Kreis (24 px in 32 px Klickfläche)
  mit Anfangsbuchstabe auf einer Tischfarbe (`desk-*`, Schrift immer in heller Tinte), dieselbe wie an der Schreibmarke im Text; höchstens vier, dann „+N“. Der Name steht im Tooltip,
  ein Klick rollt zur Schreibmarke. Andere heißen wie die Person, die eigenen Geräte wie das Gerät („iPhone“). An der
  Schreibmarke steht der Name 3 s nach jeder Bewegung, danach nur der Strich in `ink` mit einem Punkt in der Farbe; die Auswahl liegt wie ein Textmarker unter der Schrift. Niemand da: nichts zu sehen. Am Telefon nur die Schreibmarken.
- **Leere Bereiche** zeigen `EmptyDesk` (siehe **Leerzustand**), überall in derselben Höhe unter dem Kopf.
- **Inbox** trägt überall die Ablage (`inbox`). Die Glocke gehört Benachrichtigungen des Systems (Einstellung, Stummschalten).
- **Freigabe mit Einzelheiten** (`ApprovalRequest`, `details` an `BasedApproval`): wer möchte was (fett), dann die Angaben, dann
  Deny und Allow. Dieselbe Reihenfolge wie die Freigabe am iPhone.
- **Formulare** (`BasedInlineForm`): Titel in Überschriftgröße, wie die Blätter am iPhone.

### Arbeit im Überblick (Home)

**Stand 1. 1. 2027:** Am Rechner ist Daily Home der Ausgangspunkt (`home/dailyHome.ts`); wer die klassische Ansicht gewählt oder
eingerichtet hat, behält sie. Links stehen Needs you und darunter das Fertige des letzten Tages als eine Zeile („4 finished“), rechts der Tag.
- **Needs you** zeigt nach den Entscheidungen auch Mailentwürfe zur Durchsicht und gescheiterte Läufe, je mit ihrem Knopf
  („Review“, „Retry“, „Open“). Bliebe nur eine Zeile verborgen, steht sie gleich da statt „1 more“.
- **Der Tag** hat je Zeile eine Zeile, auch an einem gewählten Tag. Überfälliges klappt nach fünf Zeilen zu. Die Quelle steht nur
  dabei, wenn zwei Aufgaben gleich heißen oder sie gestört ist.
- **Datum** überall in US-Schreibweise („Dec 26, 2026“); nahe Fälligkeiten lassen das Jahr weg.

Darunter die Regeln der klassischen Ansicht, die für gemeinsame Teile weiter gelten.

Entwurf vom 22. 12. 2026 nach Vorbildern, die Elija ausgewählt hat (Linear, Notion, Amie). Der Überblick mit dem Main
Agent ist das Wichtigste: in den meisten Fällen verlässt man ihn nicht. Es gibt einen Agenten, nicht viele Chats, und
nichts läuft in einem Chat zum Scrollen auf.

- **Needs you** (`home/NeedsYou.tsx`, am Rechner, seit v13): das Erste auf der Fläche. Je Zeile `BasedApproval` mit
  `BasedApprovalText` (Titel, darunter „Writer wants to create page“). Eine Freigabe wird in der Zeile beantwortet
  (Deny D, Allow A), alles andere trägt einen Knopf dorthin („Answer“, „Review“, „Review in Inbox“). Klick auf die Zeile
  öffnet die Einzelheiten. Drei stehen gleich da, der Rest hinter „N more“. Wartet nichts, fehlt der Abschnitt.
  Die erste Freigabe zeigt ihre Angaben gleich mit: dieselbe Zeile, klein darunter Felder und zwei Zeilen Text, Deny und Allow am Zeilenende (`PhoneRequest desk`);
  „Review“ holt eine andere an ihre Stelle. Keine Karte und keine breiten Knöpfe wie am iPhone (Elijá, 28. 12. 2026).
  Ist die Mitte schmal (≤ 26rem), stehen Titel und Wunsch ungekürzt da und die Knöpfe darunter.
- **Projects** (`home/WorkStage.tsx`): Überschrift, rechts `BasedSwitcher` „Overview“ und „Timeline“ und, solange eine
  Anfrage offen ist, ihr Text. Der Satz zum Stand steht am Rechner nur noch für Vorleser da.
- **Agenda** rechts: heute ist ein voller blauer Kreis, Überfälliges trägt sein Datum in `ink` und kräftig statt rot,
  Aufgaben haben den offenen Kreis. Was links steht (Needs you, laufende Schritte), steht hier nicht ein zweites Mal. In der schmalen
  Spalte gehört die Zeile bei Aufgaben dem Titel, die Quelle („Content plan“) steht erst in der Vorschau, außer zwei Datenbanken haben eine Aufgabe gleichen Namens.
  Ein Termin bietet „Open event“, „Meeting notes“ und „Hide“ (nur aus dieser Liste). Was
  die Liste zeigt (All, Agents, Tasks), wählt man in „Customize this page“.
- **Eingabe** am Fuß: eine runde Zeile so breit wie der Inhalt darüber: Text, @, „No project“, Modell, Diktat, runder
  Sendeknopf. Das Modell steht mit seinem kurzen Namen da („Auto“, „ChatGPT“, beim Namen gewählt „GPT A“; mit
  „Show agent details“ auch die Denkstufe oder ihre Pille), alles Weitere im Menü. Keine Technik-Zeile daneben. Ein
  Hinweis zum Modell steht im Feld darüber (`notice`). In schmalen Fenstern rücken die Knöpfe in eine zweite Zeile. Die Spalte
  darüber rollt als Ganzes unter dem Feld durch, ihre Laufleiste liegt im Seitenrand und verschiebt den Inhalt nicht.
- **Projektbaum** `BasedWorkRow`: Projekt, darunter eingerückt höchstens vier Schritte. Spalten Status, Progress, Agents,
  Activity. Offen steht, wo etwas passiert. Klick auf ein Projekt wählt es für das Eingabefeld, der Pfeil am Zeilenende
  öffnet seine Seite, Klick auf einen Schritt öffnet ihn auf der Bühne. Der Pfeil steht beim Darüberfahren an der Stelle der Zeit.
- **Needs you** klappt in der eigenen Zeile auf (`HomePreview inline`, Elijá, 26. 12. 2026): Überschrift, wer fragt, die Frage
  einmal, darunter die Antworten. Die erste Antwort ist der eine kräftige Knopf. Projekte bleiben darunter stehen, rechts steht
  der Eintrag nicht noch einmal. Alles andere (Aufgabe, Termin, Fertiges) öffnet weiter die Vorschau auf der Fläche.
- **Rollbalken** der beiden Spalten erscheinen nur, solange gerollt wird; oben läuft der Inhalt weich aus.
- **Zeitachse** `BasedWorkBar`: Tage als Spalten, heute mit Linie. Geplantes ist gestrichelt und steht unter und hinter dem,
  worauf es wartet; die Verbindung zeichnet eine Linie.
- **Geöffnetes** (`home/RequestView.tsx`): großer Titel, Verlauf aus `BasedMoment` (Punkt, Satz, wer, Uhrzeit), darin die
  Karte `BasedEmbed` mit der Frage, der Freigabe oder dem Ergebnis samt Knöpfen. Hat ein Lauf eine Seite angelegt, steht
  sie selbst in dieser Karte, mit „Open“ im Kopf (`home/RunWritten.tsx`: Lauf-Seite, Home, Agents), nie nur der Satz darüber.
- **Zeichen** `BasedStepMark` (zeichnet `StatusCircle`, siehe Punkt 3 oben; Projekte `ProgressCircle`). Der Zustand steht immer auch als Wort. Wer arbeitet, zeigt `BasedFaces`.

### Telefon: Notion und Linear (seit 24. 12. 2026)

Elija, 24. 12. 2026, 16:16, an drei Richtungen aus der laufenden App: „eher in den richtung linear … aber halt sehr an das
angelehnt was die iphone app sein soll … also kurze anfragen, ideen geben, sachen approven, kurz was nachschauen“. 19:11
zur dunklen Konsole: „Noch nicht ganz, die Ui Elemente mehr wie Notion und linear“. Weiter gilt vom 22. 12.: nicht flach,
nicht eckig, nicht dünn, nativ. Gilt nur unter `[data-phone]`; der Desktop bleibt bei den Regeln oben. Die Farben
(`--phone-*`) stehen in `packages/design-tokens`, Grund und Flächen in `apps/web/src/phone/console.css`, Zeilen und Schrift
in `phone/skin.css`, Gesten in `phone/rows.css`, Tastatur in `phone/writing.css`.

1. **Vier Handgriffe zuerst.** Fragen, Idee festhalten, freigeben, nachschauen gehen vom ersten Schirm aus mit einem
   Tipp. Home hat diese Reihenfolge: Freigabe (`PhoneApprovals`), Jump back in, Answers, Running, Today, Places. Fehlt
   etwas, fehlt auch sein Abschnitt. Kein Gruß, kein Umschalter, keine Kennzahl.
2. **Drei Ebenen, nichts Schwarzes im Hellen.** Getönter Grund (`--phone-ground`), weiße Flächen mit feiner Kante und
   leichtem Schatten (`--phone-card`, `--phone-shadow`), darüber schwebt, womit man etwas tut (`--phone-panel`,
   `--phone-float`): Leiste, Feld, Freigabe, Menüs. Auf Home und in den Einstellungen stehen Zeilen in Gruppen wie bei
   Notion (`.phone-group`), getrennt durch eine Haarlinie, die erst am Text beginnt (`--phone-line`). Eingang, Tasks und
   Datenbanken stehen wie bei Linear ohne Kasten auf dem Grund. Textseiten sind Papier (`--phone-paper`).
3. **Leiste** (`phone/PhoneBar.tsx`, Vorbild Linear). Eine schwebende Kapsel nur mit Zeichen: Home, Inbox, Tasks, Search.
   Der gewählte Ort hat ein gefülltes Zeichen auf getönter Kapsel. Daneben als eigener runder Knopf das Mikrofon, es nimmt
   sofort auf. Namen liest der Screenreader und zeigt das Streichen über die Leiste. Auf Home schwebt darüber das Feld
   „Ask Based…“ (`BasedAskField`). Inhalt läuft unter einem Verlauf aus. Ziele mindestens 44 px.
4. **Freigabe** (`BasedReviewCard`). Eine helle Karte: wer, was in Klartext („wants to send a mail“, `approvalText`),
   Titel, Angaben wie die Eigenschaften einer Notion-Seite, der Anfang des Textes, „Show all“ für den Rest. Deny links
   getönt, Allow rechts in `--button`, beide mit 12-px-Ecken. Warten mehrere, stehen
   die übrigen als Zeilen darunter (höchstens drei, dann „n more in Inbox“); ein Tipp holt sie in die Karte.
   Dieselbe Karte steht im Eingang. Bei Mails kommen Konto und Empfänger aus `mailEnvelope`, nie aus den Angaben des Agenten.
   Solange der Umschlag fehlt, geht nur Deny (`checked={false}`); „Includes“ nennt die zitierte Mail, „New here“, wer
   sie zum ersten Mal liest, und „Show all“ zeigt den Text, wie er hinausgeht. Befehle und Pfade behalten ihre Zeilen.
5. **Fragen** (`phone/PhoneAsk.tsx`). Ein Blatt von unten über dem Schirm, auf dem man gerade ist; mit offener Tastatur
   sitzt es direkt darauf. Drei Vorschläge und das Feld. Danach ist die Frage der Titel des Blatts, darunter die Antwort,
   die Quellen als Zeilen zum Antippen (`answerSources`), „Save as page“ und „Open in Chat“. Fehlt ein Modell,
   sagt es schon das Feld auf Home („No model yet“). Auf einer Seite fragt das Blatt zu dieser Seite; das zeigt ein
   kleines „This page“, das man abwählen kann.
   Klappt jemand ein Falt-Telefon auf oder zu, bleibt alles Angefangene stehen: dieses Blatt (`PhoneAskSheet`), die Notiz und
   die laufende Aufnahme (`PhoneCaptureHost`; ohne Leiste steht die Aufnahme unten rechts, `.phone-capture-free`) und auf
   einer langen Seite die Zeile, in der man war (`keepPlace`). Neue Blätter hängen deshalb nie an der Leiste.
6. **Nachschauen.** „Jump back in“ zeigt zuletzt Geöffnetes als Karten zum Schieben (`BasedJumpCard`, Vorbild Notion, ohne leeres Titelbild).
   Search zeigt Recent, darunter alle Orte als Zeilen (`phone/places.ts`, `phone/navigation.ts`), Zeichen ohne Kachel. Es
   gibt kein „More“ in der Leiste.
7. **Kopf und Umschalter.** Home: Zeichen und Name des Workspace, darunter das Datum. Bereiche: Name links (21 px), rechts
   eine Kapsel mit Plus und „…“ oder dem einen Textknopf. Zurück ist ein runder Knopf links und fehlt auf Home, Inbox und
   Tasks. Eine Seite zeigt ihren Namen groß im Inhalt und nicht noch einmal im Kopf; ein Board hat keinen Titel im Inhalt,
   deshalb steht er dort im Kopf. „…“ auf Home: Agenda, Print briefing, Customize Home, Settings. Umschalter sind einzelne Kapseln ohne Kasten darum (Vorbild Linear): nur die gewählte hat eine Fläche. Sie sind
   34 px hoch gezeichnet und 44 px hoch zu treffen; Filter daneben ebenso. Was nicht passt, lässt sich schieben und läuft
   am Rand aus. Schrift: Zeilen 16 px in 500, Überschriften 13 px in 500 und Grau, 600 nur für Namen und Titel.
8. **Zeilen mit dem Finger** (Elija, 22. 12. 2026: „Wischen bei Aufgaben, Mails und Datenbankzeilen, langes Drücken,
   Sortieren mit dem Finger“). Ein Baustein für alle Listen: `useRowGestures` aus `packages/ui/src/native/rowGestures.ts`,
   Aussehen in `phone/rows.css`. Keine Liste baut eigene Gesten.
   - *Wischen:* nach links erledigt oder räumt weg, nach rechts die zweite Aktion. Hinter der Zeile steht in einer vollen
     Fläche, was geschieht: grau bis 96 px, danach grün (erledigt), rot (weg) oder dunkel (neutral), dazu ein Tick.
     Kürzer gezogen federt die Zeile zurück. Alles, was etwas wegnimmt, zeigt danach „Undo“.

     | Zeile | nach links | nach rechts |
     |---|---|---|
     | Aufgabe | Complete / Reopen | Due (Datum) |
     | Datenbankzeile ohne Status | Delete | Datum, falls es eines gibt |
     | Mail | Archive (im Archiv: Trash) | Read / Unread |
     | Eingang | Done | Open |
   - *Langes Drücken* (450 ms) öffnet dasselbe Menü wie der Rechtsklick. Ist die Zeile sortierbar, hebt es sie an:
     ziehen sortiert, loslassen ohne Bewegung öffnet das Menü. Die angehobene Zeile hängt als Karte am Finger, das Ziel
     ist eine kräftige Linie, am Rand rollt die Liste mit. In einer sortierten Ansicht bietet der Hinweis „Sort by hand“ an.
   - *Halten, ziehen, loslassen* (Elija, 24. 12. 2026: „bitte lange drücken mit so gesten“). Der Finger, der ein Menü
     durch Halten geöffnet hat, zieht ohne abzusetzen zum Eintrag und wählt ihn beim Loslassen; jeder Eintrag darunter
     tickt. Neben dem Menü losgelassen bleibt es offen. Das macht der Baustein für jedes Kontextmenü (`slideMenu`).
   - *Hinweis* (`GestureNote`): dunkle Kapsel über der Leiste mit genau einer Aktion, verschwindet nach 6 Sekunden.
   - „Gestures“ aus: keine Zeile wischt, langes Drücken bleibt. Der Rand (20 px) gehört Zurück und Vorwärts.
   - Jede Geste hat denselben Weg auch ohne Geste (Kästchen, Menü der Zeile).
   - *Ein Tipp genügt* (28. 12. 2026). iOS hält einen Tipp für ein Überfahren, wenn dabei etwas zum Drücken erscheint, und
     schluckt ihn. Was `:hover` zeigt, kommt darum erst nach dem Klick: Das richtet der Bau für jede Regel selbst ein
     (`apps/web/scripts/tap-first.ts`, `:root[data-finger]` aus `packages/ui/src/native/finger.ts`). Was Code beim Überfahren
     zeigt, lässt `pointerType === "touch"` aus. Eine Auswahl bekommt auf Touch nie von selbst den Fokus, sie klappte auf.
9. **Aufgaben wie bei Things** (Elija: „sehr geil“). Kästchen 26 px mit runden Ecken und 2-px-Strich, Fläche für den
   Daumen 44 px; Name 1rem kräftig, darunter klein das Übrige, rechts die Fälligkeit („Today“ und Vergangenes
   kräftig in `ink`, nie rot). In Seiten: To-dos in Daumenhöhe, eine Linie unter der Überschrift davor, neben dem Titel ein Ring mit
   dem Anteil der erledigten To-dos (`TodoRing`), ohne To-dos kein Ring. Das Kästchen gehalten und gezogen verschiebt
   den Block, nur gehalten öffnet das Blockmenü.
10. **„New“ ist ein kurzes Menü am Plus** (`phone/phoneNew.ts`, Elija zum alten Blatt: „mega unübersichtlich“). Höchstens
   fünf Zeilen mit je einer Aktion: New page, New task, New event, New project, Quick note. Kein Suchfeld, keine
   Kacheln, kein „All actions“; Selteneres steht in der Suche. Tippen öffnet, ein zweiter Tipp schließt, Halten (220 ms)
   öffnet unter dem Finger. Jedes Plus am Telefon öffnet dieses Menü über das Ereignis `based:phone-create`.

11. **Aufnahme läuft nebenher** (Elija, 24. 12. 2026 zum Dialog mit Zeit und „Stop“: „das recording blockt alles, das
   soll wenn als background activity sein die dann transkribiert und in die inbox kommt“). Eine Sprachnotiz öffnet
   keinen Dialog. Während sie läuft, steht in der Konsole an der Stelle des Felds eine Zeile (`BasedRecordingBar`): roter Punkt,
   „Recording“, die Zeit, rechts „Stop“ als rote runde Fläche. Sie ist eine eigene Zeile im Fluss der Leiste, verdeckt
   und sperrt nichts; jeder Ort, die Suche, das Schreiben einer Seite bleiben bedienbar, auch bei offener Tastatur.
   „Stop“ sichert von selbst in den Eingang (kurz „Saving voice note…“), dort wird transkribiert und abgelegt; danach
   der Hinweis „Voice note saved to Inbox“ mit „Open“ (`BasedToast`). Eine getippte Notiz endet genauso („Note saved to Inbox“). Kein Blatt mit „Done“. Nimmt das System das
   Mikrofon weg, steht „Paused“ mit grauem Punkt, und die Aufnahme geht weiter, sobald es zurück ist. Verstecken oder
   Sperren beendet sie nicht. Ein Dialog erscheint nur, wenn etwas nicht gesichert werden konnte („Retry“,
   „Download a copy“); war dabei ein anderes Blatt offen, wartet die Kapsel mit „Voice note not saved“ und „Review“.
   In der iPhone-App stehen dieselben drei Teile (Zustand, Zeit, „Stop“) als Live Activity am Sperrbildschirm und
   in der Dynamic Island, gezeichnet vom System (`apps/mobile/ios/Activity`); die Kapsel bleibt die Quelle.

Bausteine (Abschnitt 4, nur Telefon): `BasedPhoneRow` (zweizeilige Zeile mit Zeichen oder Kästchen, Angabe rechts),
`BasedAskField` (Feld über der Leiste, öffnet das Blatt), `BasedReviewCard` (Freigabe), `BasedJumpCard` (zuletzt Geöffnetes),
`BasedRing` (Fortschritt als Ring), `BasedRecordingBar` (laufende Aufnahme: Punkt, Wort, Zeit, eine Aktion), alle aus
`@based/ui/astryx` (`phone.tsx`).

#### In der iPhone-App: Elemente von iOS (seit 24. 12. 2026)

Elija, 24. 12. 2026, 21:26: „Kann man da nicht einfach die nativen Elemente nehmen?“ „Wie bei publit“. In der App (nicht im
Browser am Handy) zeichnet deshalb iOS alles, was um den Inhalt liegt. Seiten, Listen, Datenbanken und Karten bleiben aus
Based. Die Hülle ist `apps/mobile/ios/App/NativeBars.swift`, die Web-Seite davon `apps/web/src/mobile/nativeBars.ts`, der
Platz im Inhalt `apps/web/src/phone/native.css` (`html[data-native-bars]`).

| Was | In der App | Im Browser |
|---|---|---|
| Orte | Oben runde Kapseln (`CapsuleRow`, seit 25. 12. 2026): das Zeichen des Arbeitsbereichs mit dem Menü der übrigen Orte, dann Home, Inbox, Tasks, Chat. Nur der offene Ort nennt seinen Namen, wischen wechselt. Auf schmalen Geräten rücken die geschlossenen Zeichen zusammen, der Name bleibt ganz | Punkt 3 |
| Suche, „Ask Based…“ mit Mikrofon, New | Eine Reihe unten (`BottomRow`), auch die laufende Aufnahme steht dort. Eine offene Mail hat stattdessen nur ihre Antwortreihe: nie zwei Reihen übereinander. Im ersten Start und in der Tour fehlen beide Leisten | Feld auf Home, runder Knopf |
| Kopf | Auf den Orten die Kapseln, eine Ebene tiefer `UINavigationItem`: Zurück als Zeichen ohne Wort (gehalten: Home), Aktionen rechts. Was hinausrollt, verblasst hinter Uhr und Leiste in der Farbe des Schirms (`ScreenEdge`), nichts scheint durch | Punkt 7 |
| Titel | Auf den Orten keiner, die Kapsel nennt ihn; ohne Ansichten steht in der einen Zeile nur, wie viel da ist („12 chats“). Tiefer groß im Inhalt; rollt er unter den Kopf, steht der Name klein in der Mitte | 21 px im Kopf |
| Menüs, auch Filter und Ansichten | `UIMenu`, gewählt = Häkchen, Löschen rot | gezeichnetes Menü |
| Rückfrage | `UIAlertController`, löschen = rot | `BasedConfirm` |

- Bereiche bauen nichts Eigenes für die App: Sie zeichnen Kopf und Menü wie immer mit `BasedPageHeader`, `BasedMenu`,
  `BasedPicker`, `showMenu` und `BasedConfirm`; die Hülle liest das ab. Ein Menü, das mehr zeigt als eine Liste, gibt mit
  `SystemMenuSource` an, was iOS stattdessen zeigt.
- **Zeichen sind die von Based**, dieselben wie am Mac. Die Web-Seite nennt sie mit dem Namen des SF Symbols
  (`mobile/systemSymbols.ts`), `Sign.swift` zeichnet dafür die Linie aus `icons.tsx`. Nach einem neuen Zeichen dort:
  Partner eintragen und `node apps/mobile/ios/signs.mjs`. Was Based nicht gezeichnet hat, kommt von iOS.
  In Swift deshalb `SignView`, `Image(sign:)`, `Label(_:sign:)`, nie `systemName`.
- Farbe von Kapseln und Zeile ist Tinte; Blau bleibt für „wartet auf dich“ und die eine Entscheidung.
- Ein Blatt aus dem Web nimmt die Leisten weg (`data-bars-covered`), der Inhalt dahinter springt dabei nicht.
- Durch Halten geöffnete Menüs an Zeilen bleiben gezeichnet: nur so zieht der Finger ohne abzusetzen zum Eintrag (Punkt 8).
- In der Pille eines Pickers steht am Telefon nur der Wert (`brief`), der volle Name bleibt für VoiceOver.

#### Kapseln oben, eine Zeile unten (seit 25. 12. 2026)

Elijá, 25. 12. 2026, 17:55: „schau dir bitte von der neune moble app von notion was ab … schau auch wie du die restlichen
funktiionen gut einbauem kannst ohne überladen zuz sein … dass du das design trotz swift ui mit schöenn elementen doch
beibehältst.“ Quelle: `App/NativeRow.swift`, `App/NativeBars.swift`; was darin steht: `capsuleNavigation`
(`apps/web/src/phone/navigation.ts`).

- **Oben die Orte.** Links das Zeichen des Workspace (38 pt, Buchstabe auf `desk-sun`), daneben Home, Inbox, der gewählte
  dritte Ort und Chat als Kapseln (38 pt hoch, Tippfläche 44). Nur die offene zeigt ihren Namen; sie ist zugleich der Titel,
  ein großer entfällt. Neues ist ein blauer Punkt, keine Zahl. Wischen über die Kapseln oder quer über den Schirm: der Ort
  daneben (Elijá, 28. 12. 2026: „einfach quer am Bildschirm links, rechts swipen“). Beide Orte folgen dem Finger; ab gut
  einem Drittel oder mit Schwung wechselt er. Was selbst quer rollt (Tabelle, Bahnen, Kacheln) behält den Finger, außer er
  beginnt in den 24 pt am Rand.
- **Alles Übrige hinter dem Zeichen des Workspace** (Menü `places`), Settings und Trash zuletzt. Kein „More“, kein zweiter Weg.
- **Eine Ebene tiefer** steht an Stelle der Kapseln der Weg zurück; gehalten führt er nach Home.
- **Unten genau eine Zeile:** Suche, „Ask Based…“ mit Mikrofon, Neu (52 pt, Glas ab iOS 26, davor Material mit Schatten).
  Hinter der Zeile liegt nichts: keine Fläche, keine Linie, kein Verlauf. Nur die drei Knöpfe schweben über dem Inhalt (Elijá,
  27. 12. 2026: „Da ist dahinter noch ein Element unten …, das nicht sein muss.“); auch die Leiste oben zieht keine Linie.
  „Neu“ macht, was zum Schirm passt (der Knopf im Kopf, der etwas anlegt, `CREATES` in `nativeBars.ts`), sonst öffnet es das Menü. In einem Gespräch entfällt
  die Zeile: Es hat sein eigenes Feld.
- **Höchstens eine Zeile Bedienung je Schirm:** links die Ansicht als Kapsel (`ShowMenu`), rechts Suche und „View options“.
  Filter, Gruppen, seltene Aktionen stehen in deren Menü oder hinter Halten. Kommt etwas dazu, wandert es dorthin, nicht in
  eine zweite Zeile.
- **Im ersten Start und in der Tour** gibt es weder Kapseln noch Zeile (`plain`).
- **In den Bedienungshilfen-Größen der Schrift** (#681) sind die drei Knöpfe unten deckend statt Glas: große Buchstaben blieben sonst
  dahinter lesbar. Ein Name steht in `ScreenControls` auf einer eigenen Zeile über den Zeichen. Das Menü von „Neu“ fasst auf einem kleinen
  Telefon vier Einträge; „Quick note“ steht dort an zweiter Stelle, so ist der oberste Eintrag angeschnitten und zeigt, dass es
  weitergeht. Im ersten Start läuft der Text über den feststehenden Knöpfen weich aus. In normaler Größe kürzt der Kalender einen
  Monat, der nicht passt („Dec 2026“), statt ihn abzuschneiden.
- **Figuren** (`FigureDesk`) stehen auf einem Tisch in `desk-*`, wo noch nichts zu tun ist: beim Öffnen der App, im leeren
  Fragen-Blatt, in leeren Listen. Nie neben Arbeit, nie bei Suche ohne Treffer und nie bei einem Fehler (`README.md`, „Einstieg“).

#### Bereiche ohne eigenen Schirm und Dialoge: abgelesen

Agenten, Projekte, Verbindungen, Kontakte, Drive, Einstellungen, Papierkorb und jeder Dialog haben keinen eigenen Schirm in
Swift. `nativeMirror.ts` liest, was Based gezeichnet hat (Überschrift, Zeile, Feld, Schalter, Auswahl, Knopf), und
`PanelScreen.swift` und `FormSheet.swift` zeichnen es mit Elementen von iOS. Deshalb gilt für jeden Bereich:

- Mit Bausteinen aus `@based/ui/astryx` bauen, mit echten Rollen und Namen. Was so nicht zu lesen ist (Zeichenfläche, Graph,
  Tabelle), lässt den ganzen Bereich im Web.
- `data-native-first`: Was auf jemanden wartet, rückt am iPhone an den Anfang der Fläche („Needs you“ in Agents).
- `data-native-skip`: gehört nur ins Web (Wegzeile, Hinweis auf Tasten). `data-native-web`: Der Bereich bleibt im Web.
- Ein Dialog, der noch sucht oder lädt, ist schon das Blatt. Die Leisten dahinter dürfen beim Öffnen nicht zucken.
- Auch ein Formular, das im Web zwischen den Zeilen aufgeht, ist über einem Schirm von iOS ein Blatt. Sonst stünde es
  unsichtbar hinter der Liste (Astra, 26.12.2026, F011).
- Texte nennen am iPhone weder Browser noch Neuladen, und was es dort nicht gibt (Installieren, Server auf diesem Rechner),
  steht nicht in den Einstellungen.
- Tage nebeneinander: am iPhone höchstens fünf, sieben erst ab 700 px Breite.
- Ein Dialog des Webs darf in der App nie als Fenster erscheinen (Elijá, 26. 12. 2026: „passt das absolut nicht zum Design“).
  Auch Filter, Sort, Group und „View settings“ einer Datenbank (`.dbui-popover`), Kommentare, „Assign to agent“ und was in
  `data-native-dialog` liegt, sind Blätter; der Schirm darunter bleibt stehen, die Leisten auch.
- Eine Seite tiefer im selben Blatt (`back` im Formular): Der Pfeil steht links oben und führt eine Seite zurück. Hat das Blatt gerade ein Sichern, schließt man es erst wieder auf der ersten Seite.
- Zeile mit Schalter und Menü (Eigenschaft einer Ansicht): Schalter rechts, Umsortieren beim Gedrückthalten. Uhrzeit: Art `time`, das Rad von iOS.
- Einstellungen, die aus einem anderen Schirm geöffnet werden (Chat, Modellwahl), führen mit Zurück genau dorthin. **AI models:** oben, womit
  der Chat antwortet, darunter „Accounts“ mit den verbundenen und „Add an account“ mit den übrigen Anbietern, je eine Zeile mit Logo; alles
  Weitere steht im Blatt der Zeile.
- **Versionsverlauf** (`NativeHistory`): Versionen als Liste je Tag, dann was dastand, dann „Restore“ mit der Rückfrage von iOS.
- Ein Pflichttag ohne Wert sagt „Choose a day“, eine leere Uhrzeit „Choose a time“; nie steht dort heute, als wäre es gewählt. Passt der Name nicht neben Tag und Uhrzeit, steht er darüber.
- Unter mehreren Zeilen trägt die gewählte (`aria-checked`) ein Häkchen am Ende. Was gesperrt ist, steht in keiner Auswahl.
- Geprüft: `e2e/phone-panel.spec.ts`, `e2e/phone-sheets.spec.ts`, `e2e/phone-row.spec.ts`.
- **Projects:** je Projekt eine eigene Karte. Oben Ring (`PartRing`, wie `ProgressCircle`), Name fett, Ziel, rechts „3 of 7 done“ oder blau „Needs you“; darunter der nächste Schritt. Der Stand steht nur einmal auf der Karte. Der Filter liegt im Menü neben dem Titel, Chat und Ändern beim Gedrückthalten.
- **Eigenschaften** (`BasedPropertyRow`): Name links, Wert rechts, in einer Zeile. Menüs öffnen ihr Menü, ein Text wird an seiner Stelle zum Feld, und die Tastatur ist gleich da.
- **Eingabefeld eines Bereichs** (`Composer`): nur Feld und Senden. Diktieren kann die Tastatur von iOS.
- **Felder, in denen man mit Based spricht** (Chat und „Ask Based“, in der iPhone- und Android-App, seit 28. 12. 2026, Elija: „es gibt keine
  Spracheingabe auf dem iPhone“, „keine Auswahlmöglichkeiten, keine Skills“): links „+“ mit allem, was mitgeht (Skill, Projekt, Modell,
  im Chat dazu Erlaubnis und Befehle), dann „@“, rechts Mikrofon und Senden. Skill und Projekt stehen danach als Marke über dem Text, ein
  Tipp nimmt sie weg. Der Skill gilt einer Nachricht, das Projekt, bis man es wegnimmt.
- **Diktieren** (`Dictation.swift`, `Dictation.kt`): Die Worte stehen beim Reden an der Schreibmarke. Solange es zuhört, ist das Zeichen
  `mic` in `phone-ground` auf einem Kreis in `danger`, 36 in 44, und das leere Feld sagt „Listening…“; kein neuer Ablauf bewegt sich.
  Tippen, Senden, ein anderer Chat und der Hintergrund beenden es, was dasteht, bleibt. Gesendet wird nie von selbst. Fehler stehen als
  eine Zeile in `danger` über dem Feld, fehlt die Erlaubnis, mit dem Weg in die Einstellungen. Das Mikrofon unten neben „Ask Based…“
  bleibt die Sprachnotiz.

#### In SwiftUI (seit 25. 12. 2026)

Elija, 25. 12. 2026: „Die gesamte iPhone App gehört in Swift ui gebaut“. In der App (nicht im Browser am Handy) zeichnet
SwiftUI den ersten Start mit seiner Tour, Home, Inbox, Freigaben, Fragen, Suche, Tasks, Library, den Graph, Datenbanken in
jeder Ansicht (eine Tabelle steht am Telefon als Liste, auf Wunsch als Tabelle), Seiten mit allem, was in ihnen steht, die
Zeilen der Datenbanken, Kalender, Mail und Chat, alle übrigen Bereiche und die Dialoge (abgelesen, siehe oben).
Dazu Seiten, die man nur lesen darf (Papierkorb, gesperrt, geteilt), Besprechungen, die Schnellnotiz und Whiteboards.
Noch Web: Whiteboards mit ganzen Seitenkarten (auch jedes Board mit Unterseiten), mit HTML-, Video- oder Audio-Vorschau
oder mit einem Objekt, das diese Version nicht lesen kann (dann zeichnet das Web das ganze Board, nie einen Teil), das
Einrichten von Formular, Dashboard und Knopf („Edit form“ unter „View options“; „Done“ oder Zurück führt zurück),
Mailentwürfe mit Bildern, Tabellen oder fremdem HTML, der Import aus Notion, das Terminal, das laufende Gespräch eines
Projekts sowie Quelltext und Änderungen eines Artefakts. Seine Seite läuft seit 26. 12. 2026 in einer eigenen, abgeschotteten Ansicht von iOS (`Screens/ArtifactFrame.swift`). Am iPad bleibt der erste Start Web.
Wer eine Seite nur liest, darf Abschnitte auf- und zuklappen; die Seite selbst ändert sich davon nicht.

| Was | Element von iOS |
|---|---|
| Home, Inbox, Suche | `List` in Gruppen (`insetGrouped`) auf `--phone-ground`, Gruppen auf `--phone-card` |
| Titel | am Anfang eines Ortes in der Kapsel, eine Ebene tiefer im Inhalt; unter den Kopf gerollt steht er klein in der Mitte |
| Home ist der Maßstab | Elijá, 27. 12. 2026: „Der home screen ist Mega nice und gut gemacht aber andere Sachen wirken dann nicht gut adaptiert“. Jeder Schirm nimmt deshalb, was Home nimmt: Grund `phone-ground`, Flächen `phone-card` ohne Kante, Überschriften einer Gruppe 15 pt halbfett in `Palette.quiet`, Namen `.title` fett, Zeilen ab 44 pt. Beige (`phone-panel-well`) steht nur in einer Karte, nie als Grund eines Schirms |
| Farbe einer Seite | Eine Seite oder Datenbank trägt in Library, Suche, Links und Graph die Farbe ihrer Karte auf Home (`pageTone`): ihr Zeichen in Tinte auf einem Feld `desk-*`, Radius 9 (`LeadView`, `tone` aus `pageLead(…, id)`). Die Seiten der Einstellungen haben je Gruppe eine Farbe (`data-native-tone`). Alles andere bleibt ohne Farbe: Mail, Aufgaben, Freigaben |
| Umschalter in einem Schirm | `TabLine`: Kapseln nebeneinander wie die Orte oben, 34 pt hoch, Tippfläche 44; nur die offene hat eine Fläche (`Palette.chosenColor`, weicher Schatten). Passen sie nicht, rollt die Reihe. Kein `UISegmentedControl` und keine schwarze Kapsel daneben; Segmente gibt es nur als Feld in einem Blatt |
| Home | der Tag als leise Zeile, was auf dich wartet, zuletzt Geöffnetes als Karten zum Schieben, Heute, die Orte als Kacheln zu zweit, mit sehr großer Schrift untereinander |
| Agenten in „Chats“ | unter der Überschrift „Agents“ runde Gesichter (56 pt, `desk-*`) in einer Reihe zum Schieben; ein Ring in `button` heißt: arbeitet gerade |
| Zustand | `StateDisc`: ein Kreis, der sich füllt; für Aufgabe, Lauf und Schritt derselbe |
| Zeile wischen, halten | `swipeActions`, `contextMenu`. Auf der ersten Ebene eines Orts wischt keine Zeile, dort wechselt der Finger den Ort (`ScreenStore.swipesRows`); alles, was eine Zeile kann, steht im Menü beim Halten. Mail wischt weiter. Settings > Appearance > Phone > „Gestures“ aus: nur das Wischen entfällt |
| Nach unten ziehen | aktualisiert (im Browser öffnet es die Suche; dafür gibt es hier den eigenen Tab) |
| Ansichten und Filter der Inbox | eine Zeile: Ansicht als Kapsel (`Menu`), Filter rechts |
| „Ask Based…“, Anfrage in der Inbox | Blatt (`UISheetPresentationController`), halb oder ganz; eine Antwort öffnet es ganz |
| Suche | `UISearchTextField` im Kopf an Stelle der Kapseln, daneben „Cancel“; Ergebnisse als `List` |
| Tasks, Liste einer Datenbank | `List` in Gruppen; Gruppenkopf klappt auf und zu. Links die Ansicht als Kapsel (`Menu`), rechts Suche und „View options“ (Filter, Sort, Group …) |
| Abhaken | Kreis, 44 pt; die Zeile bleibt durchgestrichen stehen, „Completed · Undo“ sechs Sekunden über der Leiste, so breit wie sein Text, auf derselben Fläche wie die schwebenden Knöpfe |
| Wischen an einer offenen Freigabe | „Hide“ in Grau, nie der blaue Haken: Beiseitelegen entscheidet nichts. Der Hinweis sagt, wo sie weiter wartet |
| Blaue Wörter und gewählter Tag | `accent` (nachts heller); `button` nur als Fläche hinter weißer Schrift |
| Kästchen einer Eigenschaft | 26 pt, Radius 8, gefüllt mit `button`; die ganze Zeile schaltet |
| Kurzer Wert (Zahl, Link, Telefon) | niedriges Blatt; im Kopf steht unter dem Namen des Feldes, wozu er gehört, neben der Zahl ihre Währung |
| Suche in einer Liste | Lupe vor Zeilen (`text.magnifyingglass`) neben dem Titel; die Lupe allein steht unten und sucht überall |
| Freigabe bei sehr großer Schrift | Über „Deny“ und „Allow“ steht noch einmal, worum es geht; der Kopf der Karte ist dann weggerollt |
| Freigabe im Gespräch | Die Karte ersetzt ihren Schritt; geöffnet zeigt die Antwort weiter alle Schritte |
| Rückfragen eines Agenten im Gespräch | unter seiner Antwort (`RequestCards`), Regeln wie im Web („Rückfragen im Chat“): Beantwortetes je Ergebnis eine Zeile, Seiten für den Papierkorb als eine Karte mit Haken und Knöpfen, die zählen, alles andere je eine Freigabekarte, ab der fünften hinter „Show … more requests“ |
| Hinweis über einer Seite | `PageNotes`, beschrieben von `mobile/pageNotes.ts`: zwischen Titel und Text, Grund `Palette.well`, Radius 20. Sagt, warum man nur lesen kann (Papierkorb, Sperre, Import, geteilt, wiederhergestellt), und zeigt nur, was man gerade darf. Endgültiges fragt über die Rückfrage von iOS |
| Leiste um ein Artefakt | `NativeArtifactBar`: Name, Schließen und höchstens zwei Zeichen neben „More“; Versionen und andere Artefakte als Blatt |
| Leerer Schirm mit Weg weiter | `NativeGone` mit `action`: ein Satz, was fehlt, und genau ein Knopf („Try again“, „Choose context…“, „Open Based“) |
| Besprechung | `PageMeeting`: Karte auf `Palette.well`, Radius 12, mit Titel (Tipp benennt um), Status mit Punkt und Uhr, Knöpfen als Kapseln (36 pt, Tippfläche 44, höchstens einer blau), Reitern (`TabLine`) und Sprechern als Marken. Notizen und Zusammenfassung sind Text der Seite |
| Transkript | je Absatz der Name in Sprecherfarbe, die Zeit in `Palette.quiet`, die laufende Stelle auf `Palette.well`; ein Tipp spielt ab dort |
| Schnelle Notiz | Blatt mit Textfeld, Anhang und „Record a voice note“ (`noteForm.ts`); „Save“ erst mit Text oder Datei, Wegwischen behält den Entwurf |
| Datei anhängen in einem Blatt | `FormAttach` (Art `attach`): Zeile mit Büroklammer, Menü „Take photo“, „Photos“, „Files“; beim Laden ein Ring, ein Fehler rot darunter |
| Whiteboard | Zeichenfläche in `UIScrollView` (`BoardField`): das Web liefert die Zeichenschritte je Objekt, iOS malt nur den sichtbaren Teil. Strich, Auswahl, Griffe und Lasso sind `CAShapeLayer`; der Strich steht sofort da, bis der gespeicherte ihn ersetzt. Text in `UITextView` in Schrift und Farbe des Objekts. Werkzeuge in einer Leiste unten, Tasten ab 44 pt |
| Datum einer Zeile | Blatt mit Today, Tomorrow, Next week, No date und `DatePicker` (graphical); ein Tipp setzt und schließt |
| Status, Priority, Repeat | Untermenüs im `contextMenu` der Zeile |
| Board | Spalten nebeneinander auf `phone-panel-well` (Radius 20), rund 82 % breit, die nächste schaut herein; Karten auf `phone-card` (Radius 14), Titel zweizeilig. Karte halten und ziehen: andere Spalte oder andere Stelle; halten ohne Ziehen: ihr Menü. „+“ im Kopf der Spalte legt dort an |
| Galerie | Karten zu zweit nebeneinander (Card size „Large“: eine), Radius 14; oben Bild, Textanfang, Zeichen oder Farbe wie im Web eingestellt. Halten und Ziehen wie am Board |
| Kalender | Der Monat von iOS (`UICalendarView`) mit höchstens drei Punkten je Tag, darunter die Zeilen des gewählten Tages, darunter zugeklappt „No date“. „Today“ steht nur da, wenn ein anderer Tag gewählt ist. Die Suche geht über alle Tage. iOS drückt seinen Monat nicht zusammen: Er behält seine Höhe, und nach der Wahl eines Tages rollt die Liste zu dessen Zeilen |
| Zeitleiste | Zeilen 60 pt: Name und Zeitraum bleiben links stehen, der Balken (14 pt, `button`) läuft darunter mit den Tagen. Der Strich für heute und die Monatslinien gehen hinter den Namen durch. Eine Woche heißt nach ihrem ersten Tag, die Zahl steht dort; blau ist sie nur, wenn sie heute meint. Zoom unter „View options“, „Today“ schwebt unten rechts. Liegt ein Balken außerhalb, zeigt ein leiser Pfeil am Rand der Zeile, wohin man schiebt. Verschoben wird über das Datum im Menü der Zeile |
| Board mit Bahnen | Bahnen untereinander, Kopf 44 pt mit Stand, Name, Zahl und Pfeil; ein Tipp klappt zu. Darin dieselben Spalten wie im Board (82 % der Breite, höchstens 340 pt), alle rollen seitlich gemeinsam unter einer stehenden Reihe von Namen. Zelle auf `phone-panel-well`, Radius 20, fünf Karten, dann „n more“; „New“ setzt Spalte und Bahn |
| Board ohne Gruppe | Hinweis „This board has no columns yet“, darunter „Group by“ als Zeilen; ein Tipp genügt |
| Tabelle („Show as table“) | Fläche `phone-card`, Radius 20. Der Name steht links (höchstens 56 % der Breite), die übrigen Spalten rollen; Köpfe 13 pt halbfett und leise, Zeilen 54 pt, wachsen mit der Schrift. Auswahl als Marke, weitere als „+n“; Zahlen rechts; Kästchen schalten hier, alles andere auf der Seite der Zeile. Berechnungen unter der letzten Zeile |
| Diagramm | Swift Charts in einer Karte, Zahlen, Reihenfolge und Farben aus dem Web. Ein Tipp irgendwo über dem Wert wählt ihn, seine Zeilen stehen darunter, „Close“ schließt sie. Passen die Balken nicht (mindestens 44 pt je Wert), wird seitlich geschoben. Kreis und Ring haben die Legende darunter, mit Werten, wenn die Ansicht sie zeigt; das Loch des Rings wählt nichts. Als Vorschau stehen fünf Werte da, darunter „N more“. Höchstens 200 Werte, der Rest steht als Satz da |
| Karte | MapKit, gedämpft, ohne Orte von Apple. Punkt 18 pt, gewählt 24 pt in `action`, Tippfläche 44 pt; nah beieinander eine Zahl. Erster Tipp zeigt die Zeile unten, der zweite öffnet sie. Eine Aufgabe hat davor ihren Haken. „No location“ schwebt unten und öffnet die Zeilen ohne Ort als Blatt; „Show all pins“ bleibt, solange es Punkte gibt |
| Formular | Titel, dann je Frage ein Abschnitt; „Required“ rechts im Kopf, Hilfe darunter, Fehler in `danger` mit Zeichen. Auswahl als Zeilen mit Haken. „Submit“ gefüllt über die ganze Breite; bei Fehlern rollt die erste falsche Frage ins Bild, und kam nichts an, steht das über dem Knopf und alles Geschriebene bleibt. Gesperrt steht der Grund oben und die Felder ruhen. Danach Dank und noch eine Antwort |
| Dashboard | Widgets untereinander, je eine Karte: Name mit Pfeil, dann Diagramm, Zahl oder die ersten Zeilen, „Show all N“. Kopf und Diagramm öffnen die ganze Ansicht als eigenen Schirm |
| Graph | Kreise und Linien auf `phone-ground`: Zeilen klein und grau, Seiten als Ring, oberste Ebene gefüllt; Namen nur, wo Platz ist. Schieben, Kneifen, Doppeltipp wie in Karten; ein Tipp wählt (Nachbarn stark, der Rest tritt zurück) und zeigt unten eine Karte, der zweite öffnet; „Fit“ zeigt alles. Suche und Filter in der einen Zeile oben |
| Neue Zeile | Feld in der Liste (Knopf im Kopf: ganz oben; „New“ unter der Gruppe: dort). Return legt an, das Feld bleibt mit der Tastatur offen (`EntryField`, auch für Unteraufgaben), leer schließt es. Nichts Leeres bleibt zurück. Was der Workspace nicht annahm, steht einzeln wieder im Feld, in seiner Gruppe oder, wenn es die nicht mehr gibt, ganz oben; nichts geht von selbst in eine andere |
| Umsortieren | Zeile halten und ziehen (`onMove`), solange die Ansicht nicht sortiert ist |
| Von Home in eine Liste | schiebt sich herein; Wischen vom linken Rand führt zurück, Home liegt darunter |
| Seite | Ein Textfeld (`UITextView`, TextKit 2) für die ganze Seite auf `phone-paper`: Auswahl über Absätze, Diktat, Lupe und Autokorrektur wie überall. Jeder Block ist ein Absatz; Punkte, Zahlen, Kreise, Kästen und Bilder zeichnet `PageInk.swift` daneben |
| Schreibmarken der anderen | `PagePeers.swift`, wie am Rechner: Strich 2 pt in Tinte, Auswahl und Schild in der Tischfarbe (`desk-*`). Der Name steht 3 s nach jeder Bewegung über der Zeile (12 pt halbfett, Radius 6, wächst mit der Schriftgröße bis 20 pt), danach ein Punkt von 8 pt; am rechten Rand bleibt er im Bild. Nimmt keinen Tipp an. Kreise im Kopf gibt es am Telefon nicht |
| Titel, Zeichen, Cover | rollen mit der Seite. Ohne Zeichen steht „Add icon“ nur da, während der Titel geschrieben wird; ein Tipp öffnet die Emoji-Tastatur |
| Über der Tastatur | schwebende Leiste aus Glas (vor iOS 26 ein Streifen), rollt seitlich: Insert, Turn into, To-do, Zeichenformat, Link, Color, Einrücken, Verschieben, Mention, Undo, More; rechts fest „Hide keyboard“, davor läuft die Reihe weich aus: dahinter kommt noch etwas. Was an der Schreibmarke gilt, liegt auf `phone-panel-well` |
| „Turn into“ | an Stelle der Tastatur und so hoch wie sie, kein Menü: Die Zeile bleibt im Blick. Alle Arten in zwei Spalten (bei sehr großer Schrift einer), Zeilen 48 pt, Haken an der jetzigen. Nach der Wahl, einem Tipp in den Text oder noch einmal auf den Knopf ist die Tastatur zurück |
| „/“ und „@“ | Liste über der Leiste auf `phone-panel`, Radius 16, Rand `phone-panel-raised`, hell mit Schatten (das Papier darunter ist genauso weiß). Zeilen 48 pt, mit großer Schrift höher (`SuggestionList.row`), höchstens viereinhalb sichtbar; sie filtert beim Tippen. In „Ask Based“ und im Chat `SuggestRows`: Die Zeilen sind so hoch wie ihr Text, zusammen höchstens 260 pt; wird es eng, gibt die Liste nach und rollt, nie das Feld |
| Backlinks | Zeilen unter dem Text |
| Tabelle in einer Seite | liegt über ihrem Platz im Text, Radius 8, Linien 1 pt in `separator`, Zellen mindestens 44 pt hoch, 12 pt Rand, Schrift `subheadline`. Spalten so breit wie ihre Wörter (88 bis 240 pt, wächst mit der Schrift), eingestellte Breiten gelten; ist Platz übrig, teilen sie ihn. Breiter als der Schirm rollt sie in sich zur Seite. Kopfzeile und Kopfspalte halbfett auf `phone-panel-well` |
| Zeichen bei großer Schrift | wachsen mit bis zum 1,6-Fachen (`SignGrowth.most`), danach wächst nur noch die Schrift. Der Name der Ansicht steht in den Bedienungshilfen-Größen ohne Zeichen, die festen Knöpfe im Einstieg bleiben bei „Bedienungshilfen 1“ |
| In eine Zelle schreiben | ein Tipp setzt die Schreibmarke in die Zelle (Rand 2 pt `accent`). Return geht eine Zeile tiefer, unter der letzten geht der Text weiter. Leiste über der Tastatur: vorige, nächste Zelle, Zeile, Spalte, Undo, Optionen, „Hide keyboard“. „Nächste“ in der letzten Zelle legt eine Zeile an. Mit einer Tastatur führen die Pfeile am Rand des Textes in die Nachbarzelle, oben und unten in den Text ringsum. Darf man nur lesen, öffnet ein Tipp den Link unter dem Finger, einen einzigen überall in der Zelle |
| Menü der Tabelle | Zelle halten oder „Table options“: Zeile, Spalte dazu, Color (Whole row, Whole column, dann die Farben mit ihrer Tinte als Rand), Header row, Header column, Zeile, Spalte oder Tabelle löschen. Menüs über der Tastatur behalten ihre Reihenfolge (`preferredMenuElementOrder = .fixed`), iOS drehte sie sonst um |
| Spalten | am Telefon untereinander, von links nach rechts, ohne eigenes Zeichen. Text verlässt seine Spalte nicht durch Löschen am Rand |
| Karte im Text | Blöcke ohne eigenen Text liegen über dem Platz, den der Text freihält (`PageThings.swift`): Grund `phone-panel-well`, Radius 12, Zeichen 28, Name `subheadline` halbfett, zweite Zeile `footnote` leise, mindestens 48 hoch. Was sie sagt und was ein Tipp tut, steht in `pageThings.ts`. Leer ist sie eine leise Zeile „Add an image“, ein Tipp wählt aus oder öffnet das Blatt |
| Ton in der Zeile | runder Knopf 44, darunter Regler und Restzeit, sobald er spielt. Es spielt immer nur einer |
| Datenbank in der Seite | Kopf mit Name und „Ansicht · Zahl“, höchstens fünf Zeilen zu 44, darunter „3 more“ |
| Formel und Diagramm im Text | Bild in den Farben der Seite, ohne Grund, höchstens 480 hoch; bei einem Fehler der Quelltext auf ruhigem Grund |
| Knopf im Text | Kapsel in `phone-panel-raised`, mindestens 44 hoch, linksbündig |
| Zeile einer Datenbank | eine Seite, die sich hereinschiebt (kein Peek): Titel, Eigenschaften, Text, darunter Unteraufgaben, Connected, Activity, Backlinks |
| GitHub-Issue einer Zeile | Abschnitt „GitHub“ zwischen Unteraufgaben und Connected: Issue und Pull Requests als Zeilen mit Kreis, ein Tipp öffnet GitHub; Labels als graue Marken, Hinweise leise. Kommentieren, Labels und Schließen stehen unter „…“ und öffnen ein Blatt |
| Eigenschaften | Name links (132 pt, leise), Wert rechts, Zeilen 44 pt; bei sehr großer Schrift untereinander. Auswahl als farbige Marke (Radius 7), Status mit Kreis, leer steht „Empty“. Ab neun Feldern stecken leere hinter „n empty properties“ |
| Name und Wert (`NameAndValue`: Einstellungen, Blätter, Zeilen mit Angabe rechts) | Nebeneinander, solange der Wert ganz in einer Zeile steht und dem Namen 120 pt (mit der Schrift wachsend) oder 40 % der Breite bleiben. Sonst steht der Wert darunter. Keiner von beiden wird gekürzt |
| Breites iPad | Zeigt die Fassung vom Rechner. Alles beginnt unter der Statuszeile (`--safe-top`), die Flächen der Spalten reichen bis oben, ebenso Seitenblätter (`astryx-drawer`) und der Chat. Schiebt iOS für die Tastatur die Seite hoch, nehmen diese beiden den sichtbaren Teil ein (`followOverlays`), Kopf und Schließen bleiben stehen. Ein `<select>` öffnet hier nur die Liste von iOS. Mit der Schriftgröße des Systems wächst sie als Ganzes (`BasedViewController.grow`), höchstens so weit, dass der Aufbau für breite Fenster bleibt |
| Wert ändern | Status und Auswahl: `Menu`; Kästchen: ein Tipp; Datum: Blatt mit `DatePicker`, Time, End date, Clear; mehrere Optionen, Personen, Relationen: Blatt mit Suche und Haken; Text, Zahl, Link: Blatt mit Feld und Tastatur der Art; Dateien: Fenster aus dem Web |
| Bereich Kalender | vier Ansichten: Day, „3 days“ (2 bis 7 unter „Calendars and display“), Month, List. Titel ist der Monat; „Today“ steht nur da, wenn ein anderer Tag gewählt ist. Ein angetippter Tag der Woche steht sofort da, ohne Gleiten und ohne auf den Workspace zu warten: Der nächste Wisch zählt von ihm |
| Tag, mehrere Tage | Über dem Tag die Woche (Kreis 38 pt, Punkt: da ist etwas; seitlich wischen: andere Woche), ganztägig und Fälliges in höchstens zwei Zeilen, dann die Stunden (60 pt mal Zoom) auf einer Karte (`phone-card`, oben Radius 22, bis zum unteren Rand); außerhalb der Arbeitszeit `phone-ground`. Seitlich wischen: nächster Tag. Jetzt ist eine Linie in `danger` |
| Termin im Raster | Fläche `block-*` seines Kalenders, links 3 pt `block-*-text`, Radius 8; ohne belegte Zeit nur ein Rand, bei Überschneidung der Strich in `danger`. Unter 44 pt Breite steht der Name in einer Zeile und endet an der Kante. Halten und ziehen verschiebt in Viertelstunden, Halten auf freier Stelle legt an |
| Termin öffnen | Blatt auf halber Höhe zum Lesen (Zeit, Ort, Gäste, „Join …“ als einzige blaue Schaltfläche); „Edit“ oben rechts macht daraus das Formular über die ganze Höhe |
| Mail, Liste | drei Zeilen: Name (ungelesen halbfett, davor ein Punkt 9 pt in `button`) mit Zeichen und Uhrzeit, Betreff, Anfang der Mail. Tage teilen nur, sie zählen und klappen nicht. Postfächer sind die Ansichten, das Konto wählt der Knopf neben dem Titel. Wischen links Archive, rechts Read/Unread |
| Hinweis mit Knöpfen | Text in 15 pt, darunter Kapseln (34 pt hoch, 44 pt Tippfläche) auf `phone-panel-raised`, höchstens eine in `button`. In der Liste eine eigene Gruppe, in einer Nachricht eine Fläche `phone-panel-well`, Radius 14 |
| Unterhaltung | Jede Nachricht eine Karte (`phone-card`, Radius 20), ältere zugeklappt auf Name und Anfang. Antworten schwebt unten: „Reply“ mit Wort, der Rest als Zeichen, 50 pt. Zitate hinter „…“. Eine Mail mit eigenem Aussehen steht in voller Höhe in der Karte, bringt sie Farben mit, auf Weiß; Skripte sind aus, Links gehen nach draußen und zeigen gehalten ihr Ziel. Dateien öffnet iOS (Quick Look), wie Bilder im Chat immer über `LargeFile` mit Kreuz oben links: Allein zeigt iOS 26 ein Bild ohne einen einzigen Knopf |
| Mail schreiben | Blatt über die ganze Höhe: Empfänger als Kapseln (Löschen im leeren Feld nimmt die letzte), Vorschläge als Zeilen darunter, Betreff, Text. Über der Tastatur Anhang, Zeitpunkt, Signatur, Aufgabe danach. Mit Text fragt Schließen „Save draft“, „Discard“, „Keep writing“ |
| Formatleiste Mail | `MailTools`, Zeichen 40 × 36 in 44 × 48 pt, an auf `phone-panel-well`; im Schreibblatt über „Format“, in der Signatur direkt über dem Feld |
| Mehrfachauswahl | „Select“ im Menü der Liste; Kreis vorn, unten Titel, „Select loaded“ und „Done“, darunter die Aktionen. „Compose“ ist solange weg |
| Mailkonto | Blatt aus `useNativeForm`; ein Fehler steht am Feld, Serverdaten zugeklappt. Ein Geheimnis geht nur von der Hand ins Web, nie zurück |
| Blatt mit Feldern | `useNativeForm` (`apps/web/src/mobile/nativeForm.ts`) → `FormSheet.swift`: Text, Schalter, Menü, Segmente, Suche in vielen Antworten, kurze Antworten nebeneinander, Adressen, Datum, Knopf. Neue Blätter beschreiben ihre Felder, eigene Formulare in Swift gibt es nicht. Angefangenes lässt sich nicht wegwischen, es fragt nach |
| Kommentar, Unteraufgabe | Blatt mit Feld; was weggewischt wurde, steht beim nächsten Öffnen wieder da, auch in Textfeldern und beim Ändern eines Kommentars (dort mit „It’s not saved yet“; „Cancel“ verwirft es). Return legt die nächste Unteraufgabe an, leer schließt es, sobald alle beantwortet sind. Eine abgelehnte steht einzeln darunter mit „Try again“ |
| QR-Code | `CodePicture`: iOS zeichnet ihn selbst aus seinem Inhalt (`kind: "qr"`), schwarz auf weißem Feld, auch im Dunkeln, mit Rand. Im Web merkt sich `rememberQR` (`shell/qrText.ts`), was in einem Bild steht; ohne das fehlt der Code in der App |
| Freigabe | Karte mit „Deny“ und „Allow“; beide warten eine halbe Sekunde, nachdem sie erscheinen oder wechseln |
| Schritt des Einstiegs | `StartScreen`: Tisch hinter der Uhr, eine Figur auf der Kante, darunter Papier; Hauptknopf 50 pt über die volle Breite unten, „Back“ und „Skip“ leise 44 pt. Felder (`StartField`) weiß, 50 pt, Radius 12, der Name darüber; leise Wege als Kapsel (`StartPill`) |
| Vorlage im Einstieg | `StartTable`: kleiner Tisch, 112 pt hoch, Radius 14, zwei je Reihe, bei sehr großer Schrift einer |

- **Daten und Regeln bleiben im Web.** Ein Bereich beschreibt mit `useNativePart` (`apps/web/src/mobile/nativeScreens.ts`), was
  zu sehen ist; SwiftUI (`apps/mobile/ios/App/Screens`) zeichnet es und meldet, welche Zeile angetippt wurde. In Swift steht
  keine Entscheidung: kein Empfänger, keine Sortierung, kein Text außer Namen von Bedienelementen.
- **Text schreibt iOS, Regeln hat das Web.** Das Textfeld ändert sich sofort und meldet „von–bis wurde zu …“ (`PageScreen.swift`).
  `apps/web/src/mobile/pageText.ts` macht daraus dieselben Befehle wie im Browser („- “ wird ein Punkt, Return teilt) und schickt
  nur zurück, was sich dadurch geändert hat. Das Feld übernimmt das erst, wenn alles eigene Getippte darin ist. Neue
  Blockarten: `pageThings.ts` und `PageThings.swift`; was keine Seite unlesbar machen darf, bekommt eine neutrale Karte.
- Eine Tabelle geht neben dem Text zur Hülle (`pageTable.ts` → `PageTable.swift`), und nur die geänderten Zeilen. „Color“ im Menü einer
  Zelle legt eine der neun Hintergrundfarben hinter die Zelle, „Whole row“ und „Whole column“ dahinter hinter die ganze Reihe;
  „Default“ nimmt sie weg. Der Browser zeigt dieselben Farben.
- **Bilder in einer Antwort** (`AnswerPicture`, in Chat, Fragen und Kommentaren): eigene Dateien und eingebettete stehen da, höchstens
  360 pt hoch, nie größer als sie sind, Radius 14; ein Tipp zeigt sie groß. Ein Bild von einer fremden Adresse lädt nie ungefragt: eine
  Karte auf `phone-panel-well` mit Zeichen, Name, Host und „Load“. In Überschriften und Tabellen steht nur der Name.
- Was der Nachbau nicht bearbeiten kann (Schreibfeld mit fremdem HTML), trägt `data-native-web` und bleibt im Web.
- Eine Freigabe meldet den Schlüssel dessen, was gelesen wurde. Ist im Web inzwischen die nächste dran, geschieht nichts.
- SwiftUI liegt **hinter** dem Web, das dort durchsichtig ist (`data-native-page`). Blätter, Hinweise mit „Undo“ und
  Übergänge des Webs liegen deshalb weiter darüber, und eine zurückgewischte Seite gibt den Schirm darunter frei.
- **Eine Beschreibung für jede Datenbank.** `SystemList` (`packages/database-ui`) sagt, was in der Liste steht und was eine
  Zeile kann; `NativeList` (`apps/web/src/mobile`) gibt es an die Hülle. Ein Bereich mit eigener Datenbank reicht nur seinen
  Rahmen mit (`native` am Steckplatz `DatabaseView`: Titel, Zahl, Geschwister, Ausschnitt). Zeilenmenü im Browser und in
  SwiftUI lesen dieselbe Auswahl (`logic/rowCommands.ts`).
- Jede Liste hat ihren eigenen Schirm (`list:<Seite>`) und behält ihren Rollstand; die letzten vier bleiben.
- Neue Angaben sind optional, damit eine ältere Hülle sie überliest. Farben: `Palette.swift`, geprüft gegen `tokens.json`.
- Ohne `window.basedShell.screens` zeichnet das Web dieselben Schirme wie bisher. Beide Fassungen zeigen dasselbe: Wer einen
  dieser Schirme ändert, ändert auch das Modell.
- Geprüft: `e2e/phone-swiftui.spec.ts`, `e2e/phone-lists.spec.ts`, `e2e/phone-mail.spec.ts` (was das Web beschreibt), `apps/mobile/ios/UITests` (was man sieht und tippt).

#### In Compose (Android, seit 26. 12. 2026)

Die Android-App (`apps/android`) zeichnet dieselben Schirme aus denselben Beschreibungen (`useNativePart`), in Jetpack
Compose. Aufbau, Maße, Farben, Zeichen und Figuren sind die der iPhone-App. Abweichungen, weil Android es so macht:

- Zurück geht die Geste oder Taste von Android: erst Menü oder Tastatur, dann Blatt, dann Schirm. Nur auf Home verlässt sie die App.
- Seitlich wischen wechselt auf dem ersten Schirm eines Tabs zum Tab daneben, der Schirm folgt dem Finger (Elija, 28. 12. 2026). Das gilt auch auf den Zeilen, ihre Aktionen stehen dort im Menü beim Halten; überall sonst wischen die Zeilen wie bisher. Was selbst quer rollt, geht vor. Am ersten und letzten Tab geschieht nichts, „Gestures“ aus schaltet es ab.
- Menüs, Blätter und Rückfragen sind die von Material 3 in den Farben von Based, ohne deren Schatten und Tönungen.
- Schrift ist die des Systems und folgt der eingestellten Schriftgröße.
- Datenbank umbenennen: Tipp auf den Titel oder „Rename…“ im Menü der Seite, beides öffnet das halbe Blatt „Rename database“. Ohne Namen steht „Untitled“ nur als Platzhalter im Feld. Hat inzwischen jemand anders umbenannt, gilt dieser Name: Das Blatt bleibt mit dem Getippten offen und nennt ihn. Ebenso, wenn die Datenbank inzwischen gesperrt oder der Speicher voll ist. „/table“ legt am Telefon eine Datenbank an, die als Tabelle steht; sonst stehen Tabellen dort als Liste.
- Vibration nutzt die vordefinierten Muster des Geräts, mit denselben Bedeutungen (`Haptics.kt`).
- Zeilen und Karten verschiebt das Menü der Zeile.
- Was man antippt, ist mindestens 48 × 48 dp groß (`Finger` in `Pieces.kt`), am iPhone 44 pt. Gezeichnet bleibt es in den Maßen des iPhones: Kapseln 38 dp hoch, mehrere nebeneinander ohne Lücke zwischen den Zielen. Die Zeichen im Kopf wachsen bis 125 % der Schrift mit, darüber nicht, sonst passt das letzte nicht mehr daneben (#682). Ausnahme sind die Tage eines Monats: Sie teilen sich die Breite. In den Blättern sind sie ab 360 dp Breite 48 dp breit, in der Karte einer Liste oder des Kalenders mit ihrem Rand von 16 dp dort 45 dp; hoch sind sie immer 48 dp.
- Die Woche beginnt überall am selben Tag, in der Datumsauswahl wie im Kalender: wie in den Einstellungen gewählt, sonst nach der Region.
- Seiten mit Text sind ein einziges Textfeld von Android (`PageField.kt`). Regeln und Befehle bleiben im Web, das Feld meldet nur, was sich geändert hat. Die Leiste steht über der Tastatur, „Turn into“ und „Color“ an ihrer Stelle.
- Schreibmarken der anderen (`PagePeers.kt`): Maße, Farben und Zeiten wie am iPhone. Sie liegen über dem Text und nehmen keinen Tipp an.
- Der Platz unter Leisten kommt aus der Hülle (`--safe-top` und so weiter in `styles.css`), nie direkt aus `env()`.
- Karten auf Seiten: Dateien und PDFs öffnet die App, die Android dafür hat, Bilder ein eigener Betrachter. Was man mit Tabellen tun kann, steht an der Stelle der Tastatur statt in einem Menü.
  Mit „Color“ öffnet sich dort die nächste Stufe, der Pfeil oben führt zurück. Bilder in Antworten zeigt derselbe Betrachter groß.
- Die Karte einer Datenbank zeichnet Based selbst aus den Umrissen der Länder (`land.txt`, ohne Straßen). Kein Kartendienst sieht den Ausschnitt.
- Was es danach nicht mehr gibt, heißt in Rückfragen „Delete forever“ und ist kein blauer Knopf. Passen die Knöpfe bei großer Schrift nicht nebeneinander, stehen sie untereinander, „Deny“ zuerst. Beim Präsentieren eines Whiteboards ist nur der Rahmen zu sehen und für den Vorleser da, wie am iPhone. TalkBack erreicht darin alle Objekte, und die Folie bleibt beim Antippen stehen.
- Whiteboards und Graph haben am Rand keinen Gummizug. Im Graph hält man eine Seite und zieht sie weiter, um sie beiseite zu legen; das gilt, solange der Graph offen ist.
- Den QR-Code zum Verbinden liest das Web, der erste Start tritt so lange beiseite.
- Beim Diktieren endet Android nach jedem Satz und fängt für Based gleich wieder an; nach zehn Sekunden Stille hört es auf, am iPhone nach dreißig.
- Anmeldungen bei Google und anderen öffnen den Browser. Sobald man zurück ist, fragt Based nach, ob es geklappt hat.
- Geprüft: `apps/android/app/src/androidTest`; was das Web beschreibt, prüfen dieselben Specs wie fürs iPhone. Farben: `Look.kt`, geprüft gegen `tokens.json`.

#### Gefühl und Bewegung in der iPhone-App (seit 25. 12. 2026)

Elija, 25. 12. 2026, 03:16: „Die ist bis jetzt nicht nativ, die spielt sich nicht nativ an. Kein Feedback, keine
Vibrationen und so weiter, gar nichts.“ Vorbilder: Claude, Linear, Notion, Things und Apples Richtlinien für Haptik.

**Spüren** (`feel` in `packages/ui/src/native/feel.ts`, gespielt von `apps/mobile/ios/App/Haptics.swift`). Jede Art bedeutet
überall dasselbe:

| Art | Wann |
|---|---|
| `soft` | Tippen: etwas öffnet sich (Zeile, Knopf, Zurück, „Ask Based…“) |
| `selection` | ein Wert wechselt: Reiter, Filter, Eintrag unter dem ziehenden Finger |
| `light` | Kleines geschieht: senden, ablehnen, Haken entfernen, Schalter, eine Antwort ist da |
| `medium` | Greifbares: abhaken, eine Zeile anheben, Schwelle beim Wischen, Aufnahme beginnt |
| `success` | freigegeben, Notiz gesichert |
| `warning` | Rückfrage vor dem Löschen |
| `error` | gescheitert |

- Tippen spürt man von selbst (`feelOf` liest Rolle und Zustand). Ein Bereich ruft `feel(…)` nur für einen Ausgang auf, den
  der Tipp noch nicht kennt. Ausnahmen am Element: `data-feel="light"`, `data-feel="none"`.
- Eine Handlung ist ein Gefühl: Was im selben Augenblick zusammenkommt, wird zum stärksten davon.
- Settings > Appearance > Phone > „Haptics“ schaltet alles ab. „Bewegung reduzieren“ hat damit nichts zu tun.
- Während das Mikrofon läuft, schaltet iOS die Haptik stumm. Deshalb steht das Zeichen vor dem Start und nach dem Sichern.

**Gedrückt** (`phone/rows.css`, auch im Browser am Handy). Zeilen bekommen die Fläche `--phone-panel-well`, Knöpfe und Karten
55 % Deckkraft, solange der Finger liegt.

**Seiten** (`phone/pageSlide.ts`). Tiefer kommt von rechts, zurück geht nach rechts weg, die Seite darunter rückt 30 % mit.
Vom linken Rand gezogen hängt die Seite am Finger; losgelassen entscheidet der Schwung, sonst die Mitte des Schirms. Orte der
Leiste liegen nebeneinander und wechseln ohne Bewegung. Bereiche brauchen dafür nichts Eigenes: Adresse und
`useBackStep` sagen, was tiefer liegt.

**Blätter** (`phone/sheetDrag.ts`). „Ask Based“ und die getippte Notiz kommen von unten, jedes Blatt mit „Close“ lässt sich
nach unten wegziehen. Eine Datenbankzeile füllt den Schirm, kommt von rechts und geht vom linken Rand nach rechts weg.
Geschlossen wird immer über „Close“, damit ungesicherte Eingaben gefragt werden.

Ein Tipp auf die Uhr rollt an den Anfang.

## Warum es diese Datei gibt

Rückmeldung von Elija (17. 11.): Elemente sind oft zu klein (Reiter „Pages · Graph · Meetings“ in der Library),
Einblendungen wirken unterschiedlich, die Tastenkürzel beim Halten von ⌘ passen nicht zum Rest, eine Tabelle zeigt
bis zu drei Rahmen gleichzeitig, die Sprachliste im Code-Block sieht anders aus als jedes andere Menü.

Der Bestand am 17. 11. erklärt das:

| Befund | Zahl |
|---|---|
| Bedienelemente mit `size="sm"` (28 px, in Compact 24 px) | 171 von 174 |
| Häufigste Schriftgröße in der Oberfläche | `meta` 12 px (82 Stellen), dann `description` 13 px (40), erst dann `ui` 14 px (24) |
| Eigene Menü-Familien nebeneinander | 5 (`.menu-item`, `.bx2-menu-item`, `.dbui-menu-item`, `.nf-item`, Astryx-Menü) |
| Darstellungen eines Tastenkürzels | 3 (dunkle Plakette, 3-D-Tastenkappe, grauer Text) |
| Eigene Einblend-Animationen | 13 `@keyframes` |
| Fokus in der Tabelle | Tabellenrahmen 3 px + Zellenrahmen 2 px + Feldrahmen 1 px, in zwei Grautönen |

Die Farben und Abstände stimmen (alles aus Tokens). Was fehlte, war eine Festlegung **pro Element**. Das ist sie.

## 1 · Größen

Drei Höhen, eine davon ist der Standard.

| Token | Höhe | Wofür |
|---|---|---|
| `--control-md` | 32 px | **Standard für alles:** Buttons, Umschalter, Felder, Menüzeilen, Zeilen der Seitenleiste |
| `--control-sm` | 28 px | Nur in `packages/database-ui` für dichte Daten wie Tabellenzellen und Inline-Werkzeugleisten |
| `--control-lg` | 40 px | Einstiege: Feld von Quick Find, Composer, Hauptaktion auf Touch (Ziel dort 44 px) |

- Wer `size` nicht angibt, bekommt `md`. `size="sm"` steht nur in `packages/database-ui`. Der Wächter zählt jedes
  `size="sm"` in `apps/web` und `packages/editor`; die Zahl darf nur sinken.
- Dichte „Compact“ verschiebt alles um eine Stufe (md 28, sm 24). Nur dort gibt es 24 px.
- Die Klickfläche ist nie kleiner als die Höhe des Elements, auch wenn das Icon kleiner ist.
- Icons: 20 px in allem mit `md` (Seitenleiste, Leisten, Buttons), 16 px nur in `sm` und im Fließtext, 24 px mobil.
- Nebeneinander stehende Elemente haben dieselbe Höhe. Ein Umschalter neben einem Feld ist so hoch wie das Feld.

## 2 · Schrift in Bedienelementen

| Rolle | Wert | Wofür | Nie für |
|---|---|---|---|
| `label` | 14 / 500 | Beschriftung von Buttons, Umschaltern, Feldern, Spaltenköpfen | – |
| `ui` | 14 / 400 | Menüzeilen, Listenzeilen, Feldinhalt, Zellen | – |
| `description` | 13 / 450, `muted` | zweite Zeile, Hinweis unter einem Feld, Erklärung in einem Menü | etwas, das man allein anklickt |
| `meta` | 12 / 500, `muted` | Zeit, Anzahl, Gruppenüberschrift („Private“), Text in einer Tastenkappe | Buttons, Reiter, Menüeinträge, Filter |
| `data` | Mono 11,5 | IDs und Code | Datum, Zeit, Zahlen, Tastenkürzel |

**Alles, was man anklicken oder ausfüllen kann, ist mindestens 14 px groß.** Kleiner als 12 px ist auf dem
Desktop nichts (`tab-label` 10,5 px gibt es nur unter den Icons der mobilen Tab-Leiste).

## 3 · Flächen, Zustände, Fokus

In Ruhe hat ein Element eine feine Kante oder bleibt ohne eigene Fläche.

| Zustand | Darstellung |
|---|---|
| Ruhe | `bg` mit feiner Kante `control-edge` (Feld, sekundärer Button, Filter) oder keine (Ghost, Zeile) |
| Überfahren | `surface-raised`; liegt das Element schon auf `surface-raised`: `selected` |
| Gedrückt | wie Überfahren, keine Verkleinerung |
| Ausgewählt, aktiv | `selected`; in der Navigation zusätzlich gefülltes Icon. Im Umschalter: `bg` + `shadow-control` |
| Tastatur-Fokus | 2 px `focus-ring`, 2 px Abstand; in Zellen und Zeilen innen. Nur bei `:focus-visible` |
| In Bearbeitung | derselbe Fokusrahmen bleibt stehen, das Eingabefeld darin hat keinen eigenen Rahmen |
| Deaktiviert | 40 % Deckkraft, kein Überfahren |
| Von einem Agenten | In Seiten Marker (siehe `README.md`), in Listen und Datenbanken ein ruhiger Punkt mit dem Namen „Changed by Based“ – nie als Zustand eines Bedienelements |

**Ein Rahmen zur Zeit.** Auf dem ganzen Bildschirm ist höchstens ein Fokusrahmen zu sehen, und zwar am innersten
Element, das den Fokus hat. Behälter (Tabelle, Board, Liste, Block, Dialog) zeichnen keinen Rahmen, sobald etwas
in ihnen die Position zeigt. Ein Mausklick auf einen Button zeigt keinen Rahmen.

Für die Tabelle heißt das:

- Die aktive Zelle hat 2 px `focus-ring` innen, Radius `radius-xs`. Das ist die einzige Linie.
- Kein Rahmen um die Tabelle. Springt man per Tab hinein, bekommt die erste Zelle den Rahmen.
- Die Zeile mit der aktiven Zelle bekommt keine Überfahr-Fläche.
- Der Zelleneditor öffnet im selben Rahmen. Auswahllisten (Select, Datum, Person) hängen als Menü 4 px darunter.
- `control-border` ist keine Fokusfarbe. Es gibt genau eine: `focus-ring`.

## 4 · Die Elemente

Jede Zeile ist ein Element, das es genau einmal gibt. „Baustein“ ist der Name in `@based/ui/astryx`.

| Element | Baustein | Festlegung |
|---|---|---|
| **Button** | `BasedButton` | Radius `radius-control`, `md`, `label`. `primary` = Blau (`button`), einmal pro Ansicht. `secondary` = `bg` mit feiner Kante. `ghost` = keine Fläche. `danger` = Text `danger`. Icon allein: 32 × 32, Icon 20, mit `aria-label` und Tooltip. Hat die Hauptaktion eines Screens oder die Aktion einer Vorschau ein Tastenkürzel, bekommt der Knopf `keys` (seit 11. 12. 2026). Die Kappe erscheint seit 24. 12. 2026 erst beim längeren Halten von ⌘, halb über der unteren rechten Ecke, ohne etwas zu verschieben |
| **Schalter** | `BasedSwitch` (28. 12. 2026) | An oder aus, gilt sofort. Am rechten Ende einer Einstellungszeile, `label` ist der Name für Screenreader. Ältere Stellen nehmen `Switch` noch direkt |
| **Umschalter** | `BasedSwitcher` | Schiene mit feiner Kante, Höhe `md`. Aktives Segment `selected`. `label`. 2–5 Einträge, sonst Menü (Ausnahme seit 28. 12. 2026: die Reiter einer Person oder Firma in People, 7 bzw. 8 kurze Wörter in einer Zeile; die Ziffern folgen ihnen). Wechselt eine Ansicht desselben Inhalts (Pages · Graph · Meetings; Summary · Notes · Transcript). Ausnahme seit 22. 11. 2026: die Ansichten einer Datenbank sind einzelne Pillen, die aktive in Tinte (`README.md`, Muster „Datenbank“) |
| **Feld** | `BasedField` | `bg` mit feiner Kante, Radius `radius-md`, Höhe `md`, `ui`. Platzhalter `muted`. Fokus = Fokusrahmen statt Kante. Suchfelder (`type="search"`) haben links ein Such-Icon (20) und rechts „leeren“, sobald etwas drinsteht; in Menüs und Leisten füllen sie die Breite. Was man nur abschreibt (Zugangsdaten), ist `readOnly`: markierbar, nicht änderbar. |
| **Mehrzeiliges Feld** | `BasedTextArea` (seit 11. 12. 2026) | wie das Feld: `bg` mit feiner Kante, Radius `radius-md`, `ui`, Label darüber. Höhe über `rows` (Standard 4). Für Anweisungen und Aufgaben, nie für einen Namen |
| **Textdatei bearbeiten** | `FileView` (`apps/web/src/drive/FileView.tsx`, Drive, seit 13. 12. 2026, Codex-Review F18) | Nur Text- und Code-Dateien bis 2 MB: „Edit“ (Kappe Enter) im Kopf. Bearbeiten sieht aus wie die Anzeige: dieselbe Fläche `surface-raised`, Schrift `font-mono`/`code`, kein Rahmen, Fokusrahmen an der Fläche. Im Kopf „Cancel“ (Ghost, Esc) und „Save“ (`primary`, ⌘S/⌘↵). Esc mit Änderungen warnt einmal per Meldung, beim zweiten Mal verwirft es. Speichern ersetzt den Inhalt derselben Datei (wie `drive_write_text`) |
| **Ankreuzfeld** | `BasedCheck` (seit 11. 12. 2026) | Kästchen 16 mit Label `ui`, optional Beschreibung `description`; die Zeile ist `md` hoch und ganz anklickbar. Für mehrere unabhängige Angaben in einer Liste (Mitglieder eines Squads) und für eine Angabe, die erst mit dem Formular gilt („Use on all my devices“, `connections/ShareCheck.tsx`: immer die letzte Zeile vor den Knöpfen). „An/aus“ einer Einstellung bleibt der Schalter |
| **Bereich in der Leiste** | `.workspace-nav .rail-btn` (`apps/web/src/components/Sidebar.tsx`, seit 22. 12. 2026) | Eine Zeile je Bereich: Höhe `md`, Radius `radius-md`, Icon 18, Name `ui`/500. Überfahren `surface-raised`, der offene Bereich `selected`, Name 600, Icon gefüllt in `accent`. Unterseiten stehen seit 24. 12. 2026 nicht mehr darunter, sondern in der Spalte des Bereichs. „More“ öffnet die selteneren Bereiche als `BasedMenu`; der offene davon steht auf dem Platz von „More“ (`.rail-more-open`), „More“ daneben als Symbol. Eingeklappt: `.rail` mit Icon-Knöpfen 40 und Tooltip, auf Wunsch mit Namen (Einstellungen → Sidebar) |
| **Stand** | `StatusCircle`, `circleOf` (`packages/ui/src/StatusCircle.tsx`, seit 22. 12. 2026) | Kreis 18 (14 bis 16 in dichten Fußzeilen): `open`, `running`, `needs`, `done`, `failed`, `stopped`. `circleOf(status)` übersetzt den Stand eines Laufs, Plans oder Agenten. Für Hilfsmittel unsichtbar; das Wort steht daneben. Keine Bewegung |
| **Priorität** | `PriorityIcon`, `priorityOf` (`packages/ui/src/PriorityIcon.tsx`, seit 22. 12. 2026) | 16, in `ink`, leere Balken in `ring`: `low`, `medium`, `high`, `urgent`. Immer mit dem Wort daneben. In Datenbanken gilt es für das Feld „Priority“ mit diesen vier Namen; andere Optionen behalten die neutrale Marke. |
| **Fortschritt** | `ProgressCircle` (ebd.) | Ring 20 mit Bogen in `ink` auf `selected`; `part` von 0 bis 1. Daneben steht „1 of 4“ |
| **Leistenzeile** | `BasedNavRow` (seit 11. 12. 2026) | Zeile in der Spalte eines Bereichs (`AreaSidebar`, `AreaSection` aus `apps/web/src/shell/areaSidebar.tsx`): Höhe `md`, Radius `radius-md`, Icon 16 in `muted`, Name gekürzt, rechts eine Zahl in `meta`. Überfahren `surface-raised`; die gewählte Zeile `selected`, Name 600, mit `aria-current`. Abschnittsüberschrift in `meta`/`muted`. Nur für Ziele und Filter eines Bereichs (Ordner, Kalender, Ansichten), nie für Aktionen mit Folgen. Seit 22. 12. 2026 kann eine Zeile Ziel beim Ziehen sein (`drop`, Mail in einen Ordner): solange etwas Passendes darüber schwebt, trägt sie die Fläche der gewählten Zeile (`data-drop`), sonst ändert sich nichts. Seit 26. 12. 2026: `expanded` und `end` (Winkel) für die eine Zeile „More“ / „Less“, die seltene Orte darunter aufklappt; sie bleibt offen, solange man an einem davon ist, und merkt sich die Wahl je Gerät. |
| **Spalte des Bereichs (Regel)** | `AreaSidebar`, `AreaColumn` (`apps/web/src/shell/areaSidebar.tsx`) | Seit 24. 12. 2026 steht nichts vom Bereich in der Hauptleiste. Orte des Bereichs (`sub`) und Listen, die nur dort Sinn ergeben (Kalender, Ordner, Chats; `children`), stehen in einer Spalte zwischen Leiste und Inhalt: Fläche `bg`, rechts eine Haarlinie, Zeilen `BasedNavRow`, Abschnitte mit Überschrift in `meta`. Seit 26. 12. 2026 steht oben der Name des Bereichs (`AreaName`, Höhe und Grundlinie wie der Kopf des Inhalts); der Pfad daneben nennt den Bereich dann nicht noch einmal. Seit 1. 1. 2027 steht im Kopf des Inhalts, was offen ist (`AreaPlace`): die gewählte Zeile der Spalte („Task list“, „Inbox“, „Pages“), im Kalender der Zeitraum. Der Screen wiederholt diesen Namen nicht; neben ihm stehen nur Anzahl und Filter. Tägliche Orte stehen oben, seltene unter „More“, eine Haarlinie trennt Orte und Liste. Je Spalte ist höchstens eine Zeile gefüllt: ist in der Liste etwas offen, wird der Ort darüber nur fett. Ein Ort steht immer an derselben Stelle, egal was darunter erscheint. Ohne beides gibt es die Spalte nicht. Unter 1120 px Fensterbreite und bei eingeklappter Leiste (⌘\) fehlt sie, dann steht dieselbe Auswahl als Umschalter im Kopf des Bereichs. Einstellungen ersetzen die Leiste weiter durch ihre Seitenliste mit „Back“ (wie Linear und Notion) |
| **Chatliste** | `ChatHistoryList` (`apps/web/src/chat/ChatView.tsx`, seit 26. 12. 2026) | Eine Zeile je Chat, Höhe und Einzug wie `BasedNavRow`, unter „Pinned“, „Today“, „Yesterday“, „Last 7 days“, „Earlier“ statt einer Zeit je Zeile. Eine zweite Zeile gibt es nur bei „Needs approval“ und „Working…“. „…“ liegt über dem Zeilenende und kommt beim Überfahren, mit dem Fokus und mit offenem Menü (ohne Maus immer). Die Suche ist ein Zeichen in der ersten Überschrift; das Feld kommt nach dem Klick, Escape schließt es |
| **Ruhendes Zeilenwerkzeug** | `BasedRestingTool` (seit 25. 12. 2026) | Steht in Tabellen- und Listenzeilen für `BasedIconButton size="sm"`, bis der Zeiger oder der Tabulator das Werkzeug erreicht: gleich groß, gleicher Name, gleiche Wirkung, nur ohne Tooltip. Nur dort, wo beim Rollen viele Zeilen je Bild entstehen. |
| **Formatleiste im Schreibfeld** | `RichBody` (`apps/web/src/mail/RichBody.tsx`, seit 22. 12. 2026) | Mail-Schreibfeld mit Formatierung: eine Reihe `BasedIconButton` (Icon 16, `aria-pressed` zeigt, was an der Einfügemarke gilt) über einer Haarlinie, darunter das Feld ohne Rahmen wie `BasedTextArea`. Dieselben Zeichen wie in der Formatleiste des Editors. Die Adresse eines Links steht in einer Zeile unter der Leiste (`BasedField` + ein Knopf), kein Popover. Listen mit Punkt oder Zahl, Zitat mit Haarlinie links in `muted`, Links in `accent` unterstrichen. Größe und Farbe sind zwei `BasedMenu` mit Icon in derselben Reihe, Farben sind die hellen Werte der Tokens `block-*-text` (so kommen sie beim Empfänger an); ein Bild steht mit `radius-sm` im Text, ein Problem damit als eine Zeile unter der Leiste (seit 25. 12. 2026). |
| **Kennzahl-Kachel** | `.team-tile` (Team → Analytics, seit 11. 12. 2026) | Fläche `surface-raised`, Radius `radius-xl`, Innenabstand `space-3`; oben das Label in `meta`, darunter der Wert in `section`. Keine Farbe, kein Rahmen, nicht anklickbar. Höchstens sechs nebeneinander, sie brechen als Raster um |
| **Balken je Tag** | `.home-brief-week` (Startseite, in der Vorschau-Spalte auf `bg`), `.team-chart` (Team → Analytics) | Spur `surface-raised`, Balken `muted`, heute `ink`; Radius `radius-xs`; darunter das Datum in `meta`. Als Bild beschriftet (`role="img"` mit allen Werten im Namen). Keine Achsen, keine Farben je Reihe |
| **Zahlentabelle** | `.team-table` (Team → Analytics) | Nur für wenige Zeilen reiner Zahlen (je Agent, je Modell): Kopf in `meta`/`muted`, Zahlen rechtsbündig, jede zweite Zeile `surface-raised`, keine Linien. Alles mit eigener Bedienung bleibt Liste oder Datenbank-Tabelle |
| **Präsenz** | `PresenceDot` in `apps/web/src/team/TeamScreen.tsx` (Agents, seit 11. 12. 2026) | `StatusCircle` 16 an der unteren rechten Ecke der Agenten-Kachel auf einem Grund in `bg`. Nie allein: daneben steht immer der Zustand als Text („Working · 3 min · Titel“). Nicht anklickbar, keine Bewegung |
| **Plan-Graph** | `.plan-graph` in `apps/web/src/team/PlansView.tsx` (Agents → Plans, seit 11. 12. 2026) | Zeigt, wie Agenten zusammenarbeiten. Oben die Pläne als Auswahlliste (`listbox`, Zeile `md`, wie die Listenzeile Home: Kreis, Name `ui`, Stand in `description` „Running · 3 of 7 done · €0.42 of €5.00“, „n needs you“ in `accent`). Darunter auf `surface-soft` (Radius `radius-xl`) der Graph: Spalten = Wellen mit Kopf „Wave N“ in `label` und „erledigt · €“ in `meta`; Kacheln 208 × 76 auf `bg` mit `shadow-control`, Radius `radius-lg`: Titel `ui`/500, Agent und Rolle `description`, unten Kreis + Stand in `meta`, Kosten rechts. Wartend/Entwurf: Fläche `surface-raised` ohne Schatten; fehlgeschlagen und blockiert: 8 % `danger` in der Fläche und der Stand in `danger` mit Grund („Blocked · Outline failed“). Pfeile (SVG, Strich 1,5) vom rechten zum linken Rand: Vorgänger fertig `ink-2`, offen gestrichelt `muted`, fehlgeschlagen `danger`. Die ganze Kachel ist der Link zum Lauf; der Graph ist ein Tab-Stopp, H/J/K/L und die Pfeile wandern, Esc zurück in die Liste. Aktionen des Plans als Buttons mit Tastenkappe: „Start“ (`primary`, ⌘↵), „Cancel plan“ (`danger`, ⇧⌫, mit Rückfrage), „Retry“ (⇧R), „Set budget“ (B), „Delete plan“ (`danger`, ⌘⌫, mit Rückfrage; nur Entwurf oder Plan ohne laufende Arbeit). Jede Taste hat genau eine sichtbare Kappe. „New plan“ (N, `secondary`, weil „Start“ die primäre Aktion ist) im Kopf des Bereichs öffnet den Dialog: Vorlage als Umschalter mit Name, Schrittzahl und Beschreibung darunter, Ziel (Pflicht), Name (sonst aus dem Ziel), Budget €, Projekt; ⌘↵ legt den Entwurf an und wählt ihn. Budget-Hinweis unter dem Kopf (seit 11. 12. 2026): Fläche `surface-raised`, Radius `radius-lg`, Zeile `md`; aufgebraucht 8 % `danger` in der Fläche, Kreis `needs`, „Budget used up – N steps wait“ und „Raise budget“ (`secondary`, B; „Set budget“ entfällt dann), wartende Kacheln „Waits for budget“; ab 80 % Kreis `open` und „The next steps run on the low model.“ Hat der Plan ein Projekt, steht darunter eine Zeile in `meta`: „Project X · Context: Seite, Seite“, nur zum Lesen. Die Tastenleiste zeigt höchstens sechs Tasten: in der Liste J/K, Enter, die eine Taste des Stands, B, N, 1–5; im Graphen H/L, J/K, Enter, Esc. Zu breit: der Graph rollt in seiner Fläche, nie die Seite |
| **Balken je Agent (7 Tage)** | `.team-spark` (Agents) | Sieben Balken von 6 px Breite, Höhe `space-5`, gemessen am eigenen Höchstwert des Agenten; unten `muted` (erledigt und Übriges), oben `danger` (fehlgeschlagen); Tage ohne Lauf als flacher Strich. Als Bild beschriftet („Last 7 days: 4 runs, 1 failed“), nicht anklickbar |
| **Verlauf mit Umschaltern** | `.team-chart` mit `BasedSwitcher` „Period“ und „Chart shows“ (Agents → Analytics; Tasten T und M) | Wie „Balken je Tag“; ab 31 Tagen ein Balken je Woche. Bei „Runs“ liegt der fehlgeschlagene Anteil oben im Balken in `danger`, sonst keine Farbe |
| **Rangbalken** | `.team-rank-bar` in der Zahlentabelle (Agents → Analytics) | Spur `surface-soft`, Balken `ink`, Höhe `space-2`, Pille; Länge = Anteil am größten Wert der gewählten Größe, die Zeilen sind danach sortiert |
| **Anteilsbalken** | `.team-mix` (Agents → Analytics, „Why runs failed“) | Ein Balken, Teile in `ink` mit abnehmender Deckkraft (keine Farben je Reihe), darunter die Legende in `meta` mit Anzahl. Als Bild beschriftet |
| **Aktivitätskalender** | `.team-heat` (Agents → Analytics) | 26 Wochen als Spalten ab Montag, Zellen `space-3` mit `radius-xs`; leer `surface-raised`, vier Stufen `ink` (25/50/75/100 %), gemessen am stärksten Tag. Als Bild beschriftet, Tag und Anzahl im Tooltip. Nicht anklickbar |
| **Gerät verbinden** | `AddDevice` (`apps/web/src/desktop/AddDevice.tsx`, Sync & server, seit 26. 12. 2026) | Ein Klick auf „Add device“ zeigt auf der Seite (kein Fenster) links den QR-Code, daneben Adresse und kurzen Code (Mono, `heading`), „Copy link“, „Cancel“ und die Restzeit in `meta`. Danach drei Zahlen als `BasedButton` `lg` nebeneinander und „None of these“ (`ghost`). Keine Zahl ist hervorgehoben oder vorausgewählt, der Fokus steht auf der Gruppe |
| **Freigabe** | `BasedApproval` (`packages/ui/src/astryx/approval.tsx`; Chat, Lauf-Seite, Aufträge) | Keine eigene Fläche. Kreis `needs`, ein Satz „X wants to …“, dann von links nach rechts Deny (`secondary`, D), Always allow (`secondary`, Shift+Y, wo es eine Regel gibt) und Allow (`primary`, Y, ganz rechts; A heißt überall „zuweisen“; überall dieselben Wörter: „Allow“, „Always allow“, „Deny“, auch auf Home und im Squad-Bild). Nur die älteste offene Freigabe auf dem Bildschirm trägt die Tasten und nimmt sie an; in Eingabefeldern, Menüs und Dialogen gelten sie nicht. Nach einer Antwort per Taste gilt eine Sekunde lang keine weitere, damit ein doppeltes Y nicht die nächste Freigabe trifft. Solange `checked` falsch ist (eine Mail, deren Empfänger noch geprüft werden), sind Allow und Always allow gesperrt und werden erst 500 ms nach der Prüfung frei; Deny geht immer. Das gilt überall, wo Allow steht (`ApprovalRequest`: Home, Tasks, Lauf-Seite; dazu Chat, Squad-Bild und „Allow once“ im Eingang). Die Zeile unter „Needs you“ zeigt keine Empfänger, dort steht für eine Mail „Review“ statt Deny und Allow. Mit `action` steht statt Deny und Allow ein anderer Knopf, dann ohne Tasten. Nach der Antwort steht ein Beleg („Allowed“, `muted`), solange der Aufrufer die Freigabe zeigt. In einer Tool-Karte liegt sie flach (ohne eigene Fläche). Home behält seine Vorschau-Knöpfe mit denselben Tasten |
| **Abo-Verbrauch** | `.team-usage` (Agents → Runtimes, Zeilen „Claude plan“ und „ChatGPT“), `.team-usage-warning` (oben im Bereich Agents; seit 12. 12. 2026, Vorbild Orca) | Je Fenster eine Zeile: Name in `meta` („5 hours“, „Week“, „Week (Fable)“), Balken wie **Rangbalken** (Spur `surface-soft`, Balken `ink`), Wert und Rücksetzung in `meta` („84 % · resets 14:00“); ab 80 % Balken und Wert in `danger`. Als Bild beschriftet („5 hours: 84 % used, resets 14:00“). Ohne Werte der Satz des Servers in `meta`. Ab 80 % steht oben im Bereich eine `team-note` mit Punkt in `danger`, dem Satz („Claude plan: 84 % of the 5-hour limit used · resets 14:00“) und „See usage“ (`ghost`, öffnet Runtimes) |
| **Läufe als Datenbank** | `RunsDatabase` (`apps/web/src/team/RunsDatabase.tsx`, Agents → Runs, Taste 7, seit 24. 12. 2026; ersetzt das eigene Lauf-Board vom 11. 12.) | Die Läufe der Agenten sind eine gewöhnliche Datenbank „Runs“ (`ensureWorkspaceRuns`, `props.tracker: "runs"`): jeder Lauf eine Zeile und Seite, das Ergebnis ist der Seiteninhalt. Der Reiter zeigt sie über `slots.DatabaseView` wie jede Datenbank, ohne eigene Bausteine: Ansicht „Board“ nach Status (Queued · Needs you · Working · Done · Failed · Stopped, leere Spalten ausgeblendet, Karte mit Titel, Agent, Summary) und Tabelle „All runs“. Suche, Filter, Sortierung, Gruppierung und Tasten kommen aus `packages/database-ui`. Zeilen legt nur ein Lauf an, und seine Felder (Status, Agent, Started …) lassen sich nicht von Hand setzen: kein „New“, kein „Duplicate“, kein Ziehen zwischen den Spalten (`logic/appRows.ts`, seit 26. 12. 2026); eigene Felder, Name und Ansichten bleiben frei. Auf der Zeilenseite steht unter dem Inhalt der Abschnitt „Run“ (`RunRow`, siehe „Ergebnis eines Laufs“). Liegt die Datenbank im Papierkorb: `BasedEmpty` mit „Restore“ |
| **Issues-Board** | `IssuesBoard` (`apps/web/src/tasks/IssuesBoard.tsx`, Tasks → GitHub issues, seit 22. 12. 2026; Aufbau nach Multicas Board, eigener Code) | Dieselben Spalten und Karten wie das Lauf-Board, fünf nebeneinander: New · Needs you · Working · Review · Closed (Closed die neuesten 30); unter der Mindestbreite rollt das Board seitlich, nie die Seite. Karte: `#Nummer` (`meta`; ab zwei Repositories mit Namen), Titel zwei Zeilen, Ergebnis oder Fehler zwei Zeilen, Fuß nur, was die Spalte nicht schon sagt („for 12 min“, „Failed 6 min ago“), Agent als Bild rechts. Eine Zeile darüber: Suche, Repository (ab zwei), rechts für die gewählte Karte „Assign“ (A, Menü) und „Open on GitHub“ (O). Enter öffnet das Seitenblatt mit ganzem Ergebnis, „Open run“ und dem Schließen auf GitHub. Der Eintrag in der Leiste steht nur da, wenn es Issues gibt |
| **Datumszelle** | `DateEditor` (`packages/database-ui/src/cells/CellEditor.tsx`) mit `DateCalendar` (`@based/ui/native`, seit 22. 12. 2026) | Das Monatsblatt steht fest im Popover unter dem Feld, kein zweites Aufklappen. Der Fokus bleibt im Feld: tippen, ↑/↓ Woche, ⌥←/→ Tag, Bild↑/↓ Monat, Enter nimmt den Tag und schließt. Mit Endtag setzt der Kalender das Feld, in dem man zuletzt war. Wochenbeginn aus Settings → Language & region, auch in allen anderen Based-Kalendern |
| **Checkliste** | `FirstDays` (`apps/web/src/home/FirstDaysList.tsx`, seit 27. 12. 2026; aus, bis der Build mit `BASED_FIRST_DAYS=on` sie einschaltet) | Ein kurzer Weg in wenigen Schritten, nur am Rechner: auf Home unter „Needs you“, ohne KI über dem Titel der Startseite. Abschnitt ohne Karte: `heading`, rechts „1 of 4 done“ in `meta` und „Hide“ (`ghost`, mit Undo). Je Schritt eine Zeile mit Linie `line`, Abstand `space-3`: Kreis (`StatusCircle`, `open` oder `done`), Titel `ui` kräftig (getan: `muted`, normal), ein Satz `description`. Nur ein Schritt, der jetzt geht, trägt eine Bedienung: Feld mit „Add“ unter dem Text oder Knöpfe rechts (`secondary`, daneben höchstens ein `ghost`), in schmalen Spalten (≤ 28rem) unter dem Text. Ein Schritt für später nennt rechts in `meta` den Tag statt eines gesperrten Knopfs. Kein Blau, kein Balken, keine Figur. Nach einer Antwort geht der Fokus zum nächsten Schritt. Ist alles getan, steht „All done“ und „Close“ da, beim nächsten Besuch nichts mehr |
| **Nachfrage am Lauf** | `.agent-follow-up` (Lauf-Seite `apps/web/src/home/AgentDetail.tsx`, unter dem Ergebnis, seit 11. 12. 2026; Vorbild Orca) | Nur bei beendeten Läufen von Agenten und Routinen: Abschnitt mit Überschrift „Follow up“, ein Satz in `description` (fertig: „Give the agent a next step …“, gescheitert: „Tell the agent what to do differently …“), `BasedTextArea` „Next step“ (3 Zeilen) und „Send follow-up“ (`primary`, ⌘↵). Legt einen neuen Lauf desselben Agenten bzw. Squads an (`parentID` = dieser Lauf, Auftrag mit früherer Aufgabe und Ergebnis) und öffnet ihn. „Retry“ im Kopf gilt für jeden gescheiterten oder gestoppten Lauf, den der Runner startet. Seit 12. 12.: Tastenleiste `agent-keys` unter den Knöpfen (A / D Freigabe, R Retry, ⇧⌫ Stop, F Nachfrage, Esc zurück); Brotkrumen und Esc führen auf Agents → Runs (`#team-runs`), bei Läufen aus Home nach Home. Jeder Reiter im Bereich Agents steht in der Adresse (`#team-<reiter>`) und ist ein eigener Schritt für Zurück (seit 25. 12. 2026) |
| **Ergebnis eines Laufs** | `RunResultPage` (`apps/web/src/home/RunResultPage.tsx`) und die Zeile der Datenbank „Runs“ (`team/RunRow.tsx`), seit 24. 12. 2026 | Das Ergebnis ist der Inhalt einer gewöhnlichen Seite im Editor (formatiert, zu bearbeiten, zu kommentieren); darunter der Abschnitt „Run“ mit `StatusCircle` und Wort, Freigabe (`BasedApproval`), Knöpfen `secondary`/`ghost` und der Nachfrage (`BasedTextArea`, ein `primary`). Die Notiz je Zeile (`ResultReview`, 11. 12. 2026) gibt es nicht mehr. **Ein Lauf öffnet überall als seine Seite:** die Adresse `#agent-<id>` (Home, Eingang, Plans, Agents, Routinen, Projekte, Chat) führt über `team/RunRoute.tsx` auf die Zeilenseite. Das ganze Protokoll (Zeitachse, Bahnen, Prüfung von GitHub und Antworten) bleibt unter `#agentlog-<id>`, erreichbar über den `ghost`-Knopf „Full log“ im Abschnitt „Run“; nur „Watch“ bei einem laufenden Lauf öffnet es direkt. Zwischen Seitentext und Abschnitt „Run“ steht kein leerer Schreibraum (Ende des Editors `--space-6`, `tasks.css`, gilt für jede Zeilenseite mit Aktivität). |
| **Squad-Bild** | `SquadMap` (`apps/web/src/team/SquadMap.tsx`, Agents → Squads) | Ohne eigene Fläche (seit 22. 12. 2026). Leitung oben, Mitglieder in einer Reihe darunter, verbunden wie ein Organigramm mit 1-px-Linien `line`; eine gerade laufende Übergabe in `ink`. Über jedem Mitglied die Zahl der Übergaben der letzten sieben Tage in `meta`. Karten weiß mit 1-px-Kante, 18rem breit: Kreis, Name, Zustand mit Laufzeit in `meta`, darunter die Aufgabe über die ganze Breite in höchstens zwei Zeilen; anklickbar nur, wenn es einen Lauf zu öffnen gibt. Zeigt Agenten, keine Läufe. Seit 25. 12. 2026 zum Anfassen (`SquadsBoard`): Karten lassen sich ziehen, „Add agent“ steht rechts am Namen des Squads, darüber liegen alle Agenten als Marken (`.seat-chip`, `md`) |
| **Agent ziehen** | `useSeatDrag` (`apps/web/src/team/seatDrag.tsx`), Karten `.seat-card` in `SquadEditor` und `SquadMap` (seit 25. 12. 2026) | Elijá: „grafisch herumschieben“. Karte weiß mit 1-px-Kante, `radius-lg`: Zeichen, Name, darunter Rolle in höchstens zwei Zeilen, rechts ⋯. Ab 5 px Bewegung hängt eine kleine Karte mit `shadow-float` am Zeiger, der Platz bleibt mit 40 % stehen. Ziel: Linie `ink-2` vor oder hinter der Karte, Leitung und leere Reihe als Fläche `selected`. Auf die Leitung = übernimmt sie, in die Liste der Agenten = aus dem Squad heraus. Esc bricht ab, am Rand rollt die Seite mit. Alles steht auch im Menü der Karte („Make lead“, „Move left“, „Move right“, „Remove from squad“); mit dem Finger gilt nur das Menü. Im Editor ist es ein Entwurf bis „Save“, auf der Squads-Seite gilt es sofort, mit „Undo“ |
| **Squad-Vorschläge** | `SquadSuggestions`, `suggestAgents`, `suggestSquads` (`apps/web/src/team/`, seit 25. 12. 2026) | Fertige Squads als Zeilen (`BasedListRow`) mit „Review“ und „Create“: zuerst laufende Projekte ohne Squad, dann Vorlagen. Im Editor passende Agenten aus Name und Beschreibung, ohne Modell. „Draft with AI“ nur mit eingerichtetem Modell; das Ergebnis ist immer nur ein Entwurf, „Undo draft“ nimmt ihn zurück |
| **Agent an der Aufgabe** | `AgentBadges` (`apps/web/src/tasks/AgentBadges.tsx`, Board-Karten und Listenzeilen im Tracker) | Pille `radius-pill` auf `surface-soft`, Schrift `meta`: Kreis 14, Name des Agenten oder Squads (fett, kürzt bis 60 %), Zustand in `muted` („Working · 3 min“, „Queued“; „Needs you“ in `accent`, „Failed“ in `danger`). Nur solange der neueste Lauf der Aufgabe offen oder fehlgeschlagen ist. Ein Link: öffnet den Lauf |
| **Verlauf einer Aufgabe** | `TaskActivity` (`apps/web/src/tasks/TaskActivity.tsx`, Steckplatz `RowActivity` unter dem Text einer Tracker-Zeile, Peek und ganze Seite) | Über einer 1-px-Linie `line` die Überschrift „Activity“; Kommentare mit Initiale (Mensch `surface-soft`, Agent `marker-sky`), Name fett, Zeit in `meta`, Text mit Umbruch; Läufe als eine Zeile in `meta` mit Präsenzpunkt und „Open“. Darunter `BasedTextArea` „Comment“ und Knopf „Comment“ mit Kappe `Mod+Enter`. @Name gibt dem Agenten einen Lauf, seine Antwort wird ein Kommentar |
| **Kommentar an einer Textstelle** | `CommentMark` (`packages/editor/src/blocks/comments.tsx`) und `PageDiscussion` | Stelle wie mit Textmarker (`marker`, 45 %) und unterstrichen, am Ende der Zeile ein Geisterknopf mit Sprechblase und Zahl der Kommentare. Anlegen: Text markieren, „Comment“ in der Formatleiste oder ⌘⇧M; wer nur liest, bekommt eine Leiste nur mit „Comment“. Im Fenster steht das Zitat mit einer Linie `marker-strong` davor und „Show in text“ |
| **Runtime-Zeile** | `RuntimesView` (`apps/web/src/team/RuntimesView.tsx`, Agents → Runtimes) | Listenzeile wie ein Agent: Kachel mit Symbol und Präsenzpunkt (bereit = `agent`), Name fett, darunter Ort · Zustand · Modelle in `desc`, darunter Agenten und Läufe der letzten sieben Tage in `meta`. „Set up“ (ghost) nur, solange sie nicht bereit ist |
| **Workflow-Dialog** | `WorkflowDialog` (`apps/web/src/tasks/WorkflowDialog.tsx`, Tasks → „Workflow“, Taste W) | `BasedDialog` mit einem Abschnitt je Status (Legende in `meta`, Trennlinie `line`): `BasedPicker` „Handled by“; ist jemand gewählt, darunter `BasedField` „Instructions“ und `BasedPicker` „Then move to“. Knopf im Kopf rechts neben dem Umschalter, ghost mit Kappe W |
| **Lauf-Zeitachse** | `RunLanesView` (`apps/web/src/home/RunLanes.tsx`, Lauf-Seite) | Fläche `surface-soft`, zwei Bahnen „Model“ und „Tools“ (Spur `surface-raised`, Höhe `space-4`) auf echter Uhr, Beschriftung in `meta`; Modell `muted`, Werkzeug `ink`, gescheitert `danger`, laufend Marker. Darunter die Schritte: Uhrzeit, Punkt, Name fett mit Kurzinhalt, Dauer rechts; ab fünf Schritten ein Filterfeld. Ein Werkzeug-Balken springt zu seinem Schritt |
| **Listenzeile** | `BasedListRow` (`packages/ui/src/astryx/listrow.tsx`, seit 14. 12. 2026) | **Eine** Zeilenform (`lines={2}`: zweite Angabe unter dem Titel, Zeichen 24; nur im Eingang) für die Listen der App: Home, Inbox (Notifications), Agents (Agenten, Squads, Recent tasks). Zeile `md` (32), Radius `radius-md`, keine Fläche in Ruhe; überfahren `surface-raised`, gewählt `selected`. Links Punkt 8 (`accent` = ungelesen; Titel dann 600) und Icon 16 in `muted` (`ink`: wartet auf den Nutzer, `danger`: gescheitert), Titel `ui` gekürzt mit Tooltip, dahinter auf derselben Zeile die zweite Angabe in `description` (hat sie keine 5rem Platz, fällt sie ganz weg statt „W…“, Klasse `.based-fit`, seit 24. 12. 2026), rechts Zusatz (Verlauf, Präsenz, „+2“) und die Zeit in `meta` mit festen Ziffern (überfällig fett in `ink`). Aktionen: Icon-Knöpfe oder `ghost` rechts; sie blenden beim Überfahren, mit Fokus und in der gewählten Zeile an der Stelle der Zeit ein (120 ms, nehmen keinen Platz), auf Touch immer; Listen mit wenigen, wichtigen Aktionen (Agenten, Squads) zeigen sie immer. Keine Karten, keine Kachel 40, keine zweite Textzeile in Listen; der ganze Text steht in der Vorschau |
| **Video, das hier nicht spielt** | `EmbedFrame` (`packages/editor/src/ui/EmbedFrame.tsx`, seit 26. 12. 2026) | Eine YouTube-Einbettung, die einen Fehler meldet oder in der iPhone-App steht, zeigt nie die Fehlertafel des Anbieters: Vorschaubild in Größe und Kante des Players, in der Mitte „Watch on YouTube“ (`ui`, Höhe `md`, Fläche `bg`, überfahren `surface-raised`) mit gefülltem Abspielzeichen; ohne Netz dieselbe Fläche in `surface-soft`. Das Ganze ist der Link zum Video. Die Zeile darunter bleibt. Andere Anbieter werden in der iPhone-App zur Link-Karte |
| **Text eines Agenten** | `AgentText`, `AgentQuestion` (`apps/web/src/components/AgentText.tsx`, seit 25. 12. 2026) | Alles, was ein Agent geschrieben hat, steht formatiert da, nie als rohes Markdown: Ergebnis, Grund eines Scheiterns, Antwort, Kommentar. Größe und Farbe der Stelle, Aufbau wie eine Antwort im Chat, keine eigene Fläche. In einer Zeile (Liste, Karte, Verlauf) steht stattdessen ein lesbarer Satz (`resultLine`), das Ergebnis eines gelungenen Laufs ist seine Seite (`RunResultPage`). Dasselbe Ergebnis steht auf einem Bildschirm nur einmal; der Verlauf nennt Zeit und Dauer |
| **Vorschau eines Artefakts** | `.artifact-stage` (`apps/web/src/chat/ArtifactPreview.tsx`, seit 26. 12. 2026) | Die Seite bekommt die ganze Fläche; „Remember app state“ steht im Menü, nicht darunter. Steht sie nach 300 ms noch nicht: „Loading preview…“ in `description`, mittig. Ist nichts zu sehen, steht statt der Seite `BasedEmpty` ohne Zeichen: was los ist, warum, und „Ask to fix“ (stehen geblieben: „Try again“). Fehlt nur ein Teil, steht der Satz als eine Zeile darunter |
| **Listenzeile Home** | `.home-row` in `.home-list` (Startseite, seit 11. 12. 2026; seit 14. 12. eine **Listenzeile**) | Zeile `md`, Radius `radius-md`, keine Fläche in Ruhe; überfahren `surface-raised`, gewählt `selected`. Links Icon 16 in `muted` (wartet etwas auf den Nutzer: `ink`), Titel `ui` in `ink` (gekürzt, Tooltip), Herkunft `description`, rechts die Zeit in `meta` mit festen Ziffern (überfällig fett in `ink`). Fertiges trägt statt der Herkunft sein Ergebnis als einen lesbaren Satz ohne Markdown-Zeichen (`resultLine`, seit 25. 12. 2026); in der schmalen Agenda steht er unter dem Titel. Gruppenüberschrift `meta` mit Anzahl, bleibt beim Rollen oben stehen. Die Liste ist **ein** Tab-Stopp (`listbox`); den Fokusrahmen trägt die gewählte Zeile innen, die Liste nur ohne Auswahl. Klick wählt, Doppelklick oder Enter öffnet, „e“ erledigt. Seit 24. 12. 2026 stehen offene Kästchen aus Seiten bei den Aufgaben ohne Datum („No date“), keine eigene Gruppe mehr: höchstens acht aus den letzten 14 Tagen offen, der Rest ist die letzte Zeile der Gruppe („27 more to-dos in pages“, Pfeil nach unten; aufgeklappt „Show fewer to-dos“, Pfeil nach oben). Diese Zeile ist eine Zeile der Liste (J/K erreicht sie), Klick oder Enter klappt um, sie hat keine Vorschau und zählt nicht in der Anzahl |
| **Vorschau-Spalte** | `.home-side` (Startseite) | Fläche `surface-soft`, Radius `radius-xl`, Innenabstand `space-4`, rollt selbst. Kopf: Art in `meta`, rechts die Aktionen als Buttons `md` (Erledigen mit Tastenkappe „E“, „Open“, Schließen als Icon-Button mit Tooltip „Close preview (Esc)“); Titel `section`; darunter Aktionen des Eintrags und der Seiteninhalt auf `bg`, Radius `radius-lg`. Die Seite lässt sich dort bearbeiten und ihre Kästchen abhaken, wenn der Workspace schreibbar ist (seit 24. 12. 2026); ihre Gliederung hängt an der Seite, nie am Fenster. Mehrere Zeilen gewählt (X, ⇧Klick): statt der Vorschau steht an derselben Stelle „Selection“ in `meta`, „n selected“ in `section`, „Mark done“ (E) und „Clear“ (Esc); gewählte Zeilen tragen die Fläche `accent-soft`, keinen Rahmen. Ohne Auswahl: Composer unten, darüber Satz, Woche, Notizen |
| **Terminzeile** | `.home-agenda-row` (Startseite → Calendar) | Uhrzeit in `data`, Titel in `ink` (gekürzt), Ort und Kalender in `meta`; Vergangenes in `muted`. Fläche `surface-soft`, Radius `radius-xl`. Nicht anklickbar |
| **Verbindungszeile** | `.conn-row` (Connections, seit 11. 12. 2026) | Listenzeile auf `surface-raised` (`.group`/`.row`): Kachel 40 mit Icon 20, Name in `label` (gekürzt, ganz im Tooltip), darunter Ziel und Stand in `description`. Rechts der Zustand: Punkt 8 + Wort in `description` – `synced` „Connected“, `muted` „Paused“, `danger` „Not connected“; die Farbe steht nie ohne das Wort. Braucht die Verbindung einen Blick, steht daneben ein sekundärer Button („Reconnect“). Alles Weitere im Menü „Manage“ (Ghost), Entfernen abgesetzt und mit Rückfrage. Im schmalen Fenster rutschen Zustand und Bedienung gemeinsam unter den Namen, rechtsbündig. Hinzufügen: dieselbe Zeile mit „Connect“ (sekundär), das Formular öffnet als Dialog |
| **Eingangszeile** | `.inbox-row` (Notifications, seit 11. 12. 2026; seit 14. 12. eine **Listenzeile**) | Seit 1. 1. 2027: Gescheiterte Läufe mit demselben Grund sind eine Zeile („N tasks failed“), die Aufgaben und „Retry all“ stehen in der Vorschau. Die zweite Angabe nennt nur einen anderen als den Hauptagenten, der Kopf zählt nicht. Seit 22. 12. 2026 nach Linear (Wunsch von Elijá), am Rechner und am Handy gleich: Zeile einer Auswahlliste (`listbox`), `BasedListRow` mit `lines={2}`. Punkt = ungelesen, links Anfangsbuchstabe des Agenten oder der Person (`BasedFaces`, 24), sonst Icon 16 der Art; hat die Meldung einen Stand (wartet auf dich, gescheitert, fällig), steht dort der Kreis (`inboxCircle`). Oben worum es geht (Titel `ui`, ungelesen 600), darunter was passiert ist in `description` („Writer finished · Three phases …“), rechts „+N“ (frühere Einträge aufklappen, `ghost`) und die Zeit in `meta`. Gewählt: nur die Fläche, kein Rahmen. In der Vorschau stehen alle Knöpfe in einer Reihe („Retry run“, „Open run“, „Mark done“); blau ist nur eine Entscheidung. „Mark done“ (Icon-Knopf) erscheint an der Stelle der Zeit. Ein Klick wählt, Doppelklick oder ↵ öffnet; den ganzen Text zeigt die Vorschau Ansichten im Umschalter: All, Needs you (mit Anzahl), Ideas, Suggestions (Tasten 1–4); unter All der Filter „Unread only“ und nach Art. Eine Freigabe steht mit A und D in der Vorschau (`RunApproval`) |
| **Datenbank am Handy** | `DatabaseView phone` (`packages/database-ui`, seit 22. 12. 2026) | Wunsch von Elijá: „datenbanken wie bei notion“. Eine ganzseitige Tabelle steht im Handy-Layout als Liste: Zeile mindestens 56 hoch, oben Icon und Name, darunter die ersten zwei Felder mit Wert, Haarlinie dazwischen; die ganze Zeile öffnet die Seite. Die Ansicht steht als `BasedButton` mit Pfeil links (`ViewPill`); ihr Menü zeigt alle Ansichten, „Show as table“ oder „Show as list“ (je Gerät gemerkt, die gemeinsame Ansicht ändert sich nicht) und „Add view“. „New“ am Ende der Liste schreibt Name für Name weiter, solange nichts filtert, sortiert oder gruppiert |
| **Vorschläge im Eingang** | `SuggestionQueue` (`apps/web/src/inbox/ForYouScreen.tsx`, Inbox → „Suggestions“, seit 13. 12. 2026, Codex-Review F21) | Letzte Wahl im Umschalter „Show“ (nur mit KI, Taste 4). Dieselben Zeilen `SuggestionRow` wie in For you (Liste „Today“), dieselben Tasten (J/K, ↵ öffnet den Vorschlag als Dialog, E, D, U) und dieselbe Meldung mit Undo; der Filter ist dabei ausgeblendet. Die Liste scrollt, die Tastenleiste bleibt darunter stehen |
| **Vorschlagszeile** | `.foryou-row` in `.group` (For you, seit 11. 12. 2026) | Zeile einer Gruppe wie in den Einstellungen: Icon-Kachel, Titel `ui` 600, eine Zeile `description`, rechts Wartezeit in `meta` und „Dismiss“ (Icon-Knopf). Die ganze Zeile öffnet den Dialog. Läuft: Kachel pulsiert (vorhandene Einblendung, keine neue). Erledigt oder verworfen: gedimmt, rechts „Undo“ |
| **Dateizeile** | `.drive-row` (Drive, seit 11. 12. 2026) | Liste auf einer Fläche `surface-raised`, Radius `radius-xl`; Zeile 44 hoch, Radius `radius-lg`. Spalten Name · (Location) · Kind · Size · Modified · Aktionen; Kopf in `label`, ein Klick sortiert. Links eine Kachel 32 mit dem Icon der Art (Ordner neutral, PDF `rose`, Text/Dokument `sky`, Bild/Tabelle `mint`, Medien `lilac`), Name in `ui` mit der Endung in `muted`, übrige Spalten `description`. Die ganze Namenszelle ist der Link. Überfahren `bg`, ausgewählt und Ziel beim Ziehen `selected`. Rechts Stern und „…“ als Icon-Knöpfe in `muted`. Schmal fallen erst „Kind“, dann alle Spalten außer Name weg |
| **PDF-Anzeige** | `PdfView` / `.drive-pdf` (Drive) | Leiste `md`: links „Page 3 of 12“ in `meta`, rechts Zoom (−, Wert in `meta`, +) und „Fit width“ als Ghost. Darunter ein Rollbereich auf `surface-raised`, Radius `radius-xl`; die Seiten sind weiße Blätter (auch im dunklen Modus) mit `shadow-control`. Text ist markierbar |
| **Untergruppe (Tabelle)** | `GroupHeader` mit `within` (`packages/database-ui/src/layouts/shared.tsx`, seit 1. 1. 2027) | Gruppenkopf eine Stufe (`control-sm`) tiefer, Name in normaler Stärke, Pfeil im Platz davor. Leere Untergruppen fallen weg. Der Name für Screenreader nennt beide („Collapse Design in In progress“). „New“ am Ende setzt beide Werte. Nur in Tabellen; Boards zeigen dieselbe Einstellung als Bahnen |
| **Unterzeile (Tabelle)** | `BasedRowToggle`, `.dbui-sub` (`packages/database-ui/src/layouts/Table.tsx`, seit 1. 1. 2027) | Je Ebene um `space-5` eingerückt, höchstens sechs Ebenen. Pfeil 14 in `muted` vor dem Namen, nur mit Unterzeilen; ohne sie bleibt sein Platz leer, damit Namen einer Ebene fluchten. Trefferfläche 32. ⌥→ zeigt die Unterzeilen, ⌥← verbirgt sie und geht dann zur Oberzeile. Für Screenreader ist die Tabelle dann `role="treegrid"` (`BasedTableGrid tree`): `aria-level` und `aria-expanded` stehen an der Zeile, Köpfe von Gruppen sind Ebene 1, Untergruppen Ebene 2. Nur in Tabellen; die Liste am Telefon und die iPhone-App bleiben flach |
| **Zeilenmenü (Datenbank)** | `RowMenu` (`packages/database-ui/src/layouts/shared.tsx`, Rechtsklick und „⋯“ in Tabelle, Liste, Board, Kalender, Zeitachse; Rechtsklick in der Tabelle seit 15. 12. 2026) | `BasedMenu`-Aussehen: „Open“, dann je Status- oder Auswahl-Feld (höchstens vier) eine Zeile mit Namen, aktuellem Wert in `meta` und Pfeil; sie öffnet im selben Menü die Werte als Pillen mit Häkchen und „‹ Feldname“ zurück. Ein Klick setzt den Wert (noch einmal: leert ihn) und schließt. Danach die Befehle aus dem Register (Connected…, Copy link …), Duplicate, abgesetzt Delete. Im offenen Zelleneditor bleibt das Textmenü |
| **Objektzeile** | `BasedLinkRow` (`packages/ui/src/astryx/linkrow.tsx`, seit 13. 12. 2026) | Eine Zeile, die ein Objekt öffnet oder auswählt: Icon 16 in `muted`, Name `ui` (gekürzt, ganz im Tooltip), rechts Art oder Stand in `meta`. Höhe `md`, Radius `radius-md`, überfahren `surface-raised`, gewählt (`selected`, als `option` mit `aria-selected`) `selected`. Optional eine Aktion rechts (Icon-Knopf, blendet beim Überfahren und mit Fokus ein). Für „Connected“, den Objekt-Wähler und die Aufgabenwahl in „Assign task“ – keine eigene Zeilenform. Seit 22. 12. 2026 auch als Kopf einer aufklappbaren Gruppe (`expanded`, trägt `aria-expanded`; Pfeil 16 als Icon, zu nach rechts gedreht): Meilensteine der Roadmap auf der Projektseite – Name, rechts „Tag · 3/5 · Stand“ in `meta`, daneben das Zeilenmenü (`BasedMenu`, Ghost); die Aufgaben stehen eingerückt als Objektzeilen darunter |
| **Verbindungen** | `Connected` (`apps/web/src/components/Connected.tsx`; Seiten, Aufgaben, Läufe, Projekte, Personen, Calls, Drive-Dateien; seit 13. 12. 2026 mit Bearbeiten) | `panel-box` „Connected“ mit Gruppen je Art (Überschrift `meta`), Zeilen als Objektzeile. Im Kopf „Link…“ (Ghost, ⌥⌘L) öffnet den Objekt-Wähler; von Hand verbundene Zeilen tragen „Unlink“ (Icon-Knopf). Verbinden und Lösen melden sich als Hinweis mit „Undo“. Leer: „Nothing linked yet …“ in `description` |
| **Objekt-Wähler** | `ObjectPicker` (`apps/web/src/components/ObjectPicker.tsx`, seit 13. 12. 2026) | `BasedDialog` mit Suchfeld (Fokus beim Öffnen) und darunter einer Auswahlliste aus Objektzeilen (Seiten und alles aus dem Objektverzeichnis, auch ältere Läufe). ↑/↓ wandern, Enter wählt; Aktion des Dialogs mit Kappe ↵ |
| **Plan-Schritte** | `PlanStepsDialog` (`apps/web/src/team/PlanDialogs.tsx`, Agents → Plans, Taste F2 an einem Entwurf, seit 13. 12. 2026) | `BasedDialog` (Formular 640) mit einem Abschnitt je Schritt (Trennlinie `line`): Titel, Agent (`BasedPicker`), Anweisungen (`BasedTextArea`), „Waits for“ als Ankreuzfelder der übrigen Schritte, „Remove step“ (Ghost). „Add step“ hängt einen Schritt an, der auf den vorigen wartet. ⌘↵ speichert. „New plan“ bietet zusätzlich die Vorlage „Your own steps“ |
| **Gespeicherte Suche in Mail** | `SavedSearch` (`apps/web/src/mail/SavedSearch.tsx`, seit 22. 12. 2026) | Zeile über der Liste: `description` und ein Knopf („Save search“ `secondary`, „Edit“ `ghost`). Anlegen und Ändern an derselben Stelle zwischen zwei Haarlinien: zwei Felder, `BasedPicker` „New mail: …“, zwei Häkchen, Knöpfe rechts, „Delete“ links |
| **Einladung in einer Mail** | `InviteNote` (`apps/web/src/mail/Invite.tsx`, seit 22. 12. 2026) | Zwischen zwei Haarlinien über dem Text der Nachricht, keine Kachel: Titel in `label`, Zeit in Textgröße, darunter Ort, Einladender und Stand in `description`. Darunter „Accept“ (`primary`), „Maybe“ und „Decline“ (`secondary`); nach der Antwort nur noch `ghost`-Knöpfe („Change answer“, „Show in calendar“) |
| **Mehrfachauswahl Datenbank** | `SelectionBar` (`packages/database-ui/src/layouts/Table.tsx`), `useRowPick` (`layouts/rowPick.tsx`), seit 25. 12. 2026 auch in Liste und Board | Gewählte Zeile und Karte auf `selected`. Über der Ansicht die Leiste: „N selected“, zuerst „Mark done“ (E, nur mit Status), dann die Auswahl-Felder und Seltenes. Danach „N marked done · Undo“ an derselben Stelle. |
| **Lasso-Menü (Board)** | `LassoMenu` (`packages/editor/src/whiteboard/LassoMenu.tsx`, seit 1. 1. 2027) | Nach dem Lasso eine schwebende Leiste (`.wb-pill`) 14 px unter der Auswahl, nie über der Werkzeugleiste: ruhige Knöpfe mit Worten, „Clean up shapes“, „Turn into page“, „Link a page“, „Ask“. Nur was gerade geht, steht da. Ist das Board schmal, rollt die Leiste seitlich. Nach jeder anderen Auswahl stehen dieselben Einträge im Rechtsklick-Menü. Bleibt die neue Seite nach ⌘Z stehen, weil sie inzwischen bearbeitet wurde, steht das im Hinweis des Boards (`board-notice`), ebenso, wenn ⇧⌘Z sie nicht zurückholen kann, weil sie endgültig gelöscht ist; die nativen Boards zeigen dieselben Hinweise als Meldung. Nimmt „Ask“ nicht alles mit, nennt es die Pille im Chat in Klammern („first part only“, „without handwriting“). |
| **Handschrift lesen (Board)** | `BasedSelectionPanel`, gefüllt von `ReadingPanel` (`packages/editor/src/whiteboard/ReadingPanel.tsx`, seit 2. 1. 2027) | Steht an der Stelle des Lasso-Menüs und verdeckt die Tinte nicht; ohne Platz darunter steht es darüber. Erst ein Satz, welches Modell das Bild bekommt (bei einem Based-Server auch, dass der das Modell stellt und das Ziel bestimmt), mit „Read“, dann „Reads as“ mit dem Text und „Convert to text“, „Try again“, „Keep drawing“. Ohne passendes Modell ein Satz, was zu tun ist. Langer Text rollt im Fenster. |
| **Mit dem Stift schreiben (Seite)** | `BasedSelectionPanel`, gefüllt von `PenLayer` (`packages/editor/src/blocks/PenLayer.tsx`, seit 2. 1. 2027) | Nur mit „Write with a pen“. Tinte in `ink` über dem Text, beim Lesen halb durchsichtig mit „… is reading…“ in `muted` und „Stop“ (`ghost`); Esc im Text hält ebenso an, ein offenes „/“-Menü schließt es zuerst. Ist die Seite gesperrt oder im Papierkorb, verschwindet die Schicht; die Tinte bleibt auf dem Gerät und steht nach dem Entsperren oder Wiederherstellen wieder da. Das Fenster nimmt nie den Fokus (`takesFocus={false}`), weil daneben getippt wird: F6 führt hinein (steht unten im Fenster, am Telefon nicht), Esc zurück an die Schreibmarke. Es steht mittig unter der Tinte und bleibt in der Textspalte; es erscheint nur für die erste Frage („Allow“, „Discard“), bei `[?]` („Use text“, „Try again“, „Discard“) und bei Fehlern oder wiedergefundener Tinte („Try again“, „Discard“). „Discard“ bietet „Undo“ an. Ein Tipp mit dem Stift setzt die Schreibmarke, Finger und Maus arbeiten wie immer. |
| **Mehrfachauswahl Mail** | `.mail-picked` (Mail-Liste, seit 13. 12. 2026) | X, ⌘-Klick, ⇧-Klick (bis hier) und ⌘A wählen Unterhaltungen (Fläche `selected`, feiner Rahmen `ink-2`). Statt der Tastenleiste steht dann „N selected“ mit Archive (E), Trash (⌫), Mark read/unread (U), Flag (L) und Clear (Esc); E, ⌫, U, L wirken auf alle, ein Hinweis mit einem „Undo“ für alle. Gleiche Regeln wie das Lauf-Board |
| **Einfache Tabelle** | `TableBlock` (`packages/editor/src/blocks/table.tsx`, `table.css`, seit 28. 12. 2026) | Der Tabellenblock in einer Seite (keine Datenbank). Linien 1 px `line`, Kopfzeile und Kopfspalte halbfett auf leiser Fläche; Text bricht um. **Aktive Zelle:** genau ein Rahmen in `focus-ring`, ein gewählter Bereich hat einen Rahmen außen herum und eine leise Fläche. **Werkzeuge** liegen als eigene Schicht darüber und verschieben nichts: Griffe an der Oberkante der Spalte und am linken Rand der Zeile, „+“ rechts und unten, Breite an der Spaltenlinie; sie blenden beim Überfahren und in der aktiven Zelle ein (120 ms), beim Ziehen bleiben sie stehen. Griff klicken wählt und öffnet das Menü (`MenuRow`), ziehen verschiebt mit Linie am Ziel. „+“ klicken fügt eins an, ziehen mehrere (Vorschau gestrichelt), zurück nimmt nur Leeres weg. Keine Textknöpfe unter der Tabelle. Breiter als die Seite rollt sie in sich. **Tasten:** Pfeile wechseln am Rand des Textes die Zelle, Tab legt am Ende eine Zeile an, ⇧Pfeile wählen, ⌘/ öffnet das Menü, ⌘D, ⌘⌫ und ⇧⌘Pfeile gelten für gewählte Zeilen und Spalten, Escape wählt den Block. **Blockmenü:** „Turn into database“ steht vor „Color“; die Datenbank liegt danach ausgewählt an derselben Stelle, ⌘Z holt die Tabelle zurück |
| **Mehrfachauswahl People** | `SelectionBar`, `RowCheck`, `usePeopleSelection` (`apps/web/src/customers/selection.tsx`, seit 28. 12. 2026) | Das Kästchen (`BasedCheck` mit `labelHidden`, 16 px) liegt über der Buchstaben-Kachel: es zeigt sich unter dem Zeiger, beim Fokus und an allen Zeilen, sobald etwas gewählt ist; nichts verrutscht. X, ⇧X, ⇧-Klick, ⌘A, Esc; ⌘-Klick bleibt beim Browser, weil die Zeile ein Link ist. Gewählte Zeilen auf `selected`. Anstelle von Filter und Suche steht dann „N selected“ mit × daneben, rechts Email (M), Add to pipeline (P), Merge…, Archive (E), Delete (⌫). Alles ist ein Schritt für ⌘Z |
| **Tabellenzeile** | `TableLayout` (`packages/database-ui/src/layouts/Table.tsx`, seit 14. 12. 2026) | Zeile `md` (32, vorher 36), Kopf und Fuß ebenso; Zellinhalt `ui`, Chips `sm`. Rechts bleiben 64 px frei für „+“ im Kopf und die Werkzeuge, damit sie keinen Wert verdecken (seit 22. 12. 2026). In der Aufgabenliste bekommt der Name den freien Platz (bis 560); die übrigen Spalten geben zuerst nach, bis auf die Breite, die ihr Inhalt braucht. Wer eine Spalte zieht, behält seine Breiten. Spalten zieht man am Kopf an ihren Platz (Linie `focus-ring` an der Kante, der Name bleibt vorn), ohne Maus „Move left“/„Move right“ im Spaltenmenü. „Filter“ dort legt die Bedingung an und öffnet sie gleich. Eine neue Zeile bleibt sichtbar, auch wenn der Filter sie noch nicht zeigt, bis sie ihn einmal erfüllt, der Filter sich ändert oder die Seite neu lädt. Am Handy sind Reiter und Werkzeuge 44 hoch, Filter und Sort stehen als Symbol, alles in einer Zeile. Werkzeuge der Zeile rechts im sichtbaren Bereich (klebt am Rand, auch wenn die Spalten seitlich rollen): „Duplicate“ (⌘D) und „Delete“ (⌘⌫, danach „Deleted N pages“ mit „Undo“) als Icon-Knöpfe `sm` auf einer Pille `bg` mit `shadow-control`; blenden beim Überfahren und in der Zeile mit der aktiven Zelle ein (120 ms), nicht beim Bearbeiten oder Wählen eines Bereichs, auf Touch nie. Gewählte Zeilen zählen mit. Menü bleibt am Griff links (⇧F10). Die Tastenleiste darunter nennt Pfeile, Enter, Space, ⌘D, ⌘⌫, ⇧F10. KI-Spalte, die neue Zeilen selbst füllt: hinter dem Spaltennamen „Auto“ in `meta`/`muted` |
| **Listenzeile der Datenbank** | `ListLayout` (`packages/database-ui/src/layouts/List.tsx`, Werkzeuge seit 15. 12. 2026) | Zeile `md` (32), ganzseitig mit Haarlinie (seit 22. 12. 2026), Felder ab 28rem untereinander wie Spalten, unter 40rem nur die ersten zwei (der Name geht vor). Am Ende der Zeile vor dem Menü dieselben Werkzeuge wie in der Tabelle: „Duplicate“ (⌘D) und „Delete“ (⌘⌫, danach „Deleted 1 page“ mit „Undo“) als Icon-Knöpfe `sm`; blenden beim Überfahren und mit Fokus in der Zeile ein (120 ms), auf Touch und gesperrt nie. Die Tasten gelten, solange der Fokus auf dem Namen steht; nach dem Löschen steht er auf der Nachbarzeile. Die Tastenleiste nennt Pfeile, Enter, ⌘D, ⌘⌫, ⇧F10 |
| **Ziehen in Liste und Galerie** | `useRowDrag` (`packages/database-ui/src/layouts/rowDrag.ts`, seit 13. 12. 2026) | Zeilen und Karten ziehen wie im Board: Ziel als 1-px-Linie `ink-2` vor oder hinter der Zeile (Galerie links oder rechts), am Gruppenkopf Fläche `selected`. Gruppe wechseln setzt den Wert, ohne Sortierung auch die Stelle; ein Undo-Schritt. Felder einer Listenzeile öffnen per Klick oder Enter den Zelleneditor der Tabelle, ohne die Seite zu öffnen |
| **Nachrichtenaktionen im Chat** | `UserActions`, `AnswerActions`, `VariantNav` (`apps/web/src/chat/ChatMessages.tsx`, seit 14. 12. 2026; Vorbild Odysseus) | Unter jeder Nachricht eine Zeile Icon-Buttons (`ghost`, `md`, Icon 16, Tooltip mit Name): Nutzer „Copy“, „Edit“; Antwort „Copy“, „Regenerate“, „Read aloud“ (nur mit Sprachausgabe), „More“ (Menü: Shorter, Simpler · Save as page, Save as skill… · Fork from here). Blendet beim Überfahren und mit Fokus in 120 ms ein und hält ihren Platz; an der letzten Antwort und auf Touch immer sichtbar. Hat eine Antwort frühere Fassungen, steht über dem Text „‹ 2 / 3 ›“ (Zahl in `data`) und wie sie entstand in `meta`. Über dem Feld: „Editing a message …“ als Fläche `surface-raised`, Radius `radius-lg`, mit „Cancel“ (Kappe Esc); ↑ im leeren Feld bearbeitet die letzte Nachricht. Slash-Befehle („/“) als Auswahlliste im Aussehen des Menüs direkt über dem Feld, Fokus bleibt im Feld (↑↓, Tab, Esc; Fuß mit Kappen). /compact setzt eine Marke `surface-soft` „Earlier messages summarized · N turns“, aufklappbar. Skills stehen im Slash-Menü nach den Befehlen mit der Marke „Skill“ (`meta`) und werden als Chip auf die nächste Nachricht gelegt. Deep Research (/research): über der Frage „Deep research“ in `meta` mit Icon 12; die Schritte sind die gewohnten Werkzeug-Karten (Plan research, Search the web, Read web page, Take notes), der Bericht endet mit „Sources“. „Save as skill“ ist ein `BasedDialog` mit Name, „When to use it“ und Instructions (seit 14. 12. 2026, Etappe 2) |
| **Inhalt einer Chat-Antwort** | `AnswerLink`, `AnswerImage`, `AnswerCode`, `AnswerMath`, `AnswerGraphic` (`apps/web/src/chat/AnswerParts.tsx`, Zerlegen in `answerText.ts`, seit 24. 12. 2026) | Was im Text einer Antwort mehr ist als Text. **Fremder Link:** wie ein Link in einer Seite – Tinte, feine Unterstreichung in `muted`, beim Überfahren in Tinte; eine nackte Adresse steht gekürzt als „host/erster-teil…“, die ganze im Tooltip. Zitate bleiben, wie sie sind. **Ding in Based** (`based://<art>/<id>` oder Adresse der App): im Satz eine Erwähnung wie im Editor (`.bx2-mention`): Zeichen der Sache (eigenes Icon der Seite, sonst Icon der Art, 1em in `muted`), aktueller Titel mit Unterstreichung in `line`, Fläche `surface-soft` mit `radius-xs`, überfahren `surface-raised`; bricht mit dem Satz um, das Zeichen bleibt beim ersten Wort. Unbekannt: der Linktext mit Icon der Art. Im Papierkorb oder gelöscht: Titel in `muted`, dahinter „in Trash“ in `meta`. Steht es allein in einem Absatz oder Listenpunkt, wird es eine **Objektzeile** (`BasedLinkRow`: Icon 16, Titel `ui`, rechts die Art in `meta`, Höhe `md`, keine Fläche); mehrere stehen dicht untereinander, der Listenpunkt entfällt. Beim Streamen erscheint ein Link am Textende erst, wenn feststeht, ob er allein bleibt. **Diagramm** (` ```mermaid `): als Bild (blob:, Farben aus den Tokens, folgt hell/dunkel), nie breiter als die Spalte, Klick vergrößert (`ImageViewer`); gezeichnet erst, wenn der Block geschlossen ist, davor und bei Fehler der Code, bei Fehler darunter eine Zeile in `muted`. Rechts oben beim Überfahren und mit Fokus „Copy“ und „Show code“ (Icon-Knöpfe, Einblenden 120 ms). **Formel:** `$…$`, `$$…$$`, `\(…\)`, `\[…\]` über `Equation`; Beträge („$5 and $10“) bleiben Text, Code bleibt Code. **Bild:** eingebettete (png, jpeg, webp, gif) und eigene Dateien stehen da (Radius `radius-md`, Höchsthöhe aus Tokens, Klick vergrößert); eine fremde Adresse lädt nie ungefragt: eine Zeile mit Bild-Icon, Alt-Text (sonst „Image“), Host in `muted` und „Load image“ (`secondary`); bei Fehler eine ruhige Meldung und der Link. **Grafik:** ein SVG steht als Bild da (blob:, ohne Skripte), darunter eine Zeile mit Titel (`label`) und den Icon-Knöpfen „Open“, „Copy“, „Show code“. HTML und Dokumente laufen nur auf Wunsch: ein ruhiger Rahmen (Haarlinie `line`, `radius-lg`, keine Fläche) mit Icon, Titel, Art in `meta`, „Show code“ und „Show“ (`secondary`); „Show“ öffnet das Seitenpanel. **Code und Tabellen:** Code bricht nicht mitten im Wort um, er rollt waagerecht; breite Tabellen rollen in sich. Tests: `chat/answerText.test.ts`, `e2e/chat-answer.spec.ts` |
| **Filter, Auswahl** | `BasedPicker` (neu) | wie `secondary`, `md`, Text „Type: All types“ + Pfeil (`emptyLabel`: beim Standardwert stattdessen etwa „No project“). Öffnet ein Menü. Gesetzter Filter: `selected`. `disabled`: der Wert bleibt lesbar, gewählt wird nichts. Ein Eintrag, der gerade nicht geht (`disabled`), steht ausgegraut da, darunter der Grund („Not reachable“) |
| **Menü** | `BasedMenu` | Fläche `surface-card`, Radius `radius-xl`, `shadow-menu`, Innenabstand `space-1`. Zeile: Höhe `md`, Radius `radius-md`, optional Icon-Kachel 24 (Icon 16), Text `ui`, rechts Häkchen, Tastenkappe oder Pfeil. Wählt die Liste eine Farbe (Flagge einer Mail), trägt das gefüllte Icon sie (`tone`, nur Tokens) und der Name steht daneben. Mit Beschreibung: zweizeilig, 44 px. Gruppenüberschrift `meta`. Aktive Zeile `surface-raised`, gewählter Eintrag mit Häkchen. Breiten 240 oder 320 px, höchstens 10 Zeilen hoch, dann rollen. Suchfeld ab 9 Einträgen, oben, als Feld (siehe oben). Jede Liste, aus der man wählt, ist dieses Menü: Slash, @, Blockmenü, „Turn into“, Sprache im Code-Block, Filter, Sortierung, Spaltenmenü, Kontextmenü, `<select>` |
| **Seiten-Zeichen** | `PageTile` / `.page-tile` (Seitenleiste, Pfad über der Seite samt Menü, „Recent“ auf Home) | Seite oder Datenbank ohne eigenes Icon: Strichzeichen 16 in `muted`, ohne Fläche (seit 22. 12. 2026; vorher getönte Kachel). Ein eigenes Icon (Emoji, Phosphor) ersetzt es |
| **Liste am Feld** | `BasedFieldList` (`packages/ui/src/astryx/fieldlist.tsx`, seit 28. 12. 2026) | Für „/“ und „@“ in jedem Eingabefeld (Home, Projektseite, Chat, Coding). Fläche, Radius und Schatten wie das Menü, `space-1` über dem Feld; höchstens so breit wie das Feld und 26rem, mit Erklärungen 40rem. Zeile Höhe `md`: Icon 16 in `muted`, Name, dahinter Zusatz und Erklärung in `muted` (gekürzt), rechts die Art in `meta`. Gewählte Zeile `selected`. Höchstens acht Zeilen und das halbe Fenster, dann rollen. Der Fokus bleibt im Text; Tasten im Fuß erst beim Halten von ⌘. Hat eine Quelle nicht geantwortet, steht das mit „Retry“ unter den Zeilen (`problem`). Am Telefon Zeilen 44 px, so breit wie das Feld |
| **Popover** | `BasedPopover` | Fläche und Schatten wie das Menü, Innenabstand `space-3`. Für kleine Formulare am Auslöser (Link, Farbe, Datum) |
| **Fenster an der Auswahl** | `BasedSelectionPanel` (`packages/ui/src/astryx/selectionPanel.tsx`, seit 2. 1. 2027) | Nur auf einer freien Fläche wie dem Board, wo es keinen Auslöser für ein Popover gibt. Satz in `--muted`, darunter Text zum Prüfen, Knöpfe. Höchstens 24rem breit, `--radius-lg`, `--shadow-float`. Verdeckt die Auswahl nicht; Text rollt, Knöpfe bleiben stehen. Fokus beim Schrittwechsel auf dem ersten Knopf, Escape schließt; erscheint es neben laufendem Tippen, steht `takesFocus={false}`, und das Fenster nennt F6 als Weg hinein. Was gelesen wurde, verschwindet nicht von selbst: Passt es nicht mehr, sagt der Satz warum, und „Copy text“ ersetzt den Tausch |
| **Formular an der Stelle** | `BasedInlineForm` (`packages/ui/src/astryx/inline.tsx`, seit 22. 12. 2026) | Steht im Seitenfluss, wo das Ergebnis erscheint: anstelle der Liste, unter dem Kopf eines Objekts oder in der Spalte daneben. Titel `t-section`, ab 34rem Breite Beschriftung links und Feld rechts, sonst übereinander. Haarlinie über den Aktionen, primäre ganz rechts. Kein Kasten, keine Abdunklung. Höchstbreite 46rem. Escape schließt; steht Getipptes in einem Feld, sagt das erste „Not saved yet. Press Esc again to discard.“ über den Aktionen und erst das zweite verwirft (`guard`, seit 26. 12. 2026; Cancel verwirft sofort). ⌘↵ speichert, der Fokus geht ins erste Feld und danach zurück. Einzeltasten des Bereichs ruhen darin |
| **Name an der Stelle** | `BasedInlineName` (`packages/ui/src/astryx/inline.tsx`, seit 22. 12. 2026) | Ein Feld genau dort, wo der Name steht (Zeile oder Titel). Der alte Name ist markiert, bei Dateien ohne Endung. Enter und Verlassen speichern, Escape verwirft. Ein Fehler steht am Feld |
| **Dialog** | `BasedDialog`, `BasedConfirm` | Fläche `surface-card`, Radius `radius-xl`, Breite 480 px (Formular 640), Titel `heading`, Aktionen rechts unten, primäre ganz rechts. Abdunklung dahinter. `required` (seit 22. 12. 2026): für Inhalte, die es nur einmal gibt (Recovery-Codes) – schließt nur über die eigenen Knöpfe, kein ×, kein Esc, kein Klick daneben |
| **Rückfrage in der Zeile** | `BasedAsk` (seit 27. 12. 2026) | Zwei Knöpfe an der Stelle des Knopfes, der fragt (Papierkorb, Hinweis über einer Seite im Papierkorb, Sprachnotiz verwerfen, Zugriff beenden): links „Cancel“ mit dem Fokus, rechts die Tat in `danger`. Escape bricht ab. In den ersten 400 ms (`ASK_SETTLE_MS`) antwortet sie nicht, und ein gehaltenes Enter zählt nie: Der zweite Druck einer Doppelbewegung galt dem Knopf davor. Keine eigene Fassung bauen; wer ein eigenes Popover hat (`Confirm` in `packages/database-ui`), nimmt `useAskGuard` |
| **Am Server gelöscht** | `GoneOnServerDialog` (`apps/web/src/components/GoneOnServerDialog.tsx`, seit 28. 12. 2026) | `BasedDialog`, wenn ein Gerät über 90 Tage weg war und hier etwas geändert wurde, das inzwischen gelöscht ist. Eine Zeile je Seite, Datenbank oder Textstelle (`.gone-list`, getrennt durch `line`), ab zwei mit `BasedCheck`, rechts „Open“ (Ghost). Knöpfe: „Decide later“ (Ghost), „Delete 3“ (`danger`), „Keep 3“ (`primary`), die Zahl nennt die angehakten. Danach steht die Frage weiter in Settings → Sync & server, Zeile „Deleted on the server“ |
| **Seitenblatt** | `BasedSheet` (neu; Zeile öffnen, Verlauf, Teilen) | rechte Kante, Breite 480 px, Fläche `bg`, `shadow-float`, schließt mit Escape |
| **Tooltip** | `title` → `@based/ui/native` | Fläche Tinte, Text `button-ink` in `meta`, Radius `radius-sm`, Höhe 24. Nennt Name und Tastenkürzel, nie einen Satz |
| **Tastenkappe** | `BasedKeys` | Fläche `selected`, Text Tinte in `meta` mit festen Ziffern, Höhe und Mindestbreite `keycap` (20), Radius `radius-sm`. Eine Kombination ist **eine** Kappe („⇧⌘E“), Schreibweise des Systems. Auf Tinte (Tooltip): Fläche 20 % `button-ink`. Kein 3-D, keine dunkle Plakette, kein Mono. **Die Kappe am Knopf ist die Belegung** (seit 22. 12. 2026): `keys` am `BasedButton` oder `BasedMenu`, dazu `useScreenKeys` am Bildschirm (`apps/web/src/shell/screenKeys.ts`) – die Taste drückt genau den Knopf, der sie zeigt; ist er gesperrt oder fehlt er, gibt es auch die Taste nicht. Im Menü steht die Kappe rechts am Eintrag (`keys`). In Listen trägt nur die gewählte Zeile Kappen. Welche Taste eine gemeinsame Handlung hat, steht an einer Stelle: `ACTION_KEYS` (`packages/ui/src/actionKeys.ts`), nie als Buchstabe im Screen. **Zu sehen sind Kappen nur beim längeren Halten von ⌘** (seit 24. 12. 2026), auch in Mail und in Formularen; dauerhaft stehen sie nur dort, wo die Tasten selbst der Inhalt sind (Übersicht ⇧⌘/, Create-Palette, ⌘K, Einstellungen, Tour) |
| **Hinweis, Anzeige** | `BasedToast` (Rückmeldung) | unten Mitte, 24 px vom Rand, Fläche und Schatten wie das Menü (auf Apple: Glas), eine zur Zeit; so breit wie der Text, höchstens 32 rem und zwei Zeilen, der Knopf rechts wird nie gekürzt |
| **Server-Version (Mac)** | `ServerUpdateRow` (`apps/web/src/screens/settings/ServerUpdateRow.tsx`, Sync & server und About → Updates, seit 2. 1. 2027) | Gewöhnliche Zeile `Row`: links „Server version“ und ein Satz mit laufendem und neuem Stand („Dec 24, 2026 (3f9c2d1)“), rechts „Update server…“ (`secondary`) nur, wenn es geht, sonst „Check again“ (Ghost) oder, wenn zuerst die App dran ist, „Update Based…“; nach Abbruch oder Ausfall davor der rote Kreis mit Wort. Die Rückfrage ist der Update-Dialog der App mit „Later“ und „Update Server“. Bei eingerichtetem Server hält „Checking…“ den Platz bis zur Antwort. Während des Updates heißt die Zeile „Updating server“, rechts steht der Schritt als Wort; beim Senden sagt sie, dass Based offen bleiben muss. Verschwindet der Knopf unter dem Fokus, nimmt ihn die Zeile. Der Sync-Stand heißt so lange „Server updating“ ohne roten Punkt. Ohne eingerichteten Server steht nichts da |
| **Teil lädt nicht** | `ViewBoundary`, `.view-error`, `.part-loading` (`apps/web/src/shell/`, seit 2. 1. 2027) | Dauert das Laden, steht nach kurzer Zeit „Opening…“ da. Nach zwei Versuchen kommt die Meldung: Titel `section`, ein Satz, „Reload this view“, „Report“ (Ghost) und, bei allem, was jemand selbst geöffnet hat, „Close“. Ohne Netz nennt sie das als Ursache („You’re offline“, danach „You’re back online“). In einer Ansicht mittig in der Fläche; ein Teil daneben (Dialog, Leiste) am Rechner als Karte unten rechts, neben dem offenen Chat statt darüber, mehrere gestapelt (`.shell-cards`), höchstens 22 rem, Schatten `shadow-float`, am Telefon als niedrige Zeile unter der Ansicht. Was niemand geöffnet hat (Erinnerungen), meldet nichts und versucht es selbst wieder |
| **Chip, Tag** | `BasedChip` | Höhe 24 (in Zellen 20), Radius `radius-sm`, Fläche aus den Block-Farben, Text Tinte in `description` |
| **Tastenleiste** | `BasedHints`, im Bereich über `AreaKeys` (`apps/web/src/shell/AreaFootKeys.tsx`, seit 15. 12. 2026) | Erscheint, solange ⌘ gehalten wird, schwebend am Fuß und ohne Platz zu nehmen (seit 24. 12. 2026); über „Keyboard shortcuts“ dauerhaft anzuheften. In jedem Bereich an derselben Stelle: fest am Fuß der Fläche (`.panel > .area-keys`, Linie `line` darüber, auf der Titelkante `space-6`), der Inhalt rollt darunter weg. Bereiche schreiben `<AreaKeys>` statt `<BasedHints>`; nur eingebettet (ohne Fläche) und in Dialogen steht `BasedHints` an Ort und Stelle. In Tasks sind Buchstaben Befehle und schreiben nie in die Zelle (`typeToEdit={false}` an der Datenbank-Ansicht): Enter öffnet, F2 benennt um. Je Taste eine Tastenkappe und dahinter ein bis zwei Wörter in `meta`/`muted` („J / K move“, „Enter open“, „E done“). Reihenfolge überall gleich: bewegen, öffnen, erledigen, rückgängig, dann die Tasten des Bereichs. Höchstens sechs Einträge, eine Zeile, bricht um; auf Touch ausgeblendet. Jede Liste mit Tasten hat diese Leiste, keine eigene Form |
| **Leerzustand** | `BasedEmpty` (seit 11. 12. 2026) | Mittig unter dem Kopf, Abstand `space-7`. Icon-Kachel `control-lg` (40) auf `surface-raised`, Radius `radius-md`, Icon 20 in `ink-2` – das Icon des Bereichs. Ist im Bereich wirklich noch nichts, steht statt der Kachel eine Figur auf ihrem Tisch (`figure={<EmptyDesk area="…" />}`, 20rem × 9rem, seit 25. 12. 2026); bei Suche ohne Treffer, Filter, Fehler und Papierkorb bleibt das Icon. Titel `label`, darunter ein Satz in `description`: was hierher kommt. Höchstens zwei nächste Schritte (`secondary`, daneben `ghost`); `primary` nur, wenn die Ansicht sonst keine primäre Aktion hat. Hat der erste Schritt ein Tastenkürzel, steht es als Tastenkappe daneben. Jeder Screen ohne Inhalt nutzt diesen Baustein, kein loser Satz |
| **Gekürzte Liste** | `useBasedShowMore` (`packages/ui/src/astryx/more.tsx`, seit 14. 12. 2026, Audit A-R5) | Ein Abschnitt zeigt höchstens seine übliche Zahl (8 oder 12), darunter ein `ghost`-Knopf „Show all N items“; aufgeklappt „Show fewer“ (`aria-expanded`). Der Rest erscheint an derselben Stelle, nicht auf einer anderen Seite. Die Gesamtzahl steht im Knopf. Kein Abschnitt schneidet ohne diesen Knopf ab |
| **Kopf eines App-Screens** | `AreaTopbar` + `AreaActions` | Eine Zeile: Pfad (`label`) und Titel (`heading`, `h1`), rechts nach „Ordnung der Knöpfe“: Anzahl in `meta`, ein Textknopf (N), geteilte Ansicht, „More“. Darunter höchstens eine Zeile: links Umschalter, dann Filter, rechts Suchfeld – alle `md`, Abstand `space-2`. Der große Titel (`title`, 32) gehört nur eigenen Seiten und Datenbanken |

Langes Halten von ⌘ oder Strg zeigt `BasedKeys` direkt an den verfügbaren Bedienelementen.
In der geöffneten Seitenleiste ersetzt die Kappe das Icon. Bei Tabellen und Text gilt die aktive Zeile.
Loslassen, eine weitere Taste oder ein Klick blendet die Kappen aus. Die Übersicht „Keyboard shortcuts“
bleibt mit ⇧⌘/ erreichbar und bietet die zusätzliche Tastenleiste als gerätebezogene Option an.

„Create → Customize“ belegt ⌘N und die Ziffern 1 bis 9 im Menü. Eine bereits belegte Aktion tauscht den Platz
mit der vorherigen. Der Knopf „Create“ öffnet immer das Menü. Die Suche durchsucht auch unbelegte Aktionen.

## 5 · Einblendungen

Vier Arten. Jede Einblendung in Based ist eine davon.

| Art | Kommt | Geht | Schließt durch |
|---|---|---|---|
| Tooltip | 500 ms nach dem Überfahren, 120 ms einblenden; beim Weiterwandern zum Nachbarn sofort | 80 ms | Verlassen, Escape, Klick |
| Menü, Popover | sofort, 120 ms einblenden + 4 px vom Auslöser weg | 80 ms | Auswahl, Klick daneben, Escape |
| Dialog, Seitenblatt | 180 ms einblenden + 8 px (Blatt: von rechts) | 120 ms | Aktion, Escape; Klick daneben nur ohne Eingaben |
| Hinweis | 180 ms einblenden + 8 px von unten | 120 ms | nach 4 s, mit Knopf am Touchscreen nach 8 s (dort gibt es kein ⌘Z), oder wenn der Anlass endet (Taste losgelassen) |

- Nur in der iPhone-App kommen zwei Wege über den ganzen Schirm dazu, Seite und Blatt, mit `duration-page` (350 ms) und
  `ease-page` („Gefühl und Bewegung in der iPhone-App“). Sonst benutzt diese Werte niemand.
- Nichts verschiebt den Inhalt darunter. Was aufgeht, liegt darüber (`openLayer`/`showMenu`, Top Layer).
- Ein Menü öffnet an der linken Kante seines Auslösers, `overlay-gap` (4 px) darunter; reicht der Platz nicht,
  darüber. Es bleibt 8 px vom Fensterrand.
- Nur Deckkraft und Position, `ease-out`, keine Skalierung, kein Federn (Ausnahme: Logo-Intro).
- Es gibt drei Animationen: `fade-in`, `rise-in`, `pulse` (laufende Aufnahme, laufender Agent). Neue `@keyframes`
  legt niemand an.
- Was beim Überfahren erscheint (Griff, „Open“, Werkzeuge einer Zeile), blendet in 120 ms ein und nimmt vorher
  schon seinen Platz ein – die Zeile wird dadurch nicht breiter oder höher.
- In einer Tabelle zeigt immer nur **eine** Zeile ihre Werkzeuge: die unter dem Zeiger (`data-hot`, seit 24. 12. 2026),
  dazu die Zeile mit der aktiven Zelle ihre Aktionen rechts. Die Laufleiste einer Tabelle mitten in einer Seite ist
  erst unter dem Zeiger sichtbar.
- „Bewegung reduzieren“: alles erscheint sofort.

## 6 · Für Agenten: so wird gearbeitet

1. Vor jeder sichtbaren Änderung diese Datei und den Skill `.claude/skills/based-design/SKILL.md` lesen.
2. Jedes Element der Änderung einem Eintrag aus Abschnitt 4 zuordnen. Passt keiner: zuerst diese Datei und das
   Design-Kit erweitern, im Ergebnisfeld des Backlog-Eintrags nennen, dann bauen.
3. Größe weglassen (= `md`). `sm` nur in `packages/database-ui`.
4. Schrift nach Abschnitt 2: anklickbar heißt mindestens 14 px.
5. Zustände nach Abschnitt 3 prüfen, vor allem: ist irgendwo mehr als ein Rahmen zu sehen?
6. Einblendungen nach Abschnitt 5: keine neue Animation, kein Verschieben.
7. `node ci/design-guard.mjs` und `node ci/language-guard.mjs` (Oberfläche nur auf Englisch, US; läuft in `pnpm lint`) müssen grün sein, dann `docs/quality/checklist.md`.

Wer eine Stelle sieht, die dieser Datei widerspricht und nicht zum eigenen Eintrag gehört, legt einen
Backlog-Eintrag „Design · Element-System …“ an und ändert sie nicht nebenbei.

### Schnelle Selektoren (seit 25. 12. 2026)

Eine einzige CSS-Regel kann jede Eingabe der App bremsen, auch auf Seiten, auf denen sie nie greift. Verboten sind
(`ci/css-speed.test.mjs`, Messung `ci/perf/interactions.mjs`):

- `:has()` vor einem Ziel ohne Klasse oder Attribut (`dialog:has(.a) > div`, `.a:has(.b) > *`), ebenso vor `.bx2-row`.
- `:nth-child()` und Verwandte ohne Klasse am selben Stück (`.row > :nth-child(2)`).
- `:focus-within` in `:is()` oder `:not()` vor einem Nachfahren. Statt `.a:is(:hover, :focus-within) .b` also
  `.a:hover .b, .a:focus-within .b`; statt `.a:not(:focus-within) .b` die Regel umdrehen.
- `::placeholder` hinter `:has()`, `:hover` oder Fokus eines Vorfahren. Den Wert als Eigenschaft an das Feld schreiben und
  im Platzhalter mit `var()` lesen (`--hint-wrap` in `chat/artifacts.css`). Diese eine Regel kostete im langen Chat 400 ms je Taste.
- `p + *` und `strong + button:not(:last-of-type)`: links vom `+` steht dann nichts mit Klasse, und jedes eingefügte
  Element der App wird daran geprüft.

- Kein SVG an jedem Block oder jeder Zeile einer langen Liste, wenn es eine Maske tut (`.bx2-gutter-plus`): WebKit sucht für
  jedes Teil eines SVGs alle Regeln der App neu ab (Seite mit 2 000 Blöcken: halbe Rechenzeit beim Öffnen).
- Kein `@scope` mit `:where(p)` und Ähnlichem ohne Klasse: WebKit prüft das an jedem Element der App. Die Textregeln der
  Astryx-Themes schreibt `apps/web/src/themeStyles.ts` deshalb um.

Stattdessen: dem Ziel eine Klasse geben, am Vorfahren ein Attribut setzen (`shell/markAncestors.ts`) oder den Zustand als
Eigenschaft an den Vorfahren schreiben und beim Kind mit `var()` lesen.

**Hänger in WebKit (26. 12. 2026):** Kommt ein Stylesheet an, während eine Einblendung mit `position-try-fallbacks` offen
ist (Tooltip, Menü), bleibt WebKit in einer Endlosschleife stehen. `shell/stylesLoading.ts` nimmt den Einblendungen so
lange die Ausweichplätze; eigenes CSS darf `position-try-fallbacks` dort nicht wieder setzen (`e2e/hangs.spec.ts`).

## 7 · Ergänzungen zu den Elementen

Die folgenden Regeln ergänzen Abschnitt 4 für einzelne Arbeitsabläufe. Bei Konflikten mit älteren Einträgen
gelten die Gestaltung am Anfang dieser Datei und die dort beschriebenen Plattformausnahmen. Der aktuelle
Bestand der Web-Bausteine ist im Design-Kit (`#prefs-kit`) sichtbar. Bestehende Ausnahmen prüft
`ci/design-guard.mjs` gegen `ci/design-allowlist.json`.

### Calendar planner

The sidebar date grid, time slots and event blocks represent calendar data. Use the date grid for navigation and the time grid for selecting an interval. Event blocks open the same editor as the list and keyboard selection. The bottom edge adjusts the end time on writable local items. The toolbar, editor actions and filters use the shared controls. On narrow panes the task list overlays the calendar and the month shows counts. Opening a day reveals its appointments.

On touchscreens the event editor uses labelled native date and time inputs. The picker stays in the device locale. On desktop the text fields keep the arrow-key controls for minute and quarter-hour adjustments. Both feed the same time-zone and duration logic.

### Ergänzung zu Abschnitt 4 · Eingabe am Tabellenende (J1, 17.12.2026)

Die Tabellenzeile verwendet am Ende für die Tastatureingabe ein `BasedField` mit dem zugänglichen Namen „New row name“ und `BasedHints` für Enter und Esc. Sie ersetzt während der Eingabe die Aktion „New“ in derselben Zeile. Der Fokus liegt allein im Feld. Enter bestätigt einen Namen, ein leeres Feld erzeugt keine Seite. Esc verwirft nur den offenen Entwurf und kehrt in die Tabelle zurück. Beim Wechsel per Tab oder Klick wird der getippte Name übernommen. Wie in Notions Tabelle bleibt die nächste Eingabe beim Inhalt. Farben, Schrift und Dichte kommen aus den vorhandenen Tokens.

### Telefon · Suche und Bereiche (J2, 17.12.2026)

Die Leiste verteilt ihre Orte gleichmäßig. Search öffnet dieselbe Suche wie ⌘K und zeigt dort die übrigen Orte (siehe „Telefon“ Punkt 6). Home, Inbox, Mikrofon, Tasks sofern verfügbar und Search erhalten jeweils mindestens die Berührungsfläche `--phone-hit`, auch auf kleinen Telefonen. Bestehende Schriftwahl und Sicherheitsabstände gelten weiter.

Quick Find lernt wie Alfred (28. 12. 2026): Was man zu einer Eingabe öffnet, steht beim nächsten Mal zu derselben Eingabe oben, vier Wochen lang und nur auf diesem Gerät (`shell/searchHabits.ts`). Oft Geöffnetes rückt vor, aber nie vor einen genau so heißenden Titel. Befehle, die Agenten beauftragen, lernt es nicht. Anfangsbuchstaben finden Titel („bkf“) und werden markiert. Zwischen zwei Buchstaben wird die Liste nie leer: Das Vorige bleibt höchstens 200 ms ganz stehen, danach nur, was noch passt. Enter wartet auf die Treffer der Eingabe.

Mit „Fast start“ kommen Titel vor dem Seitentext (2. 1. 2027): Dauert der Text länger als 200 ms, steht unter den Treffern „Searching page text…“, kein weiteres Zeichen und keine Bewegung. Über den Treffern schöbe der Satz die Zeile unter dem Zeiger weg. Solange er fehlt, sagt Quick Find nie „No results“ und bietet keinen Auftrag an den Agenten an. Die gewählte Zeile bleibt gewählt, wenn die übrigen Treffer dazukommen.

Quick Find verwendet auf dem Telefon einen `BasedIconButton` „Close search“ neben dem Suchfeld. Die Tastenerklärungen gehören zur Desktopansicht. Esc und der Tipp auf den Hintergrund bleiben verfügbar. Die Fläche zum Schließen verwendet dasselbe Mindestmaß wie die Navigation.

### 17.12. · Aufnahme und Ablage (J3, O03)

Der gemeinsame Aufnahmeblock zeigt Mikrofon, laufende Zeit, Pause und Stop. Im kurzen Sprachmodus steht er im BasedDialog, das Original danach im normalen Editor. Der primäre Knopf stoppt und speichert. Beim Fehler bleiben die Daten erreichbar. Ein BasedIconButton mit dem vorhandenen Mikrofon ergänzt die mobile Leiste, nie auf einer Karte über dem Text. Die Telefonziele nutzen das vorhandene Berührungsmaß. Desktop und Telefon folgen den bisherigen Farben und Schriften.

Der Status im Kopf und im Eingang ist eine einzelne Textzeile in der Nebenfarbe, mit Umbruch für lange Ablageziele. Dass noch abgelegt wird, steht seit 1. 1. 2027 nicht mehr im Eingang. Eine bestätigte Dateikopie zeigt Ordner und Dateinamen. Bei einem Fehler steht der Grund dort. Vorbild sind die Direktaufnahme von Sprachmemos und der getrennte Verarbeitungsstand bei [Notion AI Meeting Notes](https://www.notion.com/help/ai-meeting-notes).

In Library und Meetings öffnet das Mikrofon die Sprachnotiz mit eigener Seite, sonst die Schnellaufnahme für den Eingang. Unter 368 Pixeln Breite verteilen sich Navigation und Aktionen auf zwei Zeilen.

Der Vorgabename einer Sprachnotiz verwendet die lokale Uhrzeit bis zur Sekunde. Das Datum steht bereits in den Zeitangaben von Seite und Aufnahme.

Im Eingang steht die Statuszeile unter dem Text der Vorschau und vor der Aktionsleiste. Sie zählt nicht zur Reihenfolge der Tasten.

### 17.12. · Hauptbereiche und Direktzugriffe (J4, O04)

Die sieben Hauptbereiche nutzen die vorhandenen Knöpfe der Schiene. Search, Trash und Settings bleiben Werkzeuge. Ein untergeordnetes Ziel nutzt in der Bereichsleiste eine BasedNavRow und markiert seinen Hauptbereich in der Schiene. Bei einem persönlichen Direktzugriff markiert die Schiene den Direktzugriff allein. Für People in der Library gilt dieselbe Regel wie für Drive. Der Eintrag im Telefonmenü führt in dieselbe Personenliste. Beim Wechsel der Schrifteinstellung bleiben die Textstile der vorhandenen Zeilen erhalten. Die Tastenvorschau und die Tastatursuche lesen dieselben Ziele wie die Navigation.

Bei langen Folgen im Tastenhinweis stehen die Ziele in zwei Spalten, sobald der Platz reicht. So bleiben auf kleinen Rechnern alle Ziele der laufenden Tastenfolge sichtbar. Auf dem Telefon nutzt die Vorschau die Breite innerhalb der Ränder.

Der Pfad im AreaTopbar bleibt auch bei ausgeblendeten Knöpfen sichtbar. Für Meetings folgt der Hauptbereich dem verfügbaren Einstieg. Mit eingeschalteten Aufnahmen ist es Calendar, sonst der Meetings-Reiter der Library. Eine ausgeblendete Hauptnavigation wird für einen Sprung nicht automatisch wieder eingeblendet.

### J5 · Tasten im Bereich

Eine Vollseitendatenbank verwendet wie die Library und People genau ein `AreaKeys` je Arbeitsfläche. Der Fuß belegt die Höhe der sichtbaren `BasedHints`, auch bei Umbruch. Der Inhalt kann bis zur letzten Zeile rollen. Auf Touch bleibt die Leiste ausgeblendet. Eine eingebettete Tabelle, eine Zeilenvorschau und eine leere Ansicht ohne verfügbare Tastaturaktionen belegen keinen zusätzlichen Fuß. Die Library zeigt in der leeren Ansicht die vorhandene globale Suche. Das Design-Kit zeigt die Tastenkappen in derselben Reihenfolge wie die Liste.

Der Tastaturfokus liegt auf dem echten Zeilentitel. X ändert den Zustand der Checkbox, die Auswahl bleibt vom Fokus getrennt. Die Kurzanzeige eines Whiteboards hat Vorrang vor den normalen Blocktasten, solange die Zeichenfläche selbst Tastendrücke empfängt. Farben, Maße und Schriftwahl folgen den vorhandenen Elementen. O05 und die Vorbilder stehen in der Designübersicht.

### J6 · Modellstatus am Arbeitsgegenstand

`ModelState` kombiniert den vorhandenen sekundären Textstil mit einer einzelnen Aktion `BasedButton` in der Größe der übrigen Aktionen. Ohne eigenen Hintergrund. Das Element darf im vorhandenen Steuerelement für die Planung nur die Aktion enthalten, wenn der Zustand bereits genannt ist. In Chat, Anruf, Agenten, Zuweisung, Auftrag, Planung und Vorschlägen zeigt es den gemeinsamen Zustand. Während die Konfiguration geladen wird, erscheint keine Aufforderung zur Einrichtung. Das Design-Kit enthält ein Beispiel für eine ausstehende Zuweisung. Farben und Schriftwahl kommen aus den vorhandenen Text- und Knopftokens. O06 und die Vorbilder stehen in der Designübersicht.

Die Umbruchzeile dafür heißt `BasedInlineStatus`. Sie ordnet optionale Überschrift, Status und Aktion mit dem vorhandenen zweiten Abstand aus dem Theme an. Der Text ist die Live-Region. Eine spätere Änderung der Verfügbarkeit darf nicht den Knopf vorlesen lassen. Dieselbe Zeile ist der Hinweis der Hülle über jeder Ansicht (`.shell-alert`, `shell/SyncDenied.tsx`): ein Satz, eine Aktion (sekundär), davor der Statuspunkt der Seitenleiste; nur für Zustände, die der Nutzer überall erfahren muss (Gerät vom Server abgewiesen; `shell/StorageAlert.tsx`: hier wird nichts gespeichert oder der Workspace ist von diesem Gerät verschwunden). Führen mehrere Wege heraus, stehen sie nebeneinander: beim verschwundenen Workspace Server, Archiv und „Dismiss“.

Im Zuweisungsdialog verwendet die Einrichtung denselben `BasedDialog` und den vorhandenen Inhalt `AiSettingsSection`. Währenddessen ruht das Tastenkürzel zum Zuweisen. Die normale Chat-Eingabe behält beim Wechsel die Bearbeitungsanzeige.

In der Planung auf Home nennt die Zeile auch bei ausgeblendeten Details, dass neue Aufträge warten. Im Projektchat steht dieser Hinweis bereits neben dem Knopf. In Requests verschwindet der Weg zur Einrichtung für die Dauer des Speicherns, damit eine Rückkehr nicht den gerade verschickten Text erneut anbietet.

### Objekt im Text · J7

- Im Blockeditor bleibt der Eintrag Teil des Texts. In Klartextfeldern (Home, Chats, Auftrag, Kommentar,
  Mailtext und Antwort) öffnet ein direkt getipptes @ am Wortanfang denselben ObjectPicker wie der Knopf in Home.
  Die Auswahl nutzt das Objektverzeichnis aus dem Editor. Enter setzt am Cursor ein, Esc lässt das @ stehen.
  Adressen, eingefügter Text und laufende Zeicheneingabe per IME lösen keine Auswahl aus.
- Seit 24. 12. 2026 (Elijá: „dann öffnet sich so eine Seite“) gilt im Eingabefeld von Home und Chat
  (`components/Composer.tsx`): kein Dialog. Das @ öffnet eine kleine Liste direkt über dem Feld
  (`useComposeMention(…, "inline")`, Baustein `BasedFieldList`, Einblendung „Menü/Popover“). Der
  Fokus bleibt im Text, was nach dem @ steht, filtert, ↑/↓ wählt, Eingabe oder Tab fügt ein, Esc schließt und lässt
  den Text stehen; die Zeile mit den Tasten erscheint erst beim Halten von ⌘. Ein „@“, das der Knopf geschrieben hat, nimmt Esc oder ein Klick daneben wieder mit. Der Knopf „@“ schreibt das Zeichen und öffnet dieselbe Liste. Kommentar, Auftrag und Mailtext
  öffnen bis zur Umstellung weiter den ObjectPicker; neue Klartextfelder nehmen die Liste.
- Im selben Eingabefeld steht eine Erwähnung als „@Titel“, nie als Link mit Adresse. Entwurf und gesendete Nachricht
  behalten den Link (`shownMentions`, `editShownMentions` in `shell/composeMention.ts`). Löschen in einer Erwähnung nimmt
  sie ganz weg, Hineinschreiben macht gewöhnlichen Text daraus.
- Ein Titel in einem gesendeten Kommentar oder Chatbeitrag ist ein BasedObjectLink mit internem Sprungziel,
  im Mailentwurf folgt er dem Textfeld. Linear zeigt das Ziel im Satz, Notion lässt es an Ort und Stelle wählen.
  Klick und Enter führen über dieselbe Route. Das erspart Kopieren und Suchen. Unterstreichung und Umbruch ohne
  neue Farbwerte, Schriftgrößen oder Flächen. Ein Link erteilt weder Leserechte noch einen Auftrag.
- Bei Mail nur sichtbaren Titel und Adresse einfügen. Aus dem Öffnen einer Auswahl oder einem Entwurf folgt
  keine gespeicherte Beziehung. Connected zeigt ausschließlich vom Speicher gelieferte Gegenrichtungen.

### Ergebnis und zuletzt geöffnete Ziele · J8

- Linear zeigt Details und nächste Handlung nebeneinander. TaskAnswer verwendet den Text und die Aktionen
  zum Speichern oder Weiterarbeiten aus der bestehenden Antwort. In einer Vorschau keine zweite Fassung,
  kein zusätzlicher Kopf. Aktive Zeile, Enter, Fokus im Ergebnis, Esc zurück. Neue Ergebnisse tragen in der
  Beschreibung von BasedListRow den Zusatz „Since last visit“, unabhängig von der Ungelesen-Markierung im Eingang.
- BasedActionStrip ist eine einzeilige Gruppe von BasedButton für gleichrangige Ziele. Wie bei Notions
  zuletzt besuchten Seiten bleiben alle Namen auch auf engem Raum mit Tab und horizontaler Bewegung erreichbar.
  Gemeinsame Abstände und Fokusrahmen, dieselben Seitensymbole in der Seitenleiste und auf Home.
- Wechsel ins Eingabefeld ohne Zwischenbild. I adressiert die aktive Arbeitsfläche. Beim Schreiben muss
  auch das untere Ende des zugehörigen Composers erreichbar sein.
- Bei einer begrenzten Ergebnismenge auf Home nennt BasedLinkRow den Ausschnitt und das nächste Ziel.
  Wie beim Mailhinweis führt Enter direkt weiter. Eine fehlende Verknüpfung erklärt der Vorschautext.

### Menü am Namen · J9

- BasedMenu kann wie der Workspace-Wechsler in Notion den sichtbaren Namen und einen kleinen Pfeil
  als Auslöser verwenden. Der volle Name bleibt zugänglich, lange Titel weichen der Nachbaraktion.
  Name und Pfeil bilden ein Fokusziel. Das bestehende Menü übernimmt Escape und die Pfeiltasten.
- Ein Treffer der Einstellungssuche führt zur Zeile selbst (seit 28. 12. 2026): sie rollt in die Mitte, hat den Fokus und
  liegt auf `selected`, bis zum nächsten Klick oder Tastendruck. Keine Bewegung, kein Rahmen, der Wert ändert sich nicht.
  Suchwörter (`keywords`) heißen wie die Zeile; ein anderes Wort nennt sie dazu: `["Dark mode", "Theme"]`. Einzelne
  Einträge einer Seite (Connections) meldet der Abschnitt über `items`.
- Eine Aktion aus dem Menü und ein Treffer derselben Einstellung zeigen wie bei Linear denselben
  Abschnitt. Der Sprung geht zur erlaubten Aktion oder zur fehlenden Voraussetzung. Die Einladung
  erfordert eine bewusste Bestätigung. Keine zweite Kopplungsoberfläche.

### Telefon · Zeilenseite und Auswahlblatt

Auf dem Telefon nutzt das Zeilendetail die verfügbare Seite. Es blendet ein (180 ms) und wird nicht aufgezogen, in der iPhone-App fährt es wie eine Seite von rechts herein. Im Kopf bleiben Blättern, Position, Öffnen und Schließen erreichbar. Eigenschaften stehen untereinander. Das Auswahlblatt zeigt die vorhandene Suche und Liste am unteren sichtbaren Rand. Es folgt der Bildschirmtastatur und hält den Sicherheitsabstand zum Home-Indikator ein. Anker, Auswahl, Schließen und Rückkehr zum Feld bleiben Aufgabe des vorhandenen Steuerelements.

### Notiz auf dem Telefon

Das Mikrofon sitzt rechts neben der Leiste, die geschriebene Notiz ist „Quick note“ im Menü am Plus. Sie öffnet ein BasedTextArea im BasedDialog mit Fokus im Feld. Das Mikrofon startet direkt, ohne Dialog (seit 24. 12. 2026: Zeile in der Konsole, siehe „Telefon“ Punkt 11). Stopp speichert im gemeinsamen Eingang. Abspielen und erneutes Speichern sind BasedButton. Der Eingang zeigt offene Ablagen als BasedNavRow mit Anzahl, die Liste im selben Dialogmuster. Die Speicherung auf dem Gerät und die Bestätigung vom Server sind eigene Zustände. In einer schreibgeschützten Ansicht entfallen die beiden Auslöser.

### Telefon · Blockaktionen an der Tastatur

Beim Schreiben in einem Block ersetzt eine Reihe aus BasedIconButton die untere Navigation (seit 24. 12. 2026 eine einzige Reihe in voller Breite direkt auf der Tastatur, weiß, eine Linie oben; keine Kapsel, keine zweite Ebene). Sie rollt seitlich: Aufgabe, Liste, Überschrift, Erwähnung, Blockmenü, Fett, Kursiv, Unterstrichen, Einrücken, Ausrücken, Rückgängig. Rechts steht fest „Hide keyboard“. Was am Cursor gilt, steht gedrückt. Die graue Leiste von iOS darüber ist abgeschaltet (`BasedWebView`). Jedes Ziel hat mindestens 44 × 44 pt. Ein Tipp erhält die Schreibposition. Ist Text markiert, liegt die Formatleiste des Editors auf derselben Reihe statt über dem Text. Die bestehenden Menüs für Blöcke („/“) und Erwähnungen („@“) liegen in voller Breite unmittelbar auf der Reihe, höchstens fünf Zeilen, und haben einen eigenen Rollbereich. Der übrige Platz bleibt dem Dokument. Beim Schließen der Tastatur kehrt die Navigation zurück.

Bei weniger als 150 CSS-Pixeln sichtbarer Höhe nimmt die offene Auswahlliste kurz den Platz der Tasten ein. Damit bleiben ein vollständiger Treffer und eine Zeile des Dokuments sichtbar. Nach der Auswahl erscheinen die Tasten wieder.

### „/“ im Eingabefeld (24. 12. 2026)

Auf Home öffnet „/“ am Anfang des Felds eine Liste (`useComposeCommands.tsx`): was „New“ anlegt, dann die eingeschalteten Skills als Anfang des Auftrags („Use the skill …: “). Sie sieht aus wie die Liste von „@“ und gehorcht denselben Tasten (↑/↓, ↩ oder Tab, Esc), der Fokus bleibt im Text. Höchstens acht Treffer; passt nichts, geht der Text wie jeder andere hinaus. Der Chat behält seine eigenen Befehle (`SlashMenu`), zeigt sie aber in derselben Liste, nie zwei zugleich. Am Telefon sind beide Listen so breit wie das Feld, Zeilen 44 px, ohne Tastenhinweise; beim Tippen klebt das Feld auf der Tastatur, Modellwahl und Hinweis treten solange zurück.

### Netzstatus am Telefon

Wenn das Gerät kein Netz meldet, steht „Offline“ als ruhiger Status in der Textgröße der Oberfläche über der unteren Navigation. Während der Eingabe bleibt der Hinweis oberhalb der Tastatur im Seitenfluss. Er nimmt keinen Fokus und verschwindet bei Netzrückkehr. Der Zustand des Abgleichs mit dem Server steht weiter in „Sync & server“.

### Gemeinsame Zuweisung und Rückverweise

„Assign to agent…“ öffnet dasselbe BasedDialog auf einer Seite, an einer Person, in einer Aufgabe und im Mailverlauf. Die Auswahl verwendet BasedPicker, die Anweisung ein BasedTextArea. Die beschriftete Aktion „Assign“ erfordert eine selbst eingegebene Anweisung. Die Ansicht eines Laufs öffnet sich erst nach „Open run“. Ohne eingeschaltete Agenten oder mit Lesezugriff entfällt die Aktion.

Auf Seiten mit Rückverweisen aus Beiträgen zeigt „Connected“ unter den Seitenverweisen die Quellen und einzelne Sprungziele als BasedLinkRow. Bei langen Titeln stehen die vier zuletzt geöffneten Seiten auf dem Telefon untereinander. Die vollständigen Namen sind zugänglich. Auf Home steht die Eingabe vor den Projektvorschlägen.

### Ergänzung zu Abschnitt 4 · Gemeinsame Arbeitsflächen (18.12.2026)

| Baustein in @based/ui/astryx | Einsatz |
| --- | --- |
| BasedPageHeader | Pfad mit Verlauf, Titel und Platz für eine Hauptaktion mit BasedButton und keys. Bei Dokumenten bleibt der Titel editierbar. |
| BasedToolbar | Benannte Werkzeuggruppe in Lesereihenfolge. Tab erreicht jedes Ziel. In engem Platz bleiben alle Aktionen erreichbar. |
| BasedListRow | Titel, optionaler Stand und Zuständigkeit, ergänzender Text, Zeit und Aktionen. Tasten über BasedButton. Dichte nach der Höhe von md. |
| BasedTableRow und BasedTableCell | Semantik und Auswahl des Rasters. Die Datenbank liefert Position, Breite und Inhalte. Die Höhe folgt demselben Dichtewert wie die Liste. |
| BasedDetailPanel | Titel und Felder in dieser Reihenfolge für Vorschau und Vollseite. RowProperties verwendet CellView und CellEditor in beiden Fällen. |
| BasedEmpty | Bei neuen Leerzuständen genau ein nächster Schritt mit BasedButton. Bestehende zweite Aktionen bleiben bis zur Prüfung ihres Bereichs erhalten. |
| BasedDialogFooter | Aktionen bleiben im Dialog erreichbar, Hauptaktion zuletzt. Bei Platzmangel umbrechen. |
| BasedKeys und BasedHints | Eine flache Kappe pro Kombination, in der Fläche über AreaKeys. Auf Touch bleibt die Leiste verborgen. |

### Ersetzte Varianten der Arbeitsfläche

- PageView und AreaTopbar ersetzen ihre doppelten Verlaufsknöpfe und den aktuellen Pfadteil durch HistoryButtons und BasedPageHeader.
- RowPeek ersetzt seine eigenen Drawer- und Dialograhmen durch BasedDetailOverlay. RowPeek und PageView verwenden für Titel und Eigenschaften BasedDetailPanel und RowProperties.
- TableLayout verwendet BasedTableGrid, BasedTableRow und BasedTableCell für das bisher von Hand beschriftete Raster. Ein reines Lesebeispiel hat Tabellenrollen.
- BasedEmpty ersetzt seinen eigenen Astryx-Knopf samt zweiter Implementierung der Tastenkappe durch BasedButton. Die beiden bestehenden Nebenaktionen in PlansView und CustomersScreen bleiben bis zur Bereichsprüfung erhalten.
- BasedDialog verwendet für alle Aktionszeilen BasedDialogFooter. BasedHints und BasedKeys bleiben die gemeinsame Leiste und Tastenkappe. BasedListRow übernimmt nun auch Stand und Zuständigkeit.

### D5 · Auswahl beim Schreiben und Verweise

- Bei / und @ bleibt der Fokus im Schreibfeld. Die Eingabe steuert die Auswahl in `BasedMenuOption`, der Variante des Menüs für den Editor. Das ausgewählte Ziel zeigt `BasedKeys`. Nach Größenwechsel und ↑/↓ nur die Liste rollen. Gleicher Eintrag im Design-Kit unter „Editor menu“.
- `BasedPageHeader` zeigt den Pfad. Enter öffnet die Auswahl, Umschalt+Enter den Vorfahren. Die Zielzeile öffnet mit Enter. Vollständige Namen im Hinweis.
- Verlinkte und unverlinkte Erwähnungen verwenden `BasedLinkRow` mit Eingabetaste bei Fokus. „Link“ liegt daneben. Aufgabenseiten und Vorschau teilen `TaskActivity` mit `BasedToolbar`, `BasedTextArea` und der Sendetaste.

### Feld mit Einträgen (22.12.2026)

`BasedTokenField` in `@based/ui/astryx` ist das Feld für mehrere Einträge mit Vorschlägen beim Tippen: Empfänger einer Mail
(`mail/RecipientField.tsx`), später Teilnehmer und Tags. Es sieht aus wie das einzeilige Feld (dieselbe feine Kante, derselbe
eine Fokusrahmen; im Schreibblatt der Mail ohne Kante wie „Subject“). Jeder Eintrag ist ein Chip in Höhe `sm` mit „×“; lange
Listen brechen im Feld um. Der Fokus bleibt im Feld: Tippen öffnet darunter das Menü (Einblendung „Menü/Popover“), jede Zeile
zeigt den Namen und darunter in `description` die Adresse; ↑/↓ bewegen die Wahl, Eingabe übernimmt, Escape schließt. Komma,
Semikolon, Einfügen und Verlassen des Feldes machen aus gültigem Text einen Eintrag, ungültiger Text bleibt stehen und wird
beim Absenden am Feld gemeldet. Rücktaste im leeren Feld nimmt den letzten Eintrag weg. Gleicher Eintrag im Design-Kit
unter „Form fields“.

### Eigenschaften einer Seite und Projekt als Seite (24.12.2026)

Elija 24.12.2026 zur Projektseite: „eher auch wieder wie so 'ne Seite … die man bearbeiten kann“, das Eingabefeld „wie bei
Overview“. Ein Ding mit eigenem Screen (Projekt) ist eine Seite in **einer Spalte** (höchstens 46rem, eine linke Kante für
Titel, Eigenschaften, Text und Zeilen), keine Seitenspalte, keine Kennzahlen-Leiste.

- **Titel und Untertitel** sind Text, der beim Anklicken an seiner Stelle zum Feld wird: `BasedEditableText` zeigt, 
  `BasedInlineName` schreibt. Enter und Verlassen speichern, Escape verwirft. Leer steht gedämpft die Aktion („Add a goal“).
- **Eigenschaften** stehen als `BasedPropertyRow` darunter: Höhe `md`, links gedämpft der Name, rechts der Wert, keine
  Fläche, keine Kante. Eine Auswahl ist `BasedMenu` in `ghost` mit dem Wert als Beschriftung, ein Betrag oder Text
  `BasedEditableText`. Geändert wird in der Zeile, nie in einem Fenster. Steht so ein Text zwischen Menüs mit
  Pfeil (Budget), trägt er am Mac dahinter das Zeichen „edit“ (`mark`), sonst sähe er wie eine feste Angabe aus. Seltenes bleibt unter „More“.
- **Wie weit** ist eine Aussage in der Zeile „Progress“ mit `ProgressCircle` davor („3 of 8 tasks done · Beta 12 Jan, on track“).
- **Abschnitte** (Now, Tasks, Milestones, Connected, Activity) sind Überschrift `t-section` plus Zeilen mit `StatusCircle`.
  Ein leerer Abschnitt erklärt sich nicht in einem Absatz: er fehlt oder zeigt nur seine eine Aktion („Add milestone“, „Link…“).
- **Der Text** der Seite steht eingebettet zum Schreiben da; gibt es noch keine Seite, steht „Write something…“, und die Seite
  entsteht erst mit dem ersten Schreiben.
- **Das Eingabefeld** an den Hauptagenten steht unten fest (außerhalb des rollenden Inhalts), in der Form von Home und mit
  den Kanten der Spalte. Ist das Ding geschlossen, steht dort ein Satz und „Reopen“.

Gleicher Eintrag im Design-Kit unter „Page properties“.

**Personen und Firmen genauso** (28.12.2026; Elija: „people usw sollen alle so wie Seiten aufgebaut sein“;
`apps/web/src/customers/CustomerScreen.tsx`): eine Spalte statt Reitern und Formular. Kachel, Name, Aktionen, Eigenschaften,
Text der Seite, dann Abschnitte (Personen, Aufgaben, Mails, Aufnahmen, Dateien, Beziehungen, Pipelines, Connected, private
Notiz, Timeline).
Seit 1. 1. 2027 stehen leere Felder nicht als Zeilen da, sondern unter „Add detail“; die Wahl öffnet das Feld. „Last contact“ fehlt ohne Kontakt.

- Was man mit einem Wert tut, steht als `ghost`-Knopf dahinter: „Open“ an Firma und Website, „Log contact“ an „Last contact“.
- Ein mehrzeiliger Wert (Beschreibung) ist `BasedInlineName` mit `multiline`: Enter speichert, ⇧Enter bricht um. `saveOnUnmount`
  speichert auch, wenn die Seite zugeht, während noch geschrieben wird.
- Zeilen stehen ohne Kasten auf der Kante der Seite; nur die Fläche unter dem Zeiger ragt um den Innenabstand hinaus.
- Die Ziffern springen zum Abschnitt (9 zum letzten). Wer aus einem Abschnitt etwas öffnet, landet mit „Zurück“ wieder dort.

### Projekt löschen (26.12.2026)

- **Von Hand:** letzter Punkt im Menü des Projekts, abgesetzt und rot: „Delete project…“ (Home-Zeile, Projektliste,
  Projektseite). Danach `BasedConfirm` „Delete the project “X”?“ mit „Delete project“ und „Cancel“.
- **Über den Agenten:** eine Karte mit derselben Frage, denselben Sätzen und „Delete project“ (`danger`) neben „Keep
  project“ (`ghost`). Schreibt man dieselbe Bitte noch einmal, bleibt es bei dieser Karte.
- **Die Sätze** kommen immer aus `trashLines` (@based/brain): was mitgeht, was bleibt, was anhält. Nur, was es an diesem
  Projekt gibt; kein eigener Text im Screen.
- **Danach:** Hinweis mit „Undo“. Chat und Projektseite bleiben stehen und sagen „“X” is in the Trash“ mit „Restore
  project“. Im Papierkorb steht das Projekt als eine Zeile; seine Seite, Läufe und Anfragen stehen nicht einzeln da.

### Suchbare Auswahl mit Favoriten

`BasedQuickPicker` in `@based/ui/astryx` erweitert die Auswahlpille für lange Listen im Chat, in Einstellungen und im Agentendialog.
Die Pille zeigt die aktive Wahl und ihre Kostenquelle. Im Menü bleibt der Fokus im Suchfeld. ↑/↓ bewegen das Ziel, Eingabe übernimmt,
Escape schließt und gibt den Fokus zurück. Das Häkchen und die ausgewählte Fläche bleiben bis zur Übernahme stehen.
Der Stern oder Alt+Eingabe sortiert die Wahl unter Favorites ein, ohne sie zu aktivieren. Ein Abschnitt enthält jeden Eintrag höchstens einmal.
Die Gruppe über der Liste benennt den Geltungsbereich. In der Chat-Eingabe öffnet Mod+Shift+M das Menü.
Vor jedem Modell, Abo und jeder KI-App steht das Logo des Anbieters (`ModelLogo`, `ModelName` aus `connections/ConnectionIcon.tsx`, 16 px,
in Kacheln 20 px), auch am Knopf der Auswahl (`icon`). Es ersetzt nie den Namen; ohne bekanntes Logo bleibt das allgemeine Symbol.

In der Modellwahl ist jeder Abschnitt ein Anbieter, in fester Reihenfolge (Abos, dann Anbieter mit Schlüssel, dann lokale
und eigene Server); Favoriten stehen darüber. Anbieter ohne Zugang stehen am Ende unter „Not connected“ mit dem Schritt,
der fehlt („Add an API key…“), und führen zu den Einstellungen. Eine Liste, die erst auf Wunsch geholt wird (Modelle
eines Anbieters), lädt beim Öffnen des Menüs (`onOpen`), nie im Hintergrund.
In einer Zeile geht der Name vor: er bleibt bis zu drei Vierteln der Breite ganz lesbar, die Beschreibung dahinter wird gekürzt.
Hat die Wahl eine zweite, abhängige Einstellung (Denkstufe eines Abo-Modells), steht sie als eigene Auswahlpille
(`BasedPicker`, „Thinking: High“) direkt rechts daneben und erscheint nur, wenn es etwas zu wählen gibt. Wird die
Leiste eng, kürzt zuerst der Modellname, dann zeigt der Freigabe-Modus seine Kurzfassung; die Denkstufe bleibt lesbar.
Im schmalen Chat bleibt alles in einer Zeile, außer das Modell kostet je Aufruf; was hineinkommt, steht dort unter „+“ (siehe „Eingabefeld an Based“).

### Schritte im Chat (24.12.2026)

Was ein Agent in einer Antwort tut, steht als Liste aus Zeilen, nicht als Karten (`StepRow` in `chat/ChatMessages.tsx`, Namen und
Zusammenfassen in `chat/steps.ts`). Eine Zeile ist `md` hoch und einzeilig: `StatusCircle` für den Stand, der Name in Klartext
(„Read mail“, „Run command“, nie der Werkzeugname oder „execute“), dahinter gedämpft das Ziel, das am Ende kürzt und ganz im
Hinweis steht. Ruft ein Agent ein Werkzeug über `run_tool` auf, heißt der Schritt wie das Werkzeug dahinter. Gleiche lesende
Schritte hintereinander sind eine Zeile mit „3 times“; Befehle ebenso, auch mit gescheiterten darunter („1 didn’t work“), und
derselbe Schritt, der am selben Ziel mehrmals scheitert. Bei einem Befehl ist das Ziel sein Zweck, wenn der Agent ihn nennt;
wartet er auf ein Ja, steht immer der Befehl selbst da. Schreibende Schritte bleiben einzeln, weil jeder sein „Undo“ hat. Ein
gescheiterter Zwischenschritt bleibt ruhig (Kreis `stopped`, „Didn’t work“ in `muted`), weil der Agent es meist anders versucht;
rot ist nur eine Antwort, die ganz scheitert. Einzelheiten (Befehl, Ausgabe, Fehlertext) klappen am Pfeil rechts auf, ohne
Codezaun; lange Befehle rollen dort in ihrem Block, die Zeile selbst wird nie breiter als der Chat.
Hat ein Schritt eine Seite, Zeile oder Datenbank angelegt, steht an seiner Zeile „Open“ vor „Undo“. Der Fehlertext eines
Based-Werkzeugs zeigt eine gedämpfte Zeile, der Rest klappt auf; die Ausgabe eines Befehls steht nur aufgeklappt da. Hat eine Freigabe keine Vorschau, steht dort der Befehl oder die
Angabe des Agenten im Wortlaut. Eine Mail zeigt vor Allow Konto, Empfänger, Betreff und Text (`ApprovalDetails`), darüber
„New here“, wenn jemand die zitierte Mail nicht hatte; Allow ist erst frei, wenn die Empfänger geprüft sind (`checked`),
und eine halbe Sekunde danach. HTML in einer Antwort erscheint als verkleinertes Standbild ohne eigene
Bildlaufleiste (`ArtifactThumb`), ein Klick öffnet die Vorschau. Zeichnet ein Skript mit, steht zuerst nur die Zeile mit „Show“ da,
weil Skripte erst in der geöffneten Vorschau laufen; danach zeigt der Chat das Bild, das dort zu sehen war (`chat/stills.ts`).

Seit 2. 1. 2027 steht jede Sache auch hier einmal:

- **Eine Freigabe ersetzt ihre Schrittzeile** (`chat/StepApproval.tsx`, wie am iPhone): der Satz mit dem Namen („Based wants to create
  page “Garden week”.“), dann was sich ändert, dann Deny und Allow, alles an der Kante des Satzes. Nennt die Vorschau nur den Titel
  aus dem Satz, entfällt sie. Danach steht an der Stelle wieder die Schrittzeile mit Ergebnis und „Undo“.
- **Die zugeklappte Zeile sagt, was getan wurde**, nicht wie viele Schritte es waren („Read 3 pages, 2 searches, 5 commands“,
  `chat/workSummary.ts`). Dieselbe Seite zweimal gelesen zählt einmal; ging alles um eine Sache, heißt sie beim Namen („Read page
  Garden week“). Solange Based arbeitet, steht das Erledigte gedämpft neben dem laufenden Schritt.
- **„N didn’t work“** zählt dort nur Befehle, die kein späterer Versuch zum selben Zweck nachgeholt hat; nachgeholte heißen „N retried“.
  Den Zweck nennt der Agent selbst, deshalb verschwindet kein Fehlschlag ganz. Aufgeklappt steht jeder an seiner Zeile.
  Passt der Zusatz nicht neben den Text, steht er darunter, an der Kante des Textes.
- **Eine Zeile aus mehreren Schritten nennt ihre Ziele** („Read page · Garden week, Watering plan“). Modell und Verbrauch stehen
  aufgeklappt einmal am Ende der Antwort, nicht vor dem ersten Schritt.
- **Am Telefon steht der Name unter der Handlung**, sobald daneben „Open“ und „Undo“ stehen (sonst blieben davon zwei Buchstaben). Die
  Zeile bleibt 44 px hoch. In der zugeklappten Zeile kürzt sich immer der Name, nie, was getan wurde.

Seit 1. 1. 2027: Änderungen mit „Undo“, gescheiterte
Werkzeuge und Entscheidungen bleiben immer sichtbar. Rückfragen stehen nur unter der Antwort. Der Ring für den Kontext (`ContextRing`)
erscheint erst über 50 %. In einem leeren neuen Chat fehlt „New chat“, und eine wartende Nachricht trägt kein Zustandswort.

### Gespräch mit dem Hauptagenten (28.12.2026)

„Main agent“ ist die oberste Zeile über den Chats (`BasedNavRow`, rechts der Kreis, solange er arbeitet oder fragt). Das
Gespräch (`chat/MainConversation.tsx`) sieht aus wie ein Chat; was gesagt ist, lässt sich kopieren und vorlesen, nicht
umschreiben. Ein Auftrag im Hintergrund ist eine Zeile mit Kreis, Name und Stand (`BasedLinkRow`, der Klick öffnet den Lauf),
darunter sein Ergebnis. Freigaben stehen unter der Antwort (`RunApproval`), Aufträge von Home wie im Chat eines Projekts
(`RequestEntry`). Was mitgeht, steht mit Zeichen und Namen im Feld über dem Text, die Modellwahl in dessen Leiste (am Telefon
darüber). Im leeren Gespräch stehen unten zwei Fragen zu dem, was offen ist; ein Klick stellt sie. Neben dem Inhalt hat der Kopf nur
„More“ (dort „Other chats“ und „New chat“), volle Größe und Schließen. Eine zweite Nachricht sagt „Next, after the answer above.“ Alles trennt nur Abstand.

### Agenten, Squads, Routinen und Pläne (1. 1. 2027)

- **Zeitpläne in Worten** („Daily at 09:00“, „Weekdays at 08:00“, `scheduleInWords` in `packages/brain`). Die Kurzschrift steht nur im
  Feld, in dem man sie schreibt. Am Telefon hat die Zeit eine eigene Zeile, die Aktionen stehen im Menü der Zeile.
- **Squads** gibt es einmal, als Karte. Leere Gruppen, „Ready“ und „Not started“ schweigen; sie bleiben für Vorlesehilfen.
- **Analytics** bietet nur Messwerte an, zu denen es Werte gibt. „Runs“ und das Gewählte bleiben.
- **Ein Lauf** heißt im Pfad wie seine Aufgabe, nie „Run“.

### Rückfragen im Chat (26.12.2026)

Fragt ein Agent am Server um Erlaubnis (`tools/requests.ts`), steht der Schritt als „Asked for approval“ da, mehrere als eine
Zeile. Beantwortet wird unter der Antwort (`ChatRequests` in `chat/ChatRequests.tsx`), sobald sie fertig ist; vorher steht dort nur,
wie viele es sind. Jede Rückfrage ist eine `BasedApproval` mit ihren Einzelheiten. Nur mehrere Seiten für den Papierkorb, der sich
zurücknehmen lässt, stehen zusammen: Frage, eine Zeile je Seite mit `BasedCheck`, Titel, Ort und „Open“, darunter „Deny all 9“ und
„Allow all 9“. Ohne Haken bleibt eine Rückfrage offen, die Knöpfe nennen dann die Zahl („Allow 8“). Sie haben keine Tasten, damit ein
Y nicht viele Seiten trifft. **Ein Klick gilt nur dem, was gerade zu sehen und angehakt ist:** Ab sieben Seiten steht statt der
Antworten zuerst „Show all 9 to decide“; ändern sich die offenen Rückfragen, nimmt eine Sekunde lang nichts eine Antwort an (Doppelklick);
ein Haken verfällt, wenn sich seine Rückfrage ändert; Y und D gelten nur einer Freigabe, von der man den Wunsch oder die Knöpfe sieht; stehen Einzelheiten dazwischen, müssen es die Knöpfe sein. Wer fragt, steht
immer da, bei Einzelnem auch, was das Erlauben auslöst. Endgültig löschen, senden und teilen gibt es nur einzeln. Titel und Ziel kommen aus dem Record, nie aus
dem Text des Agenten, und die Antwort gilt nur der Fassung, die zu sehen war (`revision`). Danach steht je Ergebnis eine Zeile
(„Allowed“, „Denied“, „Didn’t work“). Dieselbe Rückfrage steht nur unter der letzten Antwort, die sie nennt.
Der Verlauf rollt über die ganze Breite der Fläche; die Bildlaufleiste liegt an ihrem Rand, nicht mitten im Fenster.

### Zugang im Chat (28.12.2026)

Braucht ein Agent ein Passwort, einen Token oder einen SSH-Schlüssel, bittet er mit `secret_request`. Unter seiner fertigen
Antwort steht dann das geschützte Feld (`SecretAskCard` in `secrets/SecretForm.tsx`), ohne Kasten und ohne den Fokus zu nehmen:

- `StatusCircle` „needs“, „Sign-in needed: Name“, darunter der Grund des Agenten. **Wofür der Zugang gilt, kommt vom Server**
  und steht halbfett über den Knöpfen, nie nur im Text des Agenten.
- Ein `BasedField` vom Typ `password` nimmt Schlüssel und Passwort; bei SSH darunter „Choose key file…“. Die Passphrase
  erscheint erst, wenn der Schlüssel eine hat. Fehler stehen am Feld, das Getippte bleibt.
- Haken „Use without asking me each time“, aus. Die Folge steht dabei.
- Rechts „Not now“, dann als einziger blauer Knopf „Save and continue“ (der Agent macht gleich weiter) oder „Save“. Danach
  bleibt eine Zeile: „Saved Web server“ oder „Not shared“.
- Selbst hinterlegen: „More → Hand over a password or key…“ öffnet dasselbe Formular über dem Eingabefeld
  (`BasedInlineForm`), in der iPhone-App als Blatt. Verwaltet wird unter Settings → Connections → Passwords and keys.
- Steht in einer Nachricht ein Schlüssel im Klartext, hält der Chat einmal an: „Send anyway“ oder „Store safely…“. Erst wenn
  er sicher liegt, ersetzt sein Name ihn im Entwurf.
- Kein Wert erscheint je wieder: kein „anzeigen“, kein „kopieren“, auch nicht in den Einstellungen.

**Aus einem Tresor** (`secrets/VaultPick.tsx`). Ist einer verbunden, steht „Choose from vault…“ neben „Choose key file…“,
im freien Formular ganz oben. Es öffnet an dieser Stelle ein Suchfeld mit Trefferliste (`BasedLinkRow` als `option`), kein Fenster:

- Was zum Ziel passt, steht vorn und ist gewählt: Enter genügt. Pfeile wandern, Escape schließt nur die Auswahl.
- Höchstens 50 Zeilen, darunter „13 more. Type to narrow the list.“ Bei mehreren Tresoren steht darüber ihr `BasedPicker`.
- Danach steht statt des Feldes „From Vaultwarden: Web server key“ mit der Wahl des Feldes und „Use something else“. Der
  Fokus geht mit. Das freie Formular übernimmt Name, Ziel und Benutzer; alles bleibt änderbar.
- Verbunden wird unter Settings → Connections → Password vaults (`secrets/VaultForm.tsx`): erst die Art, dann nur deren
  Felder, darunter, was der Server damit öffnen kann. „Sign in again…“ fragt nicht mehr nach dem Ort.
- „Disconnect…“ nennt die Zugänge, die mitgehen.

### Unterbrochen und gescheitert (24.12.2026)

Im Verlauf gibt es höchstens ein „Retry“: an der letzten Antwort. Frühere gescheiterte Antworten sind eine gedämpfte Zeile
„This answer failed.“. Ist der Server mitten in der Antwort weg, heißt der Stand „Waiting for your server“ und die Antwort läuft
danach weiter; hat er neu gestartet, steht „The answer was interrupted“ mit „Retry“, und der schon gezeigte Text bleibt. Eine
Antwort ohne Ende (App geschlossen) zeigt „This answer didn’t finish“; ein Schritt, der dabei noch lief, steht als „Not confirmed“
da, und ändert oder verschickt er etwas, sagt der Hinweis, dass man vor „Retry“ nachsehen soll. Arbeitet ein anderer Chat weiter, trägt seine Zeile im
Verlauf den Statuskreis mit „Working…“ oder „Needs approval“; eine wartende Freigabe dort meldet eine Zeile über dem Feld.

### Eingabefeld an Based (25.12.2026)

Elijá: „das caht feld vom home ding ist arsch gemacht“. Home, Projektseite und Chat haben dasselbe Feld (`components/Composer.tsx`,
Form in `styles.css` „Ein Eingabefeld überall“); die runde Zeile mit Knöpfen neben dem Text gibt es nicht mehr.

- **Zwei Zeilen, mehr nicht** (1. 1. 2027, Elijá: „komplett voller unnötigen beschreibungen und nicht mit usable element“): oben der
  Text, darunter **eine** Zeile Knöpfe. Links, was hineinkommt („@“, Anhang, Zeitplan), rechts Projekt, Modell und Rechte, dann Diktat,
  Stop und Senden. Reicht die Breite nicht, rücken die Auswahlen neben Senden in eine zweite Zeile; kein Name wird gekürzt.
- **„+“ im schmalen Chat** (2. 1. 2027, `components/ComposerAdd.tsx`; Apple HIG „Toolbars“: was seltener gebraucht wird, rückt bei
  wenig Breite ins Überlaufmenü): Ist das Feld höchstens 28rem breit (Seitenleiste, Telefon im Browser), stehen „Mention…“, „Attach
  files…“, „Schedule…“ und „Project…“ in einem Menü. Modell, Rechte, Diktat und Senden bleiben, in einer Zeile; dort kürzt ein langer
  Modellname am Ende. **Ziel und Kosten werden nie gekürzt** („Remote · May charge“, „OpenAI API“; `note` am `BasedQuickPicker`):
  Passt das nicht daneben, bekommt die Leiste eine zweite Zeile. „@“, „/“, Einfügen und Hineinziehen gehen weiter ohne Umweg. Nur der
  Chat gibt dem Feld dieses Menü (`addMenu`); Home, Projektseite und das Gespräch mit dem Hauptagenten behalten ihre einzelnen Knöpfe.
- **Nur Bedienbares.** Was ohnehin gilt, steht nicht da: kein „General chat“, kein „Main agent · Ask before edits“, kein Satz zum
  Warten. Abweichendes schon (ein anderer Agent, andere Rechte), der volle Name steht im Tooltip und im Menü des Modells. Ohne Modell
  steht an dessen Platz „Set up a model“, sonst nirgends. Gestörtes (Server weg, Anmeldung abgelaufen) meldet weiter eine Zeile im Feld.
- Sprache und Dienst des Diktats: Umschalt-Klick oder Rechtsklick auf das Mikrofon. Ein eigenes Zahnrad gibt es nur am Telefon,
  im schmalen Chat steht es als „Dictation settings…“ unter „+“.
- Alle Auswahlen darin sind ruhige Knöpfe ohne Rand und Fläche in `muted`; Senden ist der eine gefüllte.
- Das Feld zeichnet keine eigenen Menüs (28. 12. 2026): Modell, Denkstufe und Rechte sind `BasedPicker` und `BasedQuickPicker` von
  außen, „/“ und „@“ `BasedFieldList`. Die Rechte („Permission“) zeigen Name und Erklärung je Zeile; wird der Chat schmal, steht auf
  dem Knopf die Kurzfassung (`short` der Option, „Ask first“).
- Radius `radius-xl`, feine Kante, auf Home und Projektseite dazu `shadow-float`. Der Fokusrahmen gehört dem Text; hat ein Knopf
  den Fokus, trägt nur er ihn.
- Das Feld wächst bis acht Zeilen, höchstens 28 % der Fensterhöhe, immer auf ganze Zeilen; danach rollt der Text. Ändert sich die
  Breite, wird die Höhe neu gemessen. Was auf Home dahinter liegt, lässt sich ganz darüber hinaus rollen.
- Im schmalen Chat steht der kurze Name des Modells („Opus 5.6“), was es kostet und woher es kommt im Menü.

### Chat als Fläche (24.12.2026)

Das Chat-Panel ist eine volle Fläche bis zum Fensterrand mit einer Linie zur Hauptspalte, keine Karte. Sein Kopf ist so hoch
wie die Kopfzeile daneben, die Linien treffen sich. Im Kopf: Titel, Verlauf, neu, „More“, „Open full size“ (zurück:
„Open as side panel“, Taste Shift+Mod+J) und Schließen. Der Griff für die Breite liegt auf der Linie und zeigt sich erst unter
dem Zeiger. Er endet, wo der Hauptspalte 480 px bleiben; das Panel springt beim Ziehen nie über den Inhalt (dafür gibt es
„Open full size“). Schweben tut es nur, wenn daneben nicht einmal 360 px frei sind. Direkt über dem Eingabefeld steht eine Zeile: links Art und Name des Geöffneten
(„Mail “Betreff”“, `useViewDetail` in `chat/viewContext.ts`), ohne Aktionen daneben. Ist auf der Seite Text markiert oder sind Blöcke ausgewählt, steht dort der Anfang davon („“a key to the shed.”“,
„“…” and 2 more blocks“) und der Wortlaut geht mit der Nachricht mit; „Ask in chat“ (Formatleiste, Leseleiste, Blockmenü, Mod+J) führt
mit der Markierung ins Eingabefeld. Solange der Chat sie bekommt, bleibt die Stelle auf der Seite in `--selection-bg` gefärbt; ein
Klick auf die Seite lässt sie los. „Schedule“ ist ein Symbol in der Werkzeugzeile neben „@“, im schmalen Feld ein Eintrag unter „+“. Das Eingabefeld hat einen Rahmen wie auf Home;
Modell und Erlaubnis sind Knöpfe ohne eigene Fläche, Senden ist der eine gefüllte runde Knopf, Stop sein leeres Gegenstück.
Im schmalen Panel steht die Erlaubnis als kurzes Wort neben dem Schild („Ask first“), am Telefon ohne Schild, nie nur als Symbol. Unter einer
Nachricht steht „About Mail “Betreff”“, wenn etwas Bestimmtes offen war und es sich gegenüber der Nachricht davor geändert hat;
der Klick führt dorthin. „Jump to latest“ ist ein runder Symbol-Knopf am rechten Rand der Lesespalte; eine eigene neue Nachricht
holt den Verlauf von selbst ans Ende. Der Verbrauch in Tokens steht im Menü „More“, nicht am Feld.

Am Telefon gibt es kein Chat-Panel: Was es am Rechner öffnet („Open in Chat“, „Ask Based“ bei einem Kunden), führt dort in den
Bereich Chat. Über einem Schirm aus SwiftUI bekommt das Web keinen Finger; was dort läge, ließe sich nicht schließen.

### Browser der Agenten (28.12.2026)

`chat/AgentBrowserPanel.tsx`, geöffnet an einer Rückfrage („Open browser“ beim Übergeben, sonst „Show page“) oder „Show“ in Settings → Agents. Ein breites Seitenblatt:
im Kopf wessen Browser und welche Website, darunter das Bild der Seite im Verhältnis 16:10, unten eine Zeile mit dem Stand und
einem Knopf. Sieht man zu, heißt er „Take over“ und das Bild nimmt keine Klicks an; hat man übernommen, heißt er „Hand back“,
das Bild trägt den Fokusrahmen, und Maus, Rad und Tasten gehen an die Seite. Es gibt keine nachgebaute Adresszeile: Der Agent
öffnet Seiten, der Mensch hilft an der offenen weiter. Rückfragen zum Senden zeigen „Website“, „Button“ und „Sends“ so, wie die
Seite sie hat, nie die Kennungen dahinter.

### Eigene Apps (28.12.2026)

Apps stellt man aus Seiten und Bausteinen zusammen (`apps/web/src/apps/`). Sie stehen in der Leiste unter „Apps“ und in der Library.
- **Ansehen:** weiße Fläche mit Haarlinien. Links die Liste (16rem, eine Fokusstelle, Pfeile oder J/K), rechts Name und Bausteine
  in zwei Spalten, jeder mit Überschrift `t-section`. Ab 38rem Inhalt zwei Spalten, darunter eine. Unter 44rem steht entweder die
  Liste oder der Eintrag da, mit Zurück am Namen. Datenbanken zeigen hier keine Werkzeuge (`inApp="use"`), Formulare nur zum Ausfüllen.
- **Bauen:** „Edit app“ (F2) wird an derselben Stelle zu „Done“. Nur dann haben Bausteine einen Rahmen; der gewählte trägt `accent`
  und ist als einziger bedienbar. Rechts (18rem) `BasedSwitcher` Blocks, Page, App. Alles gilt sofort, ⌘Z nimmt es zurück, kein „Save“.
- **Ziehen** am Kopf des Bausteins oder aus der Liste „Add a block“; die Einfügelinie ist `marker-width` breit. Dasselbe ohne
  Maus: Pfeile wandern, ⌥↑/⌥↓ verschiebt, ⌫ entfernt, Enter wählt.
- **Leerer Bereich:** Bild, Titel und Anfänge als ein mittiger Block. Ein Baustein, dem nur eine Verbindung fehlt, zeigt nur deren Knopf.
- **Leer** sagt jeder Baustein in einem Satz, warum: nichts gewählt, keine Mailadresse, kein Konto, keine Relation, Datenbank gelöscht.
