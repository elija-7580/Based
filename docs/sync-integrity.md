# Sync-Datenintegrität: Befunde, Bewertung, offene Fragen

Stand: 12.12.2026, Branch `fable/sync-integrity`, Basis `origin/main` 121f624 (34 Commits nach 40c192f; im
Arbeitsbereich Sync unterscheiden sich beide nur in zwei Zeilen ohne Sync-Bezug: `openTasks` im Worker-Host,
`sampleRows` in `database-ops.ts`). Regeln des Clients stehen in `docs/sync-protocol.md`, Abschnitt „What the
TypeScript client guards against“. Diese Datei hält fest, was geprüft wurde und was bewusst offen bleibt.

## Befunde aus dem Review (Commit 40c192f)

| Nr. | Befund | Ergebnis | Test |
|---|---|---|---|
| 1 | Voll-Pull löscht gültige lokale Records, wenn der Server sie in einer Form schickt, die das Gerät nicht lesen kann | bestätigt, behoben | `integrity.test.ts` „1 · Voll-Pull“ |
| 1b | Eine Pull-Seite ohne Record-Liste wurde als leere Seite behandelt (im Voll-Pull: alles Lokale „weg“) | bestätigt, behoben | ebenda |
| 2 | Lokale Änderung an einer unlesbaren Zeile wird übersprungen, der Cursor zieht vorbei, sie geht nie mehr hinaus | bestätigt, behoben (Vormerkung) | „2 · beim Push fehlende Records“ |
| 2a | Laden nach Bedarf: Record nur in der Datei | widerlegt – `store.record` holt ihn nach | Gegenbeispiel-Test |
| 2b | Mehrere Änderungen desselben Records während des Pushs | widerlegt für den normalen Weg (neuer Log-Eintrag hinter dem Cursor); bestätigt für `rejected`/`restamped`: die erzwungene Server-Kopie überschrieb eine Änderung, die während der Anfrage entstand – behoben | zwei Tests |
| 2c | Tombstones | widerlegt – Löschungen sind eigene Log-Einträge und gehen immer hinaus | Test |
| 3 | Verspätete Antwort nach `stop()`/Serverwechsel ändert Store, Cursor, Uhr, Status | bestätigt, behoben (Client und Worker) | „3 · Stop und Serverwechsel“, `apps/web/src/worker/sync-lifecycle.test.ts` |
| 3b | Cursor wurden beim Serverwechsel mitgenommen: Eigenes ging nie an den neuen Server; lag dessen `oldestSeq` über dem alten Cursor, löschte ein Voll-Pull lokale Records | beim Prüfen gefunden, behoben | „Cursor gehören zum Server“ |
| 4 | Fehlgeschlagene Datei-Uploads | Wiederholung genügt für Netz- und Serverfehler (Gegenbeispiel). Drei Lücken behoben: Upload ohne Fortschritt kreiste endlos; fehlende Bytes verschwanden still aus der Warteschlange; Ergebnis des alten Servers galt nach einem Wechsel für den neuen | `assets-integrity.test.ts` |
| 4b | „Synced“, obwohl Uploads hängen | so gewollt und sichtbar: der Sync der Records wartet nicht auf Dateien, der Status trägt `assets.uploads`, `assets.failed` und `assets.paused` daneben. Ob die Oberfläche das deutlich genug zeigt, ist eine UI-Frage (Codex) | vorhandene Tests in `apps/web/src/worker/assets.test.ts` |
| 5 | Ungültiger, rückwärts laufender oder stehender Pull-Cursor | bestätigt, behoben; die Seite wurde bisher sogar angewendet, bevor `next` geprüft wurde | „5 · Pull-Cursor“ |
| 5b | Voll-Pull in jeder Runde, wenn die jüngste Server-Änderung ein abgeräumter Tombstone war (`next` < `oldestSeq`; der Long-Poll antwortet dann sofort) | beim Prüfen gefunden, behoben | ebenda |

| 6 | Uhr-Korrektur (BSD-286) erzeugte Stempel mit halben Millisekunden, wenn die Laufzeit der Messung ungerade war. Solche Records sind ungültig: der Server lehnt den ganzen Push ab (400), und nach dem Neustart kann das Gerät die eigene Zeile nicht mehr lesen. Betrifft nur Geräte, deren Uhr mehr als zwei Minuten abweicht | beim Schreiben der Tests gefunden, behoben: Korrektur in ganzen Millisekunden; vorhandene Zeilen werden mit gerundetem Stempel gelesen und nachgereicht | `clock-skew.test.ts` |

## Bewertung der Architektur (P2)

- **`SyncClient`** (rund 700 Zeilen): Eine Runde ist eine lange Methode mit Push- und Pull-Teil. Das ist lesbar,
  solange jede Regel dort steht, wo sie wirkt; ein Zerlegen in Klassen brächte für die Zuverlässigkeit nichts. Was
  konkret geholfen hat und jetzt da ist: eine Sitzungsnummer (`epoch`), an der jede Anfrage prüft, ob sie noch gilt,
  und eine Prüfung der Pull-Seite vor dem Anwenden. Sinnvoller nächster Schritt, falls die Datei weiter wächst:
  Push-Teil und Pull-Teil als zwei private Methoden mit einem gemeinsamen Runden-Kontext. Nicht jetzt.
- **`SqlitePersistence`**: Cursor, Vormerkungen und Server-Bindung liegen in `meta`, jeweils als eigener Schreibvorgang.
  Die Reihenfolgen sind so gewählt, dass ein Abbruch dazwischen nur zu Wiederholung führt (erst vormerken, dann
  Cursor). Eine gemeinsame Transaktion „Seite anwenden + Cursor setzen“ wäre strenger; sie verlangt, dass
  `applyRemote` und `setMeta` in einer SQLite-Transaktion laufen können (heute öffnet `write` seine eigene). Nutzen
  gering, weil erneutes Anwenden derselben Seite nichts ändert.
- **Worker-Host** (`host.ts`, rund 1700 Zeilen): Der Sync-Lebenszyklus ist eine Methode (`startSync`). Solange ein
  Wechsel immer `stop()` + neuer Client ist, genügt das. Der Rest der Datei gehört nicht zu diesem Auftrag.
- **Test-Server** (`packages/sync/test/fake-server.ts`) kennt weder Freigaben noch `restamped`; Tests dazu schreiben
  die Antwort um. Der echte Server wird in `apps/server/test` gegen denselben Client geprüft.

## Verbleibende Risiken

1. **Der Server überspringt Zeilen, die er selbst nicht lesen kann** (`SyncService.pull`). Ein Gerät im Voll-Pull
   sieht sie nicht und löscht seine gültige Kopie. Entsteht nur, wenn der Server älter ist als die Datei, die er
   führt (Rückschritt der Server-Version). Abhilfe wäre ein zusätzliches, optionales Feld `unreadable: [{kind, id}]`
   in der Pull-Seite, das der Client wie gesehene Schlüssel behandelt. Nicht umgesetzt, weil `ShareService.pull` die
   Seite mit `...page` an Gäste weiterreicht und das Feld dort gefiltert werden müsste (Berechtigungsmodell, siehe unten).
2. **Unlesbares aus einem normalen Pull wird nicht nachgeholt.** Ein Record in neuerer Form wird übersprungen, der
   Cursor zieht vorbei; nach dem Update kommt er erst wieder, wenn er sich ändert. Kein Datenverlust (der Server hat
   ihn), aber ein veralteter Stand auf dem Gerät. Abhilfe: die Bereiche der Seiten mit Übersprungenem merken und nach
   einem Update einmal neu lesen. Heute schützt davor im Wesentlichen die Protokollnummer (426).
3. **Unlesbare lokale Zeile gegen lesbaren Server-Record desselben Schlüssels:** `applyRemote` ersetzt die Zeile, ohne
   Stempel vergleichen zu können. Betrifft nur ein Gerät, das auf eine ältere Version zurückgesetzt wurde und eine
   ungepushte Änderung in neuer Form hält.
4. **Serverwechsel führt Workspaces zusammen.** Mit den Cursorn bei 0 gehen alle auf diesem Gerät entstandenen
   Records an den neuen Server; was das Gerät von anderen Geräten empfangen hat, bringen erst diese selbst mit. Das
   ist sicher (nichts wird gelöscht), aber eine Produktentscheidung: Soll ein Wechsel den ganzen lokalen Stand
   hinübertragen oder ausdrücklich nachfragen? Dieselbe Adresse mit anderem Server dahinter wird nur erkannt, wenn
   dessen Zähler unter dem Cursor liegt.
5. **Uhrkorrektur hat Sekunden-Auflösung** (Date-Header): Änderungen zweier Geräte innerhalb einer Sekunde können
   trotz Korrektur in der falschen Reihenfolge gewinnen.
6. **Datei-Uploads:** Schon hochgeladene Bytes eines abgebrochenen Imports bleiben auf dem Server (kein Löschweg,
   bekannt). `failed: "missing"` bleibt sichtbar, bis die Datei wieder auf dem Gerät liegt; einen Weg, den Eintrag zu
   verwerfen, gibt es in der Oberfläche nicht.
8. **`StampClock.now()`** (`packages/core/src/hlc.ts`, außerhalb dieses Auftrags) übernimmt jede Zahl der Geräte-Uhr
   ungeprüft. Der Sync rundet jetzt selbst; ein `Math.floor` dort wäre der zweite Riegel gegen Uhren mit Bruchteilen.
7. **Swift-Server und Swift-App** (`legacy/`) sind nicht geprüft und nicht geändert; die neuen Regeln gelten nur im
   TypeScript-Client. `packages/sync/test/swift-server.test.ts` läuft nur mit `BASED_SERVER_BIN`.

## Offene Fragen

### Berechtigungsmodell (Teilen)

- Gäste mit einem Cursor unter `oldestSeq` machen im TypeScript-Client einen Voll-Pull; `docs/sync-protocol.md` sagt,
  Gäste prüften `oldestSeq` noch nicht. Der Gast bekommt nur Sichtbares und löscht lokal den Rest – für ein reines
  Gast-Gerät richtig. Was gilt für ein Gerät, das von Besitzer auf Gast wechselt (oder umgekehrt) und denselben
  lokalen Workspace behält? Die Cursor-Bindung hängt nur an der Adresse, nicht an der Rolle.
- `rejected` erzwingt die Server-Kopie. Die abgelehnte lokale Änderung ist danach weg, ohne dass der Nutzer sie
  sieht (nur ein Log-Eintrag). Soll sie in den Papierkorb oder in eine Kopie gerettet werden?
- Ein Feld `unreadable` in der Pull-Seite (Risiko 1) dürfte Gästen nur Schlüssel aus ihrem Bereich nennen.
- Wer darf den Server einer Sitzung wechseln, und soll das Zusammenführen (Risiko 4) für Gäste gesperrt sein?

### Mac-App

- Die Tauri-App nutzt denselben Worker und denselben `SyncClient`; nativ geprüft wurde hier nichts (kein Mac in
  dieser Umgebung). Offen: Verhalten bei Ruhezustand mitten in einer Runde (die Anfrage scheitert spät, die Runde
  endet sauber – aber läuft der Timer danach sofort weiter?) und beim Beenden der App während eines Voll-Pulls
  (im Test als Neustart nachgestellt, nicht am echten Prozessende).
- Mehrere Fenster oder eine gleichzeitig offene Web-Sitzung auf demselben Rechner sind getrennte Dateien und getrennte
  Geräte; das ist nicht Teil dieser Prüfung.
- Die alte Swift-App (`legacy/`) spricht dasselbe Protokoll mit eigenem Client. Die Befunde 1, 2, 3 und 5 sind dort
  nicht untersucht. Laut Projektstand wird sie nicht mehr repariert; wer sie noch nutzt, sollte das wissen.

### Agents

- Agenten auf dem Server schreiben direkt in den Server-Store; Geräte holen das per Pull. Eine Bearbeitung, die ein
  Gerät offline am selben Record macht, gewinnt oder verliert nach Stempel wie zwischen zwei Geräten. Soll ein Agent
  eine neuere menschliche Änderung je überschreiben dürfen? Heute entscheidet allein die Uhr des Servers.
- Agenten-Läufe, die viele Records in kurzer Zeit schreiben, wecken jeden Long-Poll; die Geräte ziehen in Seiten
  nach. Nicht unter Last gemessen.
- Löscht ein Agent endgültig, entsteht ein Tombstone mit Server-Stempel. Ein Gerät, das den Record danach offline
  bearbeitet, bringt ihn zurück (neuere Bearbeitung gewinnt). Für Agenten gewollt?

## Punkte für das unabhängige Review

1. `bindCursors` (Serverwechsel, Server hinter dem Cursor): Ist das Zurücksetzen beider Cursor in jedem Fall harmloser
   als der alte Zustand? Besonders: `info.seq` von einem Server, der es falsch meldet.
2. Die Vormerkung beim Push (`deferredKeys`/`saveDeferred`): Fälle, in denen ein Schlüssel zu früh herausfällt.
3. Der Filter vor `applyRemote(…, rejected)`: gilt eine Freigabe-Ablehnung noch sicher, wenn der Nutzer weitertippt?
   (Erwartung: die nächste Runde lehnt erneut ab und erzwingt dann.)
4. `FULL_PULL_OWED_KEY`: ein Voll-Pull je Sitzung, solange der Server etwas Unlesbares führt – vertretbare Last?
5. `AssetSync.generation`: jeder Rückweg aus `flushOnce` nach einem Serverwechsel.
6. `failed: "missing"` in der Warteschlange (`meta assets.uploads`): ältere Builds lesen den Wert als „gescheitert“.
