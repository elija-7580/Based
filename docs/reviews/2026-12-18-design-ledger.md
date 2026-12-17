<!-- SPDX-License-Identifier: AGPL-3.0-or-later
SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->
# Based · Arbeitsprotokoll Design · 18.12.2026

| Weg | Stand | Branch vorgesehen | PR | Nächster Schritt | Entscheidung | Fehlversuche |
|---|---|---|---|---|---|---|
| D1 · Bausteine | gebaut, Prüfung läuft | design/system | — | Browser und Vergleich | Felder aus derselben Quelle | siehe Verlauf |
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
