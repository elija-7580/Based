# Deals aus anderen CRMs übernehmen

[Funktionskatalog](README.md) · [Arbeitsliste, #735](backlog.md) · [Zuordnung](../../apps/web/src/customers/providerMapping.ts) · [Übernahme](../../packages/brain/src/crm/dealTransfer.ts)

Stand 02.01.2027. Die Angaben zu den Anbietern stammen aus deren öffentlicher Hilfe. Exportdateien aus echten Konten wurden nicht geprüft.

## Ablauf

1. Den Export beim Anbieter als CSV mit englischen Spaltennamen speichern.
2. Phasen der Ziel-Pipeline in Based so benennen wie im Export. Firmen oder Personen zuerst importieren, damit jeder Deal seinen Kunden findet.
3. Unter Sales die Pipeline wählen und **Import deals…** öffnen. Erkannte Spalten sind vorbelegt, die übrigen wählt man unter **Map columns**.
4. Vorschau und Konflikte prüfen. **Export error report** speichert die Konflikte als CSV. Erst die Bestätigung schreibt, als ein Schritt, den Undo zurücknimmt.

## Anbieter

| Anbieter | Vorbelegt | Von Hand | Beleg |
|---|---|---|---|
| HubSpot | Record ID → External ID, Deal name, Deal stage, Amount, Deal owner, Currency | Customer. Der Spaltenname der verknüpften Firma ist nicht dokumentiert. | [Standardfelder](https://knowledge.hubspot.com/properties/hubspots-default-deal-properties) · [Export](https://knowledge.hubspot.com/import-and-export/export-records) |
| Attio | Deal name, Deal stage, Deal value → Amount, Deal owner, Company domain → Customer | External ID. Eine Spalte mit der Kennung ist nicht dokumentiert. Die Namen stammen aus den Importvorlagen. | [Vorlagen](https://attio.com/help/reference/imports-exports/csv-imports/import-data-into-attio-via-csv) · [Export](https://attio.com/help/reference/imports-exports/exporting-lists-and-views) |
| Pipedrive | – | Alle Felder. Spaltennamen sind nicht dokumentiert. | [Export](https://support.pipedrive.com/en/article/exporting-data-from-pipedrive) |
| Twenty | – | Alle Felder. Exportiert werden nur sichtbare Spalten. | [Export](https://docs.twenty.com/user-guide/data-migration/how-tos/export-your-data) |
| Macro | – | Alle Felder. Zum Exportformat liegt kein Beleg vor. | – |

Kommt eine erkannte Spalte doppelt vor, bleibt das Feld offen. Nur Dateien mit Deal name und Deal stage werden vorbelegt.

## Kunde

Der Wert in Customer wird zuerst als Domain der Firma oder als E-Mail der Person gesucht, danach als Name. Groß- und Kleinschreibung zählt nicht. Gibt es den Namen mehrfach oder gar nicht, erscheint der Deal als Konflikt und wird nicht angelegt.

## Grenzen

- 1 bis 10.000 Deals je Datei.
- External ID ist Pflicht und darf je Datei nur einmal vorkommen. Über sie erkennt Based einen erneuten Import.
- Beträge sind reine Zahlen wie 1250.50, ohne Tausendertrennzeichen und Währungszeichen. Währungen haben drei Buchstaben.
- Unbekannte Phasen und Ergebnisse sind Konflikte. Based legt keine Phasen an.
- Vorhandene Deals bekommen nur leere Felder gefüllt. Abweichende Werte bleiben stehen und erscheinen als Konflikt.
- Notizen, Aktivitäten, Anhänge und eigene Felder werden nicht übernommen.

## Noch offen

Abnahme mit Exportdateien aus echten Konten je Anbieter, Messung von Laufzeit und Speicher mit 10.000 Kontakten samt Verknüpfungen sowie ein vollständiges Archiv, das Based wieder einliest.
