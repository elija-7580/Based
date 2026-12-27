# Tastatur überall

Stand 24. 12. 2026. Ziel (Elija): die ganze App lässt sich ohne Maus bedienen, und man sieht jederzeit, welche
Tasten an der Stelle gelten, an der man gerade ist.

## Die Teile

| Teil | Datei | Was es tut |
|---|---|---|
| Tastatur-Register | `apps/web/src/shell/keymap.ts` | Jede Taste der App an einer Stelle: Kennung, Beschriftung, Tasten, Stelle (`scope`), Abschnitt. Quelle für Übersicht, Kurzanzeige und Mac-Menü. |
| Gemeinsame Belegung | `packages/ui/src/actionKeys.ts` | Dieselbe Handlung, dieselbe Taste in jedem Bereich. Die eine Stelle, an der eine dieser Tasten steht. |
| … in der Web-App | `apps/web/src/shell/actionKeys.ts` | Drückt den sichtbaren Knopf mit dieser Taste, öffnet „More“ und die Suche der offenen Fläche. |
| ⌘Z überall | `apps/web/src/shell/pageUndo.ts`, `components/PageUndo.tsx` | Ein Verlauf für die ganze App: zurücknehmen und wiederholen. |
| Schreibweise | `packages/ui/src/keys.ts` | „Mod+Shift+K“ lesen, anzeigen (⇧⌘K / Ctrl+Shift+K), mit Ereignissen abgleichen, als Menü-Kürzel schreiben. |
| App-Kürzel | `apps/web/src/shell/shortcuts.ts` | Taste → Aktion für alles, was überall gilt (unverändert der Ort der Verarbeitung). |
| Pfeiltasten | `apps/web/src/shell/arrowNav.ts`, `packages/ui/src/spatial.ts` | Fokus zum nächstgelegenen Bedienelement in Pfeilrichtung; Seitenleiste als eine Liste; ⇧F10 = Kontextmenü; verlorenen Fokus zurückholen. |
| Übersicht | `apps/web/src/components/ShortcutSheet.tsx` | ⇧⌘/ (⌘?), Hilfe-Menü, ⌘K „Keyboard shortcuts“. Durchsuchbar. |
| Kurzanzeige | `apps/web/src/components/ShortcutHud.tsx` | ⌘ lange halten: jede Taste steht an ihrem Bedienelement, dazu die Tastenleiste am Fuß. In Ruhe steht nirgends eine Taste. |
| Mac-Menü | `apps/desktop/src-tauri/src/menu.rs` | File, Edit, View, Go, Help mit denselben Kürzeln. Ein Klick schickt `desktop://command`; die Oberfläche drückt dann die Taste des Eintrags selbst (`shell/commands.ts`) – ein Weg für Taste und Menü. |

## Dieselbe Handlung, dieselbe Taste (24. 12. 2026)

Elijá: „die Tastaturbedienung deutlich einheitlicher … Agents, Tasks, People, Inbox, allem Möglichen.“

| Handlung | Taste | Beispiele |
|---|---|---|
| Anlegen | N | New task, New person, New event, Upload files, Compose |
| Erledigen, archivieren | E | Home, Inbox, Tasks, Mail, People |
| Zurücknehmen, wiederholen | ⌘Z, ⇧⌘Z | überall; Z drückt „Undo“ am Hinweis |
| Zuweisen | A | Home, Tasks, GitHub-Issues, Mail, People, Agents |
| Auswählen, bis hier, alles | X, ⇧X, ⌘A | alle Listen |
| Suchen | / oder ⌘F | Suchfeld des Bereichs; ohne eines öffnet / die Suche über alles |
| Umbenennen, bearbeiten | F2 | Tasks, Drive, People, Meetings, Projekt, Plan |
| Löschen, Papierkorb | ⌫ | Drive, Mail, Meetings, People, Kalender |
| Mehr | . | „More“ im Kopf oder am gewählten Eintrag |
| Based fragen, Idee ablegen | I, Q | Home, Meetings, People; Q in Home, Inbox, Kalender (Quick entry) |
| Freigabe: erlauben, immer, ablehnen | Y, ⇧Y, D | Home, Inbox, Chat, Lauf, Squad |

Ein Bereich darf eigene Tasten haben, aber keine dieser Tasten für etwas anderes nehmen; `keymap.test.ts` prüft das.
Ausnahme ist das Whiteboard mit seinen Werkzeugtasten.

**⌘Z nimmt überall die letzte Aktion zurück**, auch wenn der Hinweis schon weg ist oder man den Bereich gewechselt
hat; ⇧⌘Z wiederholt sie. Im Text gehört ⌘Z dem Text. Steht eine Datenbank auf dem Bildschirm, geht die jüngere
Änderung vor. Wer etwas löscht, archiviert, erledigt oder verschiebt, meldet den Rückweg an: `runUndoable` für Befehle
an den Speicher, `offerUndo` für alles andere (Server, Mail). Was nicht mehr geht (Mail ist gesendet), sagt `valid`.
Ein Tastendruck nimmt einen Schritt zurück, gehalten bleibt es bei dem einen. Scheitert er (Netz weg), bleibt er der nächste;
nach dem dritten Fehlschlag gibt er den Weg frei. ⌘Z nach „Assign“ nimmt nur den eben ergänzten Zuständigen zurück.

## Regeln

- Neue Taste: dort verarbeiten, wo sie gilt, **und** im Register eintragen. `keymap.test.ts` prüft, dass an einer
  Stelle keine Taste doppelt liegt, dass die App-Kürzel des Registers ihre Aktion auslösen und dass `menu.rs` genau
  die Menü-Einträge des Registers nennt (Kennung, Beschriftung, Kürzel, Reihenfolge).
- Taste zu einem sichtbaren Knopf: `keys` am Knopf und `useScreenKeys` am Bildschirm (`shell/screenKeys.ts`), sonst
  nichts. Die Kappe ist die Belegung. Ohne Knopf (Reiter, F2, ⌫) kommt die Taste über das zweite Argument dazu.
- Pfeiltasten gehören zuerst dem Element: Textfelder, Editor, `role=grid`, `role=menu`, `role=application`, Canvas
  behalten sie. Wer Pfeile selbst verarbeitet, ruft `preventDefault()`. Bereich ganz ausnehmen: `data-arrow-nav="off"`.
- Jedes Bedienelement ist ein echter Knopf/Link oder hat `tabindex` und eine Tastaturaktion. Zeilen, die nur per
  Pfeil erreichbar sein sollen (Seitenbaum), bekommen `tabindex="-1"`.
- Schließt ein Menü, geht der Fokus an den Auslöser zurück. Fällt er doch auf die Seite, holt ihn die nächste
  Pfeil- oder Tab-Taste zurück.
- ⌘/ gehört im Editor dem Blockmenü (wie Notion); die Übersicht liegt deshalb auf ⇧⌘/. ⌘0 bleibt dem Browser-Zoom;
  „in die Seitenleiste und zurück“ ist ⇧⌘E.

## Offen

- Whiteboard und Graph haben eigene Tasten, stehen aber noch nicht im Register.
- Kürzel selbst belegen (Einstellungen) – das Register ist dafür vorbereitet, die Verarbeitung noch nicht.
- Am Mac zu prüfen: Menüleiste (Klick und Kürzelanzeige), ⇧⌘/ gegen die Hilfe-Suche von macOS.

### Datenbank auf dem Mac und im Web

Bei Fokus in der ganzen Ansicht außerhalb von Texteingaben führt ⌥V zu den Ansichten. Mit ← und → wechseln, mit Enter die aktive Ansicht bearbeiten. ⌥F öffnet Filter, ⌥S Sortierung, ⌥G Gruppierung in gruppierbaren Ansichten, ⌥L die Suche und ⌥N eine neue Zeile. Außerhalb von Apple gilt Alt für ⌥.

In der Tabelle öffnet ⌥C den Spaltentyp. ⇧ und Pfeile markieren Zellen. ⇧Leertaste wählt die betroffenen Zeilen oder hebt die Wahl auf. In einem mehrzeiligen Zellbereich füllt ⌘D (Strg+D) jede bearbeitbare, einfügbare Spalte mit ihrem obersten Wert aus. Leere Werte löschen den Inhalt darunter. ⌘Z nimmt das gemeinsam zurück. Ohne Zellbereich dupliziert ⌘D wie bisher.

Auf Home öffnet Q „New idea“. Tippen und mit ⌘Enter oder Strg+Enter im Eingang speichern. H stellt den ausgewählten erledigbaren Eintrag auf Home in diesem Tab für eine Stunde zurück. Die Fälligkeit bleibt unverändert. ⌘Z holt ihn zurück. Auf einer Mailfreigabe öffnet Enter die Prüfung, ohne zu senden.

Mehrere Einträge auf Home (seit 24. 12. 2026): X wählt die Zeile, ⇧X wählt von der ersten gewählten bis hierher, ⇧J und ⇧K erweitern um eine Zeile, ⌘A wählt alles, was sich erledigen lässt, Esc hebt die Auswahl auf. Mit der Maus: ⇧Klick für einen Bereich, ⌘Klick für einzelne Zeilen. E erledigt die Auswahl. E gedrückt halten erledigt Zeile für Zeile. In beiden Fällen holt ein ⌘Z alles zurück.

Dasselbe gilt seit 25. 12. 2026 für Aufgaben in Calendar → List, für Tasks und für Listen, Boards und Tabellen jeder Datenbank mit Status: ⌘A, X, ⇧X, ⌘-Klick und ⇧-Klick wählen, E erledigt alle Gewählten, Esc hebt auf. Ein ⌘Z nimmt alles zurück.
Bei einem gescheiterten Unteragenten, einer Routine oder einem Schritt im laufenden Plan startet R den gewählten Lauf erneut.

### Schnellsuche am Desktop

⌘K (Windows und Linux: Strg+K; am Mac gehört ⌃ dem Text) zeigt unter den letzten Seiten die Bereichssprünge. G und danach der angezeigte Buchstabe gelten außerhalb von Textfeldern. Im Suchfeld öffnet ⌃⇧1 bis ⌃⇧9 (Strg+Umschalt+1 bis 9) den jeweiligen Treffer. Enter öffnet die Auswahl. → zeigt deren Aktionen, ← führt zurück. ⌘Enter öffnet in einem Tab, ⌥Enter daneben. In der eingeklappten Leiste bleiben sieben Namen bei 900 × 600 lesbar. ⌘\ schaltet den Baum um.

Auf einem Bereichsknopf öffnet Umschalt+F10 das Menü zum Anpinnen. ↑ und ↓ wechseln die Auswahl. Escape kehrt zum Bereichsknopf zurück.

### Seiten und Verweise

- Im Pfad öffnet Enter die Auswahl, Umschalt+Enter den fokussierten Vorfahren direkt. ⌘⇧U geht eine Ebene höher.
- Bei / und @ navigieren ↑ und ↓, Enter oder Tab übernehmen, Esc schließt. Die Schreibmarke bleibt im Text.
- ⌘⌥B springt zum ersten Rückverweis, Enter öffnet ihn. Gibt es nur lose Erwähnungen, springt ⌘⌥B zum Schalter und Enter klappt die Liste auf oder zu. Auf der Vollseite einer Aufgabe führt ⌘⇧M zum Kommentar, ⌘Enter schreibt ihn. Auf Windows und Linux steht Strg für ⌘.

### Eingang, Mail und Agenten

- Im Eingang und auf Home erfasst Q eine Idee. ⌘Enter speichert sie. Im Eingang öffnet Enter die abgelegte Idee oder das Original.
- In Mail blättern J und K. E archiviert und öffnet beim Lesen die nächste Unterhaltung. R antwortet, ⇧R allen, A weist zu, L markiert und Esc kehrt zur Liste zurück.
- Unter Agents wählt J die erste Zeile. A weist ihr eine Aufgabe zu. W öffnet die laufende Arbeit, sonst das letzte abgeschlossene Ergebnis.

### Meetings, People, Zeitachse und Kalender in Datenbanken (22. 12. 2026)

- **Meetings:** J und K wandern, Enter öffnet, / sucht, 1 und 2 wechseln zwischen Meetings und Sprachnotizen. In einer Aufnahme spielt die Leertaste, ← und → springen zehn Sekunden, < und > ändern das Tempo. 2 führt ins Transkript, dort gehen J und K von Absatz zu Absatz: Enter spielt ab dieser Stelle, T macht eine Aufgabe daraus. R nimmt auf und stoppt, O öffnet die Notizen, I fragt Based.
- **People:** 1 bis 4 wechseln zwischen Personen, Firmen, Follow-ups und Pipelines. Auf einer Zeile legt E ins Archiv (⌘Z holt zurück), M schreibt eine Mail. Auf der Seite einer Person stehen die Tasten an den Knöpfen; 1 bis 5 wechseln den Reiter, F2 springt in den Namen, ⌘Enter speichert. Esc fragt bei ungespeicherten Angaben nach.
- **Zeitachse:** ↓ führt vom Reiter oder der Seite zum ersten Balken, ↑ und ↓ gehen Zeile für Zeile, auch zu Balken außerhalb des Bildes. + und - zoomen, T geht zu heute, ⇧← und ⇧→ (oder [ und ]) blättern. U springt zu den Seiten ohne Datum, dort legt ⌥→ auf heute. L verknüpft: mit ↑ und ↓ die wartende Zeile wählen, Enter verbindet, Esc bricht ab.
- **Kalender einer Datenbank:** dieselben Tasten; + zeigt die Woche, - den Monat, U die Seiten ohne Datum.

In einer Datenbank mitten im Text gelten diese Tasten erst, wenn der Fokus in ihr steht.
