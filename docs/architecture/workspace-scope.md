# Aktiver Workspace und Rollen · #728 und #729

## Datenmodell und Grenzen

Eine Serverdatenbank steht für einen Workspace. Beim ersten Start erhält sie im vorhandenen Schlüsselwertspeicher den
zufälligen Schlüsselwert `server.workspace.id`. Er bleibt beim Neustart und beim Wiederherstellen derselben Sicherung erhalten.
Eine Kopie der ganzen Datenbank ist damit dieselbe Identität und darf nicht als unabhängige Organisation betrieben werden.
Es gibt keine Änderung an Records, Import-IDs oder dem Dateischema. Die ID ist kein Zugangsschlüssel.

Die Antwort von `GET /sync/v2/info` enthält optional `scope` mit `workspaceID`, `memberID` und `role`.
Eine Mitgliedskennung gilt nur zusammen mit ihrer Workspace-ID. Für den einzigen Besitzer ist sie konstant, für
Konten gilt die bestehende Konto-ID, für Gäste, Links und Apps die jeweilige interne ID mit eigenem Präfix.
Tokens, E-Mail-Adressen und Namen gehören nicht in die Antwort. Die Rolle kann sich ändern.

| Wer | Grundlage | Reichweite |
| --- | --- | --- |
| Besitzer | Serverzugang oder eigenes Gerät | Gesamter Workspace und Besitzerverwaltung |
| Admin | Aktives Konto und Gerät | Workspaceweit mit Ausnahmen für Besitzeraktionen |
| Mitglied | Konto mit Freigabeidentität | Freigegebene Ressourcen und deren jeweilige Lese- oder Schreibrechte |
| Gast oder Link | Gastidentität oder gültige Freigabe | Nur der freigegebene Ausschnitt |
| App | Gerätezugang oder Autorisierung | Bestehende MCP-Regeln und Richtlinien des Zugangs |

## Verwechslungen verhindern

Eine Adresse kann nach einer Neuinstallation auf eine andere Firma zeigen. Auch ein Konto kann an derselben Adresse
wechseln. Der Sync muss vor dem Versenden lokaler Änderungen den gemeldeten Kontext abgleichen. Nach dem Abruf
könnte die nächste Anfrage wiederum einen anderen Server erreichen. Die optionalen Header `X-Based-Workspace` und
`X-Based-Member` beschreiben deshalb die Erwartung des Clients. Der Router vergleicht sie mit dem angemeldeten
Kontext. Sie verleihen keine Rechte. Ältere Clients ohne Header unterliegen weiterhin allen bisherigen Freigabeprüfungen.

Die Prüfung verhindert versehentliche Verwechslungen auf den unterstützten Pfaden. Sie schützt nicht vor einem
manipulierten Server. Die erste Zuordnung einer alten Datei ohne Kennung lässt sich nicht nachträglich beweisen.

## Läufe gehören den Konten, die sie bestimmt haben

Der Server merkt sich lokal, welche Konten außer dem Besitzer an einem Lauf mitbestimmt haben (`server_run_access`).
Dazu zählen Anlegen, Wiederholen, Zustimmen und jede Änderung am Auftrag oder an der Routine. Verschieben des nächsten
Termins, Pausieren und Rang zählen nicht. Aufgaben mit einem Agenten, Aufträge an den Hauptagenten und Pläne geben ihre
Herkunft an den späteren Lauf weiter (`server_work_author`). Was ein Lauf selbst anlegt, erbt sie ebenfalls. Nichts
davon steht im Workspace, und ein Update schreibt keine Records um.

Mail, Kalenderkonten, verbundene Dienste, kDrive, Zugänge, Browser, freigegebene Ordner und Geräte sind Anmeldungen
des Besitzers. Ein Lauf bekommt sie nur, wenn allein der Besitzer ihn bestimmt hat. Das gilt für API-Schlüssel und
Abo gleich, und der Server prüft es vor jedem Werkzeugaufruf neu. Nur der Besitzer kann eine Aktion mit ihnen
erlauben. Seine App führt Läufe anderer Konten nicht aus. Websuche, GitHub und Based Calendar gehören dem Workspace
und bleiben. Ohne weitere Konten ändert sich nichts. [Tests](../../apps/server/test/run-connections.test.ts)

Arbeitet ein solcher Lauf über ein Abo, startet Claude Code ohne eigene Befehle, Dateiwerkzeuge, Verbindungen und
Projektordner. Es bleiben die Werkzeuge von Based. Für Codex und andere Programme lässt sich das nicht sicher
einstellen, sie starten dafür nicht. Eine Meldung nennt das Claude-Abo oder einen API-Schlüssel als Weg. Läufe des
Besitzers und der Solo-Betrieb bleiben unverändert. [Tests](../../packages/brain/test/company-policy.test.ts)

Hat ein anderes Konto eine Routine des Besitzers geändert, behält sie diese Grenze. Für den vollen Zugriff legt der
Besitzer sie neu an. Eine ausdrückliche Delegation einzelner Verbindungen gibt es noch nicht.

## Geprüfte Zugriffsmatrix

Der [Routentest](../../apps/server/test/access-matrix.test.ts) ruft jede Serverroute mit jeder Art von Zugang auf. Eine
neue Route fällt auf, bis ihre Freigabe entschieden ist. Der [Inhaltstest](../../apps/server/test/scope-isolation.test.ts)
prüft zwei Organisationen mit gleichnamigen Seiten, zwei Mitgliedern, Gast und Link.

| Zugang | Inhalte | Verwaltung, Läufe, Suche, Export, MCP | Verbindungen des Besitzers |
| --- | --- | --- | --- |
| Besitzer | alles | ja | ja |
| Admin | alles | ja, ohne Konto des Besitzers und andere Admins | nein |
| Mitglied, Gast, Link | freigegebene Seiten nach Rolle | nein | nein |
| Verbundene App | über MCP nach ihren Befehlen | nur MCP | nein |

Löschmarken im Sync tragen nur Art und Kennung. Sie räumen Geräte nach einem Entzug auf.

## Anbieter und Modelle auf allen Wegen

Der Besitzer legt erlaubte Anbieter und Modelle sowie das Monatsbudget unter den Regeln für alle Agenten fest. Dieselbe
Prüfung (`checkRunModel`) gilt an jeder Stelle, an der ein Modell startet:

| Weg | Anbieter und Modell | Monatsbudget |
| --- | --- | --- |
| Lauf am Server oder in der App | vor dem Start und vor jedem Modellaufruf | Reservierung vor jedem Aufruf |
| Chat über den Schlüssel des Servers | vor jedem Modellaufruf | mit Budget nur als abgerechneter Lauf |
| Chat und Coding-Sitzung über ein Abo | beim Start und vor jeder Nachricht | keine Kosten je Aufruf |
| Chat mit eigenem Schlüssel oder lokalem Modell | vor jeder Anfrage in der App | nicht angerechnet |

Ohne Modellwahl zählt eine Abo-Sitzung als `claude/auto` oder `chatgpt/auto`. Gibt es eine Modellliste und bietet das
Programm das erlaubte Modell nicht an, startet die Sitzung nicht mit dem Standardmodell. Ändern sich die Regeln, enden
laufende Aufträge und offene Sitzungen am Server. Ein eigener Schlüssel lässt sich außerhalb von Based weiter nutzen,
dort greifen die Regeln nicht. Ohne Regeln bleibt alles unverändert.
[Sitzungen](../../packages/brain/test/company-policy.test.ts) · [Chat](../../apps/web/src/tasks/companyRules.test.ts) ·
[Läufe](../../apps/server/test/agent-policy.test.ts)

## Lokaler Wechsel im Web

Das Workspace-Menü wechselt zwischen drei festen lokalen Speicherplätzen. Der erste öffnet die bisherige Datei.
Dateien, Tabs, Entwürfe und Suchzustand sind pro Platz getrennt. Andere Tabs müssen den Dateipool freigeben.
Ein Speicherplatz ist keine Zugriffsschranke für Personen mit demselben Browserprofil. Die Serverrechte
gelten unabhängig von der Wahl des Platzes. [Wechsel mit gleichnamigen Seiten](../../apps/web/e2e/workspace-slots.spec.ts)

Laufende Downloads prüfen entzogene Freigaben erneut. Der Entzug kann bereits übertragene Daten nicht zurückholen.
Offen bleiben ein Verzeichnis der Organisationen, der native Wechsel, laufende Agentenaufträge, Team- und Feldrechte
sowie der vollständige Abgleich von Suche, Export und Anhängen.
