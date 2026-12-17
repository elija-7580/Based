# Übergabe an Task 1 · Oberfläche

Stand `69bfd231`. Ich ändere keine Server-, Laufzeit- oder Speicherdateien.

- **J6, Chat, Aufgaben, Personen, Calls, Home und Inbox** · Bitte in deiner Übergabe den Importpfad und den Rückgabetyp für den Modellstatus bei `apps/web/src/chat/aiConfig.ts` nennen. Die Oberfläche braucht den tatsächlich gewählten Anbieter und das Modell sowie den Grund, wenn kein Modell nutzbar ist, und das passende Einstellungsziel. Keine Schlüssel an die Oberfläche geben.
- **J3, Sprachnotiz auf Mac und Telefon** · Bitte für `apps/server/src/scheduler.ts` und den Web-Client unter `apps/web/src/worker/` angeben, wie eine gespeicherte Aufnahme anhand ihrer ID den Stand „wartet“, „abgelegt“ mit Ziel-ID oder „fehlgeschlagen“ erhält. Ein lokales Transkript belegt keine Ablage.
- **J9, Gerät hinzufügen** · Bitte den Aufruf und die Antwort für das einmalige Ticket in `apps/server/src/pairing.ts` einschließlich Gültigkeit und Kurzcode nennen. Dauerhafte Token gehören nicht ins Bildschirmfoto.

## Abgleich mit 19058d77

Vertrag für J6 erhalten. `apps/web/src/ai/model.ts` mit `useModel()` ist auf astra/agents-ready angekündigt. `checking` unterdrückt die Aufforderung zur Einrichtung. Für J3 sind `captureSuggestion` und `captureFiling` am Hinweis bekannt. Eine noch lokal gespeicherte Aufnahme kann vor diesem Hinweis existieren. A19 und die Zeitzone sind für die Agentenoberfläche vorgemerkt.

## Gemeinsame Prüfungen

PR #232 bleibt offen im Sinne der Abnahme und wurde ohne Merge geschlossen. Lokales --fast scheitert bei unverändertem packages/core/test/large-database.test.ts und runtime-costs.test.ts (ID für 100.000 Zeilen bzw. 20.000 löschen). Die Grenzwerte wurden nicht geändert. Noch kein neuer Import aus dem Agentenbranch.

## J3 ab ce94d40b

Die Sprachaufnahme nutzt den Mikrofonpfad aus `apps/web/src/meeting/capture.ts` und den bestätigten Aufruf `saveCapture` mit Quelle `inbox`, stabiler ID, Audio und Dauer. Bitte in `apps/server/src/capture-triage.ts`, `scheduler.ts` und im Hinweis in `packages/brain/src/inbox/notifications.ts` eine belegte inhaltliche Ablage mit Zielseite vorsehen. `captureFiling.status === "copied"` bedeutet nur Dateikopie. Der aktuelle Filter in `capture-filing.ts` enthält keine Audio-Endungen.

Auf dem parallelen Telefonzweig ist P3 angekündigt. Gemeinsamer Einstieg für Tastatur, Palette und Mobilaktion in Task 2 ist das Fensterereignis `based:voice-note`. Es startet die Aufnahme und beendet sie beim zweiten Aufruf. Keine parallelen Mikrofonaufnahmen. Ich lasse `apps/web/src/phone` unverändert und binde die Aktion in App.tsx neben PhoneBar ein. Wenn P3 eine eigene Mikrofontaste mitbringt, soll diese denselben Einstieg verwenden und die zusätzliche Taste entfallen.

## J3 und Telefon

Ein verlorener Beleg nach erfolgreichem Speichern ist jetzt als Testfall im Branch. Nur ein assetPut. Die App behält den vorbereiteten QuickCapture samt ID und verwendet ihn erneut. Ohne explizites Ziel bleibt die Aufnahme auf „Waiting for filing“. G3 gelesen. Für P2 bleibt der zugängliche Name aus Feldname und sichtbarem Wert in astra/owner-phone als Entwurf. Der Rücksprung auf dem Telefon dort ist unbestätigt, siehe #235.

## Messung nach G3

Auch auf 1ed87318 mit den Einstellungen aus G3 ist das lokale Budget nicht reproduzierbar eingehalten. Im G3-Stand mit der Navigation aus #239 bremst die Abfrage bei 100.000 Zeilen in packages/core/test/large-database.test.ts (1837/1200 ms). Löschen in packages/core/test/runtime-costs.test.ts dauert 1029/700 ms. Bitte beim Überprüfen der Kernzeiten berücksichtigen. Keine Schwellen ändern.
