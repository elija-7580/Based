# Zeilen über gemeinsame Felder verbinden

In **Library → Manage types** öffnet das Kettensymbol neben der Quelldatenbank den Feldabgleich. Die Farbmarke und der Stern bleiben unabhängig davon. Eine Farbmarke benennt die Einträge, der Stern bringt die Quelle in die Sidebar.

1. **Quelle wählen.** Für „Pflanzen“ eine Textspalte „Boden“ anlegen. In die Basilikum-Zeile „Lehm“ eintragen. In einer zweiten Datenbank „Erde“ eine Zeile mit dem Namen „Lehm“ anlegen.
2. **Felder wählen.** Unter „Match rows“ für Pflanzen „Same value“ und die Spalte „Boden“ wählen. Als Ziel „Erde“ mit dem Feld „Name“ wählen. Die Vorschau zählt eindeutige Treffer, fehlende Ziele, mehrdeutige Werte und manuelle Verknüpfungen. Sie zeigt bis zu drei Beispiele.
3. **Speichern.** „Save matching“ legt eine einseitige Relation an oder ergänzt eine ausgewählte bestehende Relation. In der Tabelle und in eingebetteten Ansichten führt der Link von Basilikum zur Seite Lehm. Bei einer ausgeblendeten Spalte diese in der Ansicht sichtbar schalten. Ein Filter, eine Gruppierung oder ein Rollup verwendet dieselbe Relation.
4. **Ändern.** Beim Bearbeiten der Schlüssel auf einer der beiden Seiten aktualisieren sich die Treffer. Doppelte Schlüssel, leere Felder und Ziele im Papierkorb ergeben keinen automatischen Link. Eine manuell gesetzte Relation gewinnt auch dann, wenn der Schlüssel auf eine andere Zeile passt. Die letzte manuelle Verknüpfung zu entfernen aktiviert den Abgleich für diese Zeile erneut.
5. **Beenden.** „Stop matching“ entfernt die Regel. Die Spalte und alle manuellen Links bleiben erhalten. Anschließend kann die Relation bei Bedarf beidseitig werden.

„Same value“ ignoriert Großschreibung und Leerzeichen am Rand. Bei Auswahl- und Statusfeldern zählt der Optionsname. „Work domain“ vergleicht E-Mail-Adressen, Webadressen und Domains unter Ausschluss bekannter Privatmailanbieter und reservierter Domains. Mehrere Firmendomains sind möglich. Bei mehreren passenden Zielzeilen bleibt die Verknüpfung leer. Dieser Abgleich erzeugt weder Kontakte noch Firmen. Die Standardautomatik für Kontakte bleibt gesondert erhalten.

## Für freigegebene Agenten

Die Datenbankwerkzeuge verwenden Namen und Datenbankkennungen. `list_databases` liefert die Kennungen. `database_schema` zeigt die Regeln einer Datenbank. Für die Vorschau erhält `query_database` die Quellkennung als `id` und das folgende Objekt als `preview_match`. Für eine freigegebene Änderung erhält `update_database` die Quellkennung als `database_id` und dasselbe Objekt als `match_rows`.

```json
{
  "relation": "Substrat",
  "source": "Boden",
  "target_database_id": "<Kennung der Datenbank Erde>",
  "target": "Name",
  "mode": "exact"
}
```

Zum Beenden genügt `match_rows` mit `{"relation": "Substrat", "remove": true}`. Weder die Vorschau noch die Änderung schreiben vorhandene Zeilen um. Die Regel verwendet intern dauerhafte Spaltenkennungen, sodass das Umbenennen einer Spalte die Zuordnung erhält. Clients ohne Feldabgleich zeigen nur manuell eingetragene Links.
