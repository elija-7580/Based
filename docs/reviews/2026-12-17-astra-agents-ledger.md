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
