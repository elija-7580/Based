# Übergabe an Task 1 · Oberfläche

Stand `69bfd231`. Ich ändere keine Server-, Laufzeit- oder Speicherdateien.

- **J6, Chat, Aufgaben, Personen, Calls, Home und Inbox** · Bitte in deiner Übergabe den Importpfad und den Rückgabetyp für den Modellstatus bei `apps/web/src/chat/aiConfig.ts` nennen. Die Oberfläche braucht den tatsächlich gewählten Anbieter und das Modell sowie den Grund, wenn kein Modell nutzbar ist, und das passende Einstellungsziel. Keine Schlüssel an die Oberfläche geben.
- **J3, Sprachnotiz auf Mac und Telefon** · Bitte für `apps/server/src/scheduler.ts` und den Web-Client unter `apps/web/src/worker/` angeben, wie eine gespeicherte Aufnahme anhand ihrer ID den Stand „wartet“, „abgelegt“ mit Ziel-ID oder „fehlgeschlagen“ erhält. Ein lokales Transkript belegt keine Ablage.
- **J9, Gerät hinzufügen** · Bitte den Aufruf und die Antwort für das einmalige Ticket in `apps/server/src/pairing.ts` einschließlich Gültigkeit und Kurzcode nennen. Dauerhafte Token gehören nicht ins Bildschirmfoto.
