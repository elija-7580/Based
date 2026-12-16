# Übergabe an Task 1 · Oberfläche

Stand `69bfd231`. Ich ändere keine Server-, Laufzeit- oder Speicherdateien.

- **J6, Chat, Aufgaben, Personen, Calls, Home und Inbox** · Bitte in deiner Übergabe den Importpfad und den Rückgabetyp für den Modellstatus bei `apps/web/src/chat/aiConfig.ts` nennen. Die Oberfläche braucht den tatsächlich gewählten Anbieter und das Modell sowie den Grund, wenn kein Modell nutzbar ist, und das passende Einstellungsziel. Keine Schlüssel an die Oberfläche geben.
- **J3, Sprachnotiz auf Mac und Telefon** · Bitte für `apps/server/src/scheduler.ts` und den Web-Client unter `apps/web/src/worker/` angeben, wie eine gespeicherte Aufnahme anhand ihrer ID den Stand „wartet“, „abgelegt“ mit Ziel-ID oder „fehlgeschlagen“ erhält. Ein lokales Transkript belegt keine Ablage.
- **J9, Gerät hinzufügen** · Bitte den Aufruf und die Antwort für das einmalige Ticket in `apps/server/src/pairing.ts` einschließlich Gültigkeit und Kurzcode nennen. Dauerhafte Token gehören nicht ins Bildschirmfoto.

## Abgleich mit 19058d77

Vertrag für J6 erhalten. `apps/web/src/ai/model.ts` mit `useModel()` ist auf astra/agents-ready angekündigt. `checking` unterdrückt die Aufforderung zur Einrichtung. Für J3 sind `captureSuggestion` und `captureFiling` am Hinweis bekannt. Eine noch lokal gespeicherte Aufnahme kann vor diesem Hinweis existieren. A19 und die Zeitzone sind für die Agentenoberfläche vorgemerkt.

## Gemeinsame Prüfungen

PR #232 bleibt offen im Sinne der Abnahme und wurde ohne Merge geschlossen. Lokales --fast scheitert bei unverändertem packages/core/test/large-database.test.ts und runtime-costs.test.ts (ID für 100.000 Zeilen bzw. 20.000 löschen). Die Grenzwerte wurden nicht geändert. Noch kein neuer Import aus dem Agentenbranch.
