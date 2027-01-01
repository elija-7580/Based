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

## Lokaler Wechsel im Web

Das Workspace-Menü wechselt zwischen drei festen lokalen Speicherplätzen. Der erste öffnet die bisherige Datei.
Dateien, Tabs, Entwürfe und Suchzustand sind pro Platz getrennt. Andere Tabs müssen den Dateipool freigeben.
Ein Speicherplatz ist keine Zugriffsschranke für Personen mit demselben Browserprofil. Die Serverrechte
gelten unabhängig von der Wahl des Platzes. [Wechsel mit gleichnamigen Seiten](../../apps/web/e2e/workspace-slots.spec.ts)

Laufende Downloads prüfen entzogene Freigaben erneut. Der Entzug kann bereits übertragene Daten nicht zurückholen.
Offen bleiben ein Verzeichnis der Organisationen, der native Wechsel, laufende Agentenaufträge, Team- und Feldrechte
sowie der vollständige Abgleich von Suche, Export und Anhängen.
