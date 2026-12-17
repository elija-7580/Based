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

## J6 und J7 · Quelle einer Zuweisung

Auf main 1ed87318 fehlt der Mailfaden in `packages/brain/src/domain/relations.ts` (ObjectType, refFor) und `packages/brain/src/domain/links.ts` (LINKABLE). Mail bleibt auf dem Server. Das vorhandene `linkedTask` in `apps/web/src/worker/host.ts` prüft Quellen im Workspace. Für MailScreen, Connected und den Objektwähler bitte einen autorisierten, kontogebundenen Verweis auf den Faden anbieten, der weder Betreff noch Inhalt in den Workspace übernehmen muss. Eine nackte ID darf keine lokale Aufgabe oder ein fremdes Konto treffen. Benötigt werden die Abfragen vom Faden zu Aufgabe und Lauf und zurück, auch nach Neustart. Die Oberfläche hat heute nur `based://mail/…` als Ziel.

Für Seite, Person und Mail bitte in `apps/web/src/worker/agents.ts` und `packages/brain/src/agents/delegate.ts` die explizite Quelle am Aufruf `delegate` unterstützen. Ziel ist ein gemeinsamer Schreibvorgang für Verbindung und Zuweisung mit `rowID` und `run.id` als Antwort. Heute benötigen Seite und Person erst `linkedTask` und dann `delegate` auf der neuen Zeile. Im Fehlerfall bleibt die angelegte Aufgabe bestehen. Für bestehende Aufgaben ist `rowID` verfügbar. Kein impliziter Versand von Objektdaten.

## J7 · Rückverweise aus geschriebenen Beiträgen

Für Connected in der Detailansicht bitte in `packages/brain/src/domain/relations.ts` (relationsOf) und
`apps/web/src/worker/host.ts` bei einem gespeicherten Aufgabenkommentar, Auftrag und eigenen Chatbeitrag
die internen Objektadressen des Beitrags indexieren. Benötigt werden Quelltyp, Quell-ID (Aufgabenzeile bzw.
Unterhaltung), Beitrags-ID und Zieltyp samt Ziel-ID. Nach Bearbeiten oder Löschen veraltete Treffer entfernen.
Bei Mail nur für das autorisierte Konto und nach explizitem Speichern, kein Export von Betreff oder Nachricht.
Die UI soll keine zweite Verknüpfung im Entwurf anlegen. In `packages/brain/src/agents/taskComments.ts`
bitte Links bei der Suche nach @Agent ausnehmen. Gegenwärtig löst auch ein Titel mit „ @Main agent“ aus.

## J8 · Zeitraum auf Home

`packages/brain/src/home/list.ts` beschränkt finishedItems auf 24 Stunden und zehn Ergebnisse. Für den
vollständigen Rückblick nach einem Wochenende bitte die Arbeit seit einem übergebenen Zeitpunkt mit Folgecursor
aus dem Store in `apps/web/src/worker/agents.ts` bereitstellen. Die UI kennzeichnet neue Ergebnisse erst einmal
innerhalb des gelieferten Fensters. Fehlende Historie ist keine Aussage darüber, dass nichts passiert ist.

## Abgleich am 17.12. mit 5e146682

Die Abschnitte oben protokollieren den damaligen Bedarf. Alle UI-Entwürfe von Aufgabe 2 sind ohne Merge geschlossen. [Abschlussbericht](2026-12-17-owner-ready.md).

- J3 ist serverseitig mit #242 beantwortet. Am Hinweis der Aufnahme nur `captureIdea.status === "filed"` zusammen mit einer gültigen, vom Original verschiedenen `pageID` als Ablage werten. Für die Zuordnung die stabile Aufnahme-ID und Quelle verwenden. Ohne fertiges Transkript bleibt das Original erhalten. Die Übernahme in den Sprachentwurf ist offen.
- J6 und J7 haben Aufgaben und Laufbezug aus #233. Der Resolver aus #231 sowie die gemeinsame Zuweisung mit Quelle, das kontogebundene Delegieren aus Mail und die Auflösung über `/mail/v1/task-links` aus #245 sind auf diesem Hauptstand nicht enthalten. Die Anforderungen an die Rückverweise bei gespeicherten Beiträgen bleiben offen.
- J8 braucht weiterhin die Abfrage über das bestehende Zeitfenster hinaus.
- J9 ist serverseitig beantwortet. Die [Übergabe des Servers](2026-12-17-astra-agents-handover.md) nennt Start, Claim, Status, Freigabe, Abbruch und einmaliges Einlösen. Eine Einladung für 120 Sekunden, sechs Ziffern ausschließlich am Hauptgerät eingeben. Der offene Fehler liegt im Aufruf über Menü und Suche und im Rückfokus.

## Nachtrag zu 43cef896

#249 ist auf main. Die bisherige Gruppierung und „Forget“ in der Agentenansicht bleiben verwendbar. Alte Einträge mit „Saved by“ ohne gespeicherte Herkunft nur anzeigen. Die freiwillige Ablage in Abo-Sitzungen braucht eine ausdrückliche Regel. Die Updatehinweise sind im Bericht ergänzt.
