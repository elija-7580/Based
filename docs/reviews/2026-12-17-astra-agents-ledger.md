# Arbeitsprotokoll Agenten, 17. Dezember 2026

Start in der Cloud im Worktree Based-astra-agents auf origin/main 69bfd231. PR 229 war bereits enthalten. Branch `astra/agents-ready`, noch kein PR. Auftrag bytegleich gespeichert.

| Fluss | Stand |
| --- | --- |
| G1 Modell | Prüfung läuft |
| G2 Aufgaben | offen |
| G3 Routinen | offen |
| G4 Mail | offen |
| G5 GitHub | offen |
| G6 Ideen | offen |
| G7 MCP | offen |
| G8 Gedächtnis | offen |
| G9 Last und Neustart | offen |

Nächster Schritt ist die Prüfung von AGENTS.md, Graph, Übergabe und Automatisierung.

## G1 Prüfliste

- Server entscheidet in der Reihenfolge Abo, Serverschlüssel, lokale Modelle. Ohne Modell genau ein konkreter Schritt.
- Neues Gerät, späte Antwort und früher abgewähltes Abo funktionieren ohne Einrichtung. Offlinebetrieb und lokale Konfiguration bleiben erhalten.
- Ein Clientmodul mit Hook, Chat prüft und nutzt dasselbe Modell. Übergabe an Task 2 für alle sieben Oberflächen.
- Echter lokaler Server mit kontrollierter Uhr und Modellfixture, Regressionstests, lokaler schneller Typcheck, unabhängiges Review und CI ts-fast vor Merge.

## Prüfung und Entscheidungen

- AGENTS.md, Datenformat und Automatisierungsbericht gelesen. Kein Owner-Handover auf dem Startstand. Graph erfolgreich nach schreibbarem Cache und Proxy. pnpm 11 scheiterte vor Installation. Mit der festgelegten 10.28.0 und unverändertem Lockfile sind Abhängigkeiten und Chromium installiert.
- Graph und Code bestätigen die lokale Abfrage und die einmalige Übernahme. Der Server bevorzugt derzeit einen Schlüssel, seine Statusmeldung kann eine unbenutzbare Modellwahl als bereit melden. Für Server-Schlüssel fehlt im Client der Aufrufpfad. Entscheidung für eine abgeleitete Antwort am bestehenden Statusendpunkt und einen authentifizierten Modellaufruf. Keine Schlüssel auf Geräten, kein automatisches Schreiben von Einstellungen.
- Sechs Commits aus codex/automation-reliability geprüft. e97b3942 und f430baf3 betreffen feste Modellwahl und getrennte Abositzungen (G1/G2). 132226d8 ist in Scheduler und Worker teilweise vorhanden, Transaktion und Lease in G2/G3 prüfen. e5f1d22b gehört zum Dialog von Task 2. 6905c2ae für Zeitlimit und Lease in G2. 17af46c0 für Zuständigkeit bei Ausfall und Freigaben in G2/G4 mit dem inzwischen vorhandenen Serverjournal abgleichen. Keine alte Freigabe über das neue Journal legen.
- Nächster Schritt ist der G1-Server-Test mit parallelem Abo und Schlüssel, danach Client und Laufzeit.

- Übergabe in 19058d77 auf origin/astra/agents-ready. G1 zuerst rot (beide neuen HTTP-Tests erhielten kein Modellfeld), dann sieben Anbietertests und Server-Typcheck grün. Abo vor Schlüssel, ein Schritt ohne Login, keine API-Zugangsdaten in Abo-Sitzungen (aus f430baf3). Authentifizierter Stream für Serverschlüssel ergänzt. Noch kein PR.
- Nachtrag in 2026-12-17-astra-agents-addendum.md. Wechsel vom zuvor angelegten Worktree in den Cloud-Klon /workspace/Based auf demselben Branch. Kein Live-Zugriff und kein Update. In jeder Prüfliste gelten zusätzlich Betrieb ohne Board, Ansicht und App, Ereignisse statt Polling, Regeln vor Modell, keine Workspace-Vollabfrage pro Ereignis, Budget je Routine und MCP-Zugang. Bericht ergänzt je Fluss den nötigen Test am echten System und nennt Variablen, Migrationen und Einrichtung. Nächster Schritt G1-Client und Integrationstest.

- Typcheck Server meldete nach Einbindung des Web-Clients ein optionales Signal mit undefined. Feld nur bei vorhandenem Signal senden. Erster Durchgang aller Paket-Typchecks und Lint grün. Der volle lokale Schnellcheck läuft noch.
- Erste unabhängige Diff-Prüfung bemängelte doppelte Statusabfragen, falsche Kennzeichnung externer Gerätemodelle, Routing während des Ladens, fehlenden lokalen CLI-Ersatz, zu schwache Fehler- und Chatnachweise. Gemeinsame Anfragefolge, ausdrückliche lokale Wahl, keine externe Geräte-API als automatischer Ersatz, erneute Prüfung bei CLI-Rückkehr und präzisere Hinweise umgesetzt. Reale Serverprobe führt jetzt den Web-Controller mit Hook, Gerätezugang und Fake-ACP bis zur Antwort aus. Alle 9 Server- und 19 Web-Tests der Auswahl grün. Die sieben Bildschirme bleiben bei Task 2.
- Owner-Handover auf origin/astra/owner-ready gelesen. Rückgabetyp samt Einstellungsseite, aktuelle Belege für Sprachnotizen und Kopplungsablauf in der Übergabe ergänzt. Nächster Schritt PR, abschließende Checks und Review.
