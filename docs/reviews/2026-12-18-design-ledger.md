<!-- SPDX-License-Identifier: AGPL-3.0-or-later
SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->
# Based · Arbeitsprotokoll Design · 18.12.2026

| Weg | Stand | Branch vorgesehen | PR | Nächster Schritt | Entscheidung | Fehlversuche |
|---|---|---|---|---|---|---|
| D1 · Bausteine | gebaut, Prüfung läuft | design/system | [#261](https://github.com/elija-7580/Based/pull/261) | Bereichslauf und GitHub-Prüfung | Felder aus derselben Quelle | siehe Verlauf |
| D2 · Datenbanken | offen | design/databases | — | Ablauf mit 20 Zeilen messen | D1 verwenden | — |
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
