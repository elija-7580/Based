# Funktionsstand fortschreiben

[Funktionskatalog](README.md) · [Arbeitsliste](backlog.md) · [Prüfskript](../../scripts/feature-audit.py)

## Bei einer Änderung

1. Im Katalog nach der Nutzerhandlung suchen. Für eine neue Handlung einen Satz mit Einstieg, Ergebnis und Grenzen ergänzen. Unterschiede zwischen Web, Mac, iOS, Android, Watch, Server, Beta und optionalen Diensten dort festhalten, wo sie relevant sind.
2. Implementierung und kleinsten aussagekräftigen Test verlinken. Für eine neue Funktion ohne Ticket genügt der Katalogeintrag. Wird ein Issue angelegt, seine Nummer genau einem Bereich und einer Zeile der Arbeitsliste zuordnen. Weitere Bezüge als einfache Nummern festhalten.
3. Das Issue auf das verbleibende Verhalten zuschneiden. Original, spätere Kommentare und zusätzliche Abnahmekriterien erhalten. Ein Merge belegt Integration. Für einen Abschluss die angeforderten Fälle, Plattform, Build und Testergebnis festhalten. Bei noch ausstehender Praxisprüfung das Ticket offen lassen.
4. Zum Schluss die beiden Listen prüfen. Einen alten Stand durch den neuen ersetzen und die Summen sowie das Datum nachführen. Eine geänderte Testüberschrift allein belegt keine geänderte Funktion.

Beispiel für einen Eintrag im Prüfprotokoll

> Seiten · Formeln offline bearbeiten · adbe7224c · Chromium und WebKit auf macOS · history-katex.spec.ts, Fall „Gleichungen rendern offline mit KaTeX und lassen sich bearbeiten“ · bestanden · #657 geschlossen. Keine Aussage über native Editoren.

## Prüfung und Index

Vom Repository-Stamm mit Python 3 ausführen. Für den GitHub-Vergleich wird eine angemeldete GitHub CLI benötigt.

```sh
python3 scripts/feature-audit.py
python3 scripts/feature-audit.py --base origin/main --github
python3 scripts/feature-audit.py --index "$HOME/Based-Index-$(date +%Y%m%d-%H%M%S).md"
```

Der lokale Lauf prüft die Quellverweise und die eindeutige Zuordnung zwischen beiden Listen. Mit --github werden neue, fehlende, umbenannte und im Status geänderte Issues gemeldet. Die Prüfung liest GitHub. Sie schreibt keine Tickets. Kommentare, Checklisten, Labels und geänderte fachliche Kriterien müssen beim Bearbeiten eines Tickets zusätzlich gelesen werden.

Mit --base werden geänderte, entfernte und neue Dateien in apps und packages aufgelistet. Nach einem Merge den letzten geprüften Commit als Basis nehmen, wenn origin/main bereits auf dem neuen Stand ist. Für jede Änderung klären, ob sich eine Bedienhandlung, eine Plattformgrenze oder nur die interne Umsetzung geändert hat.

Der lokale Index verknüpft wörtliche Testtitel, Einstellungsregistrierungen, Editorbefehle, Navigation und Werkzeugspezifikationen mit ihren Dateien. Er enthält außerdem ein Dateiverzeichnis der erfassten Quelltypen unter apps und packages. Generierte Website-Ausgaben, Archivordner, Legacy-Code, Binärdaten und nicht versionierte Dateien werden nicht indiziert. Dynamisch erzeugte Aktionen, indirekte Registrierungen und parametrisierte Tests lassen sich nicht vollständig aus Zeichenketten bestimmen. Die Treffer sind Suchhilfen, keine Anzahl eigenständiger Funktionen. Der Index enthält lokale Pfade und gehört nicht in einen öffentlichen Commit.

## Erstprüfung am 31.12.2026

Ausgangsstand adbe7224c mit 198 offenen und fünf geschlossenen Issues. Alle 203 Tickets wurden einem der 38 Bereiche zugeordnet. 47 Beschreibungen wurden mit dem jeweiligen Restumfang oder Abschluss versehen und nach dem Schreiben über GitHub geprüft. Der Originalauftrag bleibt aufklappbar. 151 ursprünglich offene Tickets erhielten ausschließlich eine Einordnung in der Arbeitsliste. Alle Tickets haben einen Prüfpfad. Die nachfolgende Einzelprüfung ist unten verlinkt.

| Gegenstand | Beobachtung | Konsequenz |
|---|---|---|
| Gezielte Tests unter Node 22 | 72 Webtests, 293 Tests der Agentenlogik und 278 Servertests bestanden. Der erste Weblauf unter Node 26 scheiterte beim Zugriff auf localStorage im Diktattest. | Keine Änderung an Tests oder Produktcode |
| #781 | Zusätzlich je drei Kurzfälle mit Gast, Einzel- und Zweifensterbetrieb im alten und neuen Datenformat bestanden. | Mehrere Durchläufe und Zuordnung zum ursprünglichen Fehler offen |
| #643 | Seitenkästchen auf Home in Chromium und WebKit bestanden. Fast start zusätzlich in Chromium, WebKit übersprang diesen Zusatzfall. | Geschlossen |
| #657 | KaTeX ohne externes Netz in beiden Browsern bestanden. | Geschlossen |
| #686 | Acht Browserfälle einschließlich Serien und ausdrücklicher Notiz bestanden. | Mobilaktion und Entfernen der Notiz offen |
| #718 | Leere Schnellnotiz, Rückweg und Entwurfsschutz mehrfach in beiden Engines bestanden. | Safari am iPhone offen |
| #665 | Nach der Home-Taste erschien die Eingabe in beiden Engines wiederholt mitten in der Zeile. Der Kontrolllauf mit korrigiertem Port bestand 44 von 46 Fällen einschließlich Gastfreigaben und Telefon-Navigation. | Vor einer Sync-Diagnose lokale Cursorposition prüfen |
| #579 und #627 | WebKit bestand den dunklen Check-in und den Einstellungsfall jeweils einzeln auf frischem Port. Zusammen fehlte das Angebot und der Schalter war schon aktiviert. | Testisolation prüfen. Ursache offen |
| Standardlauf | Die lokale ESLint-Suche erfasste fremde Worktrees und Build-Quellen. In einer sauberen Kopie liefen Typprüfung und Lint durch. 13 Prüfungen rund um Updates, Sicherung und Wiederherstellung scheiterten auf macOS, unter anderem an inkompatiblen Optionen von date, stat und chmod. | Kein grüner lokaler Gesamtlauf. [CI des geprüften App-Stands](https://github.com/elija-7580/Based/actions/runs/53005158882) getrennt bewerten |

Der erste Browserlauf benutzte einen zu hohen Basisport für den zusätzlichen Gastserver. Die Wiederholung nutzte 4397. Alle Browserläufe verwendeten Testdaten und deaktivierte Traces. Echte Konten, native Geräte und der 24-Stunden-Betrieb wurden hier nicht geprüft.

## Zweiter Durchgang am 31.12.2026

[Einzelabnahme aller 151 verbleibenden Issues](einzelabnahme-151.md) mit 304 Checklistenpunkten und den Ergänzungen aus sechs Kommentaren. #595 wurde geschlossen. 150 dieser Tickets bleiben offen. Gesamtstand 195 offen und acht geschlossen. Bei der nächsten Prüfung den belegten Restumfang mit dem aktuellen Ticket einschließlich neuer Kommentare vergleichen und den Prüfstand je geändertem Ticket fortschreiben.

## Umsetzung am 01.01.2027

[Änderungen, Prüfergebnisse und ausstehende Integration](umsetzung-2027-01-01.md) für #679, #601, #796 und #799.
