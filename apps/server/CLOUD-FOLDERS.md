# iCloud Drive und Google Drive für Server-Agenten

Die Anbindung nutzt Ordner, die Finder oder Google Drive für Desktop auf dem Server-Rechner synchronisiert. Sie benötigt keine weitergereichten Zugangsdaten von Apple oder Google. Dateien müssen lokal verfügbar sein. Google-Dokumente als bloße Verknüpfung benötigen die Google-Verbindung (`docs/connections.md`).

## Freigeben

In der Mac-App unter **Sync & server → Connected folders** einen Projektordner auswählen und anschließend die Agenten für den Lesezugriff auf dem Server freigeben. Ein für die Oberfläche verbundener Ordner allein gibt noch keinem Hintergrundagenten Zugriff.

Für Zeitpläne bei geschlossener App muss ein eigenständiger Based-Server auf dem Rechner weiterlaufen. Der von der Mac-App gestartete Prozess endet beim Beenden der App. Einen eigenständigen Server mit dem gewünschten Workspace verbinden und dort ein API-Modell oder ein Claude- oder ChatGPT-Abo einrichten. Läufe mit Abo bekommen dieselben Lesewerkzeuge über den MCP-Zugang des Servers. Für den Server eine private JSON-Datei außerhalb synchronisierter Ordner anlegen und ihren absoluten Pfad als `BASED_CLOUD_ROOTS_FILE` setzen. Die Datei gehört dem Server-Benutzer, darf kein symbolischer Link sein und muss für Gruppe und andere unzugänglich sein (Dateirechte 0600). Keine Server-Instanzen parallel auf dieselbe SQLite-Datei zugreifen lassen.

Dieses Beispiel gibt dem Based-Hauptagenten zwei Projektordner zum Lesen frei. Die Pfade müssen durch die lokalen Pfade ersetzt werden. Für andere Agenten die jeweiligen IDs verwenden.

```json
[
  {
    "provider": "icloud",
    "path": "/Users/example/Library/Mobile Documents/com~apple~CloudDocs/Studio",
    "backgroundAgents": ["00000000-0000-4000-8000-0000000a6e17"]
  },
  {
    "provider": "google",
    "path": "/Users/example/Library/CloudStorage/GoogleDrive-example/My Drive/Deals",
    "backgroundAgents": ["00000000-0000-4000-8000-0000000a6e17"]
  }
]
```

Der eigenständige Server übernimmt diese Freigaben nur für interne Agentenläufe. Die Datei öffnet keinen Browser-Zugang zu den Ordnern. Die Freigabe gilt für die ausgewählten Agenten in allen ihren aktiven Läufen. Wenn ein Projekt Verbindungen einschränkt, muss die Ordner-ID ebenfalls freigegeben sein. Bei einem Widerruf die Agenten-ID entfernen. Die Datei wird bei jedem Zugriff geprüft. Zuvor gelesene Inhalte können bereits an den Modellanbieter übertragen worden sein oder im synchronisierten Verlauf stehen.

## Nutzung und Grenzen

Eine Routine wie „Prüfe jeden Morgen die seit gestern geänderten Angebote im Ordner Deals und fasse die nächsten Schritte zusammen“ kann die Änderungszeit `modifiedTime` mit `modified_after` als ISO-8601-Datum filtern. Die Suche läuft beim Aufruf. Es gibt keinen dauerhaften Dateiwächter.

- `computer_list` liefert die freigegebenen Ordner und dann die Inhalte mit relativen Kennungen. Es gibt 100 Einträge pro Seite und höchstens 1.000 Einträge je Verzeichnis.
- `computer_search` sucht rekursiv nach Dateinamen in bis zu 40 Verzeichnissen und meldet gekürzte Ergebnisse.
- `computer_read` liest zuvor aufgeführte Text-, CSV- oder PDF-Dateien bis 8 MiB. Lange Texte können abschnittsweise gelesen werden, PDFs seitenweise. Gescannte Seiten ohne Textebene benötigen OCR.
- Agenten auf dem Server haben nur Lesezugriff auf diese Ordner. In der App kann nach Freigabe und Bestätigung eine neue TXT-, Markdown- oder CSV-Datei bis 128 KiB angelegt werden. Bestehende Dateien werden nicht überschrieben. Die Freigabe vom Mac kann auch gekoppelte Geräte zum Lesen berechtigen.
