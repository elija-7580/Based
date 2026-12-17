<!-- SPDX-License-Identifier: AGPL-3.0-or-later
SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->
# Based · Arbeitsprotokoll Design · 18.12.2026

| Weg | Stand | Branch vorgesehen | PR | Nächster Schritt | Entscheidung | Fehlversuche |
|---|---|---|---|---|---|---|
| D1 · Bausteine | auf main, Restpunkte im Verlauf | design/system | [#261](https://github.com/elija-7580/Based/pull/261) | Restpunkte mit D3 und D6 prüfen | Felder aus derselben Quelle | siehe Verlauf |
| D2 · Datenbanken | Messung | design/databases | — | Ablauf mit 20 Zeilen messen | D1 verwenden | — |
| D3 · Heute | offen | design/home | — | Startansicht messen | eine Liste | — |
| D4 · Navigation | offen | design/navigation | — | Suche und Tastatur prüfen | Namen bei 900 erhalten | — |
| D5 · Seiten | offen | design/pages | — | Fokus beim Laden prüfen | Blockinhalt erhalten | — |
| D6 · Bereiche | offen | design/areas | — | Bereiche einzeln prüfen | keine neuen Boards | — |

## Verlauf

- Auftrag unverändert gesichert. Im Arbeitsverzeichnis lag kein Checkout.
- D1 · design/system von main 5b60cbfa. Regeln und Nachtberichte gelesen, Befunde vor #259 neu prüfen. Alle fünf Prüflisten verfügbar. Nach Abruf von main und astra/owner-report keine Automation-Übergabe. Graph mit Node-Proxy indexiert. pnpm 11 lehnte Lockfile ab, Projektversion 10.28.0 installiert ohne Änderung am Lockfile.
- D1 · Bestand und Festlegung. Vorbilder Notion (Felder, Tabelle), Linear (Zeilen, Kopf), Superhuman (Tasten). Im Produktionsbuild 5b60cbfa, Leseliste mit 20 Zeilen, Chromium beide Farben, Ende des Tabellenkopfs bei y=329. Sichtbar 12/5/18 ganze Zeilen bei 1280/900/1728. Aktive Zeile → Vorschau 1 Taste (Leertaste), dort Tags ab y=125. Vollseite → Tags direkt unmöglich. Kit → Dialog ab fokussiertem Knopf 1 Enter. AccessLint 0.21.0 bei 1280 für Kit/Dialog/Tabelle/Vorschau/Seite 15/13/21/22/17 Meldungen (hell). Nach Abruf des archivierten J2-Branches keine Automation-Übergabe. WebKit benötigt lokale Debian-Bibliotheken, Start erfolgreich. Nächster Schritt Bausteine und Gegenprobe.
- D1 · Komponenten, Kit und Einbindung. Doppelte Leeraktion im Kit entfernt, gleicher Knopf in Leerzustand und Dialog. Seiten- und Bereichskopf teilen Verlauf, Zeilenfelder teilen Schema, Zelleneditor und Schreibschutz. Grundlage für die Zeilenseite J2 aus demselben Projekt. Erste Prüfung mit 1.001 Zeilen bei 900 ergab wegen Umbruch nur 5 sichtbare Zeilen, deshalb Kopfabstände korrigiert. Dialog blieb nach Tastaturabschluss unsichtbar montiert, Test prüft Sichtbarkeit und Rückfokus. Ein Start unter Last war zu langsam, nun explizit auf Bereitschaft warten. AccessLint meldete im Zwischenstand zusätzliche fehlende Wertbeschriftung und ungültige Grid-Rolle, beide korrigiert. Vier Serverfehler auf der Basis, siehe Übergabe. Nächster Schritt erneute Messung.

### D1 · Messreihe · 5b60cbfa → design/system

Alle drei Größen in der Reihenfolge 1280 × 820 / 900 × 600 / 1728 × 1000. Hell und dunkel, Produktionsbuild, Standarddichte. 60 Paare in `docs/design/screens/2026-12-18/d1-*`, jeweils links vorher. Ganze Zeilen zwischen Kopf und Fuß. Gemessen ab Oberkante des Fensters.

| Fläche und Vorbild | Start und Ziel, Tasten/Klicks | Erster Blick vorher → nachher |
|---|---|---|
| Datenbank, Notion | In der ersten Eingabezeile 20 Titel mit je Enter, ohne Klick, 20 → 20 Bestätigungen. 20 Eingaben separat gezählt. | Chromium 12/5/18 → 15/7/20 Zeilen, Kopf bis 329 → 245 px. WebKit 12/5/18 → 15/8/20, 327 → 243 px. Name, Tags und Werkzeuge in jeder Größe. Bei 1.001 Zeilen und 900 bleibt der Werkzeugumbruch, in Chromium 6 Zeilen in Comfortable, 7 in Compact/Bold. |
| Vorschau, Linear | Von der aktiven Zelle mit Leertaste 1 → 1. Vollseite über den Knopf 1 Klick → 1. | Titel und 1 Feld in allen Größen, Feldbeginn Chromium 125 → 109 px, WebKit 126 → 110 px. |
| Zeilenseite, Notion | Vom Titel zum Bearbeiten der ersten Notiz vorher hier unmöglich → Tab, Enter. | 0 → 1 Feld unter dem Titel, bei 195 px bzw. 193 px. Editor darunter sichtbar. Fehlendes Schema zeigt Ladestand oder Fehlermeldung. |
| Kit, Linear und Things | Im Leerzustand ab fokussierter Hauptaktion Enter 1 → 1. In der neuen Arbeitszeile ab History Tab, Enter. | Zwei Ziele → eines, dazu Beispiel mit Stand, Person und Zeit. Kappe bei Tastaturfokus. |
| Dialog, Superhuman | Ab Open dialog Enter 1 → 1. Bestätigen per Klick 1 → 1, neu auch mit Mod+Enter. | Ein Feld und zwei Aktionen sichtbar, Kappe im Fuß ergänzt. |

- Nach erneutem Abruf 5b60cbfa, keine Automation-Übergabe. Bildpaare gesichtet. AccessLint hell Kit/Dialog/Tabelle/Vorschau/Seite 15/13/21/22/17 → 15/13/21/21/17, dunkel identisch bis auf Dialog 15 → 13. Feinschliff · globale Tooltip-Namen, Landmarken und ARIA-Befunde der Seitenleiste separat prüfen. Feinschliff · WebKit nahm beim ersten Versuch auf der Basis den Datenbanktitel vor vollständiger Auswahl an (D5). Design-Wächter grün. Vercel, Bencium und Based nachgeprüft.
- Zweiter Probelauf 7/8. In WebKit beim schnellen Bearbeiten der Notiz auf der Vollseite fehlten zwei Zeichen. Auf der Basis im gemeinsamen Editor der Vorschau direkt nach Enter Fokus noch auf DIV, Text verloren. Deshalb Fokus im Moment der Platzierung auf alle Textzellen erweitert. Keine Zeitvorgabe geändert. Unabhängige Fehlersuche läuft.
- D1 · Unabhängige Prüfung des Diffs und der Bildpaare. Befunde zu Abbrechen, fehlender Wiederholung nach Schemafehler, statischer Tabellenrolle, Nachweis der letzten Zeile, Plattformtasten und Liste der Ersetzungen umgesetzt. Im WebKit-Produktionsbuild je 12/12 schnelle Texteingaben in Vorschau und Vollseite vollständig. Bestehende Nebenaktionen für CSV und Agentenfrage bleiben bis zur Bereichsprüfung erreichbar. Nächster Schritt erneuter Vergleich des Kits und PR.
- D1 · PR #261 nach aktuellem Abruf und Rebase auf 5b60cbfa gestartet, keine Übergabe von A. Vor der Erweiterung des Abbruchtests 8/8 grün. Erweitertes Szenario rot, da der zweite Öffner den Entwurf nicht zurücksetzte. Beide Wege verwenden nun dieselbe Funktion. Bei einem 200 Zeichen langen Wort verdeckte die Aktion den Namen. In Zeilen mit Stand oder Person teilen sich Zeit und Aktion jetzt eine Spur, mit eigenem Test. Compact bei 900 mit 1.001 Einträgen, hell/Bold und dunkel/Default. Vorher 32 px und nach Sprung zum Ende eine Zeile unter dem Fuß, jetzt 28 px und Zeile 1.001 bis zum Fuß sichtbar.
- D1 · Letzte Kit-Fassung 8/8 Browserfälle grün. Alle drei Größen, beide Browser und beide Farben auch mit 200 Zeichen erneut gesichtet. Dialoghöhe 206 px, Arbeitsbeispiel 189 px bzw. 252 px mit Langtitel, kein horizontaler Überlauf. Sechs weitere Bildpaare für Dichte und Fokus. Die Fokusbilder vergleichen den Zwischenstand mit der Korrektur. WebKit unter Linux zeigt das Eingabesymbol teilweise farbig, am Mac gegenprüfen. Erneuter Abruf ohne Automation-Übergabe. Erste Testvariante inklusive 2.314 Kern-, 429 Server- und 940 Webtests bestanden.
- D1 · Nachprüfung der unabhängigen Befunde. Wechsel über Appearance in beiden Browsern, beide Farben, Compact mit 1.001 Zeilen. Platz für 17 statt 12 bei 1280, 24 statt 18 bei 1728, Zeilenhöhe 28 statt 32 px. Bei WebKit nach Größenwechsel am Listenende teilweise zwei leere Zeilen Abstand zum Fuß, aktive Zeile sichtbar. Zurück auf Comfortable 32 px. Weitere acht Bildpaare. Direkter Neustart in WebKit zunächst ohne persistenten Speicher, identisch auf der Basis. Mit persistentem Profil Eigenschaften auch nach Neuladen sichtbar. Feinschliff · bestehende Zeilen ohne Zuständigkeit und Status auf Überlagerung durch lange Aktionsleisten prüfen. Das farbige Eingabesymbol unter WebKit/Linux bleibt offen.
- D1 · Erneut abgerufen, main f95cfd3 integriert die Korrekturen an den drei Servertests (#260), keine Automation-Übergabe. Lokal kompletter erster Durchgang grün mit 36 Smoke-, 10 Beta- und 56 Bereichsfällen. Der zusätzliche GitHub-Lauf fand bei Gantt eine doppelte Textfundstelle „Blocked by“ in beiden Browsern. Alle vier Varianten auf 5b60cbfa grün. Den sichtbaren Namen jetzt für die zugängliche Benennung referenzieren, eindeutige Beschriftung und Wert im Test absichern. Neuer Durchgang zusätzlich mit tasks-area.

- D1 · #261 nach unabhängiger Prüfung mit d59e92f6 auf main. GitHub ts-fast grün. Alle 90 Fälle im erweiterten Bereichslauf abgeschlossen, 89 direkt und einer nach Wiederholung. Suche nach Artikel 17 öffnete einmal Artikel 20, auf 5b60cbfa 3/3 korrekt. Feinschliff · Suchauswahl bei schneller Eingabe (D4). GitHub BSD-215 auf 38ea5bfb, 100.000 Zeilen öffnen / ans Ende / ändern in ms, Chromium 1616 / 52 / 280, WebKit 3021 / 458 / 1122. Innerhalb der Budgets, Datenänderung auf dem großen Bestand dauert länger als ein Bild. Zwei ältere Leerzustände und allgemeine Zeilen ohne Personenangabe bei D6 und D3 prüfen.
- D2 · design/databases von d59e92f6. A1-Übergabe aus #262 gelesen. Modellstatus und Einrichtung für D3, Chat und Abo-Regel für die Bereiche vormerken. Vorbilder Notion (Eigenschaften, Ansicht, Gruppierung) und Linear (Rückkehr zur Auswahl). Based, Vercel, Bencium und AccessLint als Prüflisten. Bestehende Ansichten teilen Toolbar, Board und Gallery den Karteninhalt. Nächster Schritt Produktionsmessung und Tabellenbedienung.
- D2 · Vorher d59e92f6. Ab „New row name“ 20 × sieben Zeichen und Enter, Escape, drei Spalten per Plus und Typ, Ziel Projekte, Filter „starts with Plan 1“ und Gruppierung Select. 146 Zeichen, 24 Tasten, 17 Klicks (native Auswahl mit zwei Klicks). Erster Messversuch mit Gleichheit lieferte keine Treffer. Bei 900 in Chromium mit zehn Treffern drei ganze Zeilen, Werkzeughöhe 120 px. Erster Tabellenstand mit fixierter Spalte, ⇧Leertaste, Ausfüllen aus dem oberen Rand und Rückkehrspeicher. Noch ohne Einbindung der Navigation und CSS.
- D2 · Werkzeugleiste aus D1, gemeinsame Gruppierung aus den Ansichtseinstellungen, Pfeiltasten in der Tabreihe, Kürzel am Werkzeug und im Register. Suche, Auswahl, Gruppen und Position pro Tabelle nur im Arbeitsspeicher für die Rückkehr. Prüfung der Typen in database-ui grün. Nächster Schritt Produktionslauf einschließlich Endposition, geschützter Zellen und 10.000 Zeilen.
- D2 · Alle acht neuen Browserfälle grün im Erstlauf. 10.000 Zeilen öffnen, scrollen und ändern in ms bei 900, Chromium 330/108/383, WebKit 438/188/482. Beim ersten Start der Bildreihe war der vorherige Build noch aktiv. Neuer Lauf vollständig. 900 gefiltert 3 → 6 ganze Zeilen, WebKit 4 → 6. Bildkontrolle zeigte abgeschnittenen Chip und verdeckten Gruppentitel, daher Chipbreite und klebenden Gruppentitel angepasst. Gruppierung per BasedIconButton, Tasten am Werkzeug über den vorhandenen Tooltip. Suche auf ⌥L für deutsche Tastatur. Nächster Schritt erweiterter Testlauf.
- D2 · Neue Messung nach Abruf d59e92f6, A1 unverändert. Erster Versuch mit klebender Gruppenüberschrift reichte nicht. Globale Klasse .group aus apps/web/src/styles.css wechselt die Richtung der Tabellenzeile, x=1.129 bei 900. Tabellenregel begrenzt, Tastentest für die Gruppe am rechten Rand ergänzt. Kurzer Chip zeigt bei Platzmangel den Wert, Tooltip und zugänglicher Name den ganzen Ausdruck. Zeilenname aus einer Quelle für Tabelle, Karten, Liste, Kalender und Zeitachse. Die layoutspezifischen Hüllen für Ziehen, Raster und Dauer bleiben. Neuer Bildvergleich läuft.

### D2 · Messreihe · d59e92f6 → design/databases

Ab der aktiven Eingabezeile einer leeren Tabelle mit Name und Tags. Ziel „Projekte“ existiert. 20 Titel „Plan 01“ bis „Plan 20“, dazu Select, Date und Relation, Ziel wählen, filtern mit „Name starts with Plan 1“ und nach Select gruppieren. Zehn Treffer. Jede Kombination zählt als eine Taste, Auswahlfeld öffnen und Wert wählen als zwei Klicks. Keine Zeitersparnis aus Tastenzahlen hochgerechnet.

| Teilziel | Vorher | Nachher |
|---|---|---|
| 20 Titel | 140 Zeichen + 20 Enter + Esc | gleich |
| Drei Spalten mit Ziel | 3 × (Plus, Typ), Ziel und Esc = 8 Klicks + 1 Taste | 3 × (⌥C, Typ), Ziel und Esc = 5 Klicks + 4 Tasten |
| Filter | Filter, Regel, Operator ändern, Feld, Wert, Esc = 5 Klicks + 6 Zeichen + 1 Taste | 4 Klicks + 6 Zeichen + 2 Tasten mit ⌥F |
| Gruppieren | Einstellungen, Gruppe, Auswahl und Esc = 4 Klicks + 1 Taste | ⌥G, Auswahl und Esc = 2 Klicks + 2 Tasten |
| Gesamt | 146 Zeichen, 24 weitere Tasten, 17 Klicks | 146 Zeichen, 29 weitere Tasten, 11 Klicks. Für die Maus allein 16 Klicks und 24 Tasten. |

187 → 186 Eingaben. Vorteil vor allem beim Wechsel zwischen Maus und Tastatur. Für drei Titel ab erster Zelle mit dem obersten Wert befüllen, vorher Kopieren, zweimal ⇧↓, Einfügen = 4, jetzt zweimal ⇧↓ und ⌘D = 3. Nur direkt einfügbare Werte, keine Relation oder Berechnung. ⇧Leertaste wählt die markierten Zeilen. Vorschau → Vollseite → Zurück weiterhin zwei Klicks, jetzt in derselben Zelle und an derselben Stelle, einschließlich horizontaler Position. D1-Felder bleiben unter dem Titel. Zurück gilt für den laufenden Tab im Arbeitsspeicher, kein Wiederherstellen nach App-Neustart.

Vergleich mit Notion nach [Tabelle](https://www.notion.com/help/tables), [Eigenschaften](https://www.notion.com/help/database-properties), [Relation](https://www.notion.com/help/relations-and-rollups), [Ansichten](https://www.notion.com/help/views-filters-and-sorts) und [Kürzeln](https://www.notion.com/help/keyboard-shortcuts). Drei Mal Plus, Name und Typ, zusätzlich bei Relation Ziel und „Add relation“. Filter über Einstellungen, Filter und Eigenschaft, Gruppe über Einstellungen, Group und Eigenschaft. Damit 17 dokumentierte Teilschritte für den Aufbau vor Operator und Wert (9 + 2 + 3 + 3). Namen und Suche sind dort eigene Schritte. Die Hilfeseiten spezifizieren keine durchgehende Tastensequenz für 20 Titel. Kein Live-Vergleich, keine erfundene Klickzahl.

Chromium, 1280 / 900 / 1728, ganze Einträge ohne Scrollen, jeweils beide Farben. Beginn des Inhalts nach der Leiste vorher bei 213 / 257 / 213 px, nachher 213 / 213 / 213 px. Ausnahme vorher bei Zeitleiste 257 / 257 / 213, Tabelle ohne Filter 213 durchgehend und gruppiert 213 / 293 / 213. WebKit jeweils 2 px höher im Fenster. Werkzeugleiste entsprechend 40 / 84 / 40 → 40 / 40 / 40, bei Gruppierung von 120 auf 40 bei 900. Einheitlicher Weg zu jeder neuen Ansicht zwei Klicks, Plus und Typ. Gespeicherte Nachbaransicht ein Klick oder neu ⌥V und Pfeil. In Kalender und Zeitachse haben die 20 frisch getippten Titel noch kein Datum.

| Ansicht | Erster Blick vorher → nachher |
|---|---|
| Tabelle | 15/7/20 → 15/7/20. Rechts außen vorher keine Titel bei 900, jetzt Namen neben den Werten. Bei sehr breitem erstem Feld bleibt die Ansicht scrollbar. |
| Gefiltert und gruppiert | 10/3/10 → 10/6/10, WebKit 10/4/10 → 10/6/10. |
| Board | 8/3/11 → 8/4/11 Karten |
| Liste | 17/8/20 → 17/9/20 Zeilen |
| Kalender | 4/1/5 → 4/1/5 volle Wochen, mehr Platz für die angebrochene Woche |
| Galerie | 20/4/20 → 20/5/20 Karten |
| Zeitachse | 10/2/16 → 11/4/16 undatierte Zeilen |

- D2 · Abgleich mit vorhandenem Datumsfiltertest. Kurzfassung und Langfassung teilen nun den Wert im DOM, damit „Past week“ nur einmal vorgelesen wird. Vorher/Nachher der Erfassungsstrecke bezieht sich auf denselben Start. Sichtbarkeit der Spalten- und Gruppenwerkzeuge mit echten Tasten geprüft. Keine Geschwindigkeitsgrenzen angehoben.
