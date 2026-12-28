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

### Zweite Runde (12.12., nach dem Review von d0d4532)

| Nr. | Befund | Ergebnis | Test |
|---|---|---|---|
| 7 | Der Server überspringt Zeilen, die er selbst nicht lesen kann; ein Gerät im Voll-Pull löscht dann seine gültige Kopie | behoben: Pull-Seite nennt sie in `unreadable` (optional, nur wenn nötig); Gäste bekommen statt der Schlüssel `incomplete: true`; der Client schützt die Schlüssel bzw. löscht bei `incomplete` nichts | `apps/server/test/unreadable-rows.test.ts`, `integrity.test.ts` „6“ |
| 8 | Im normalen Pull Unlesbares kam nach einem Update erst wieder, wenn sich der Record änderte | behoben: Bereiche in `sync.v2.pullSkipped`, je Sitzung einmal (danach stündlich) neu gelesen | „6 · im Pull Unlesbares nachholen“ |
| 9 | Eine ungepushte, lokal unlesbare Zeile wurde von einem älteren Server-Stand ersetzt | behoben: Stempel aus der Rohzeile; älterer Stand wird zurückgehalten, bei unbekanntem Stempel bleibt die Zeile ebenfalls | „7 · lokal unlesbare, ungepushte Zeile“ |
| 10 | Serverwechsel führte von selbst zusammen (Entscheidung Elijá: nie ohne Zustimmung) | geändert: Wechsel und „Server hinter dem Cursor“ halten an, bis zugestimmt ist | „3“, „5“, `sync-lifecycle.test.ts` |
| 11 | Ein Gerät, das über 90 Tage weg war, holte mit einer eigenen Änderung Gelöschtes unbemerkt für alle zurück | behoben (28.12.2026): Es sieht zuerst nach, hält solche Änderungen zurück und fragt | `apps/server/test/long-away.test.ts` |
| 12 | Eine Löschung mit weit vorgehender Uhr behielt auf dem Gerät ihren Stempel; spätere Änderungen anderer kamen dort nicht an | behoben (28.12.2026): Der Server nennt seinen Stempel, das Gerät übernimmt ihn | ebenda |

### Schnittstelle „Serverwechsel bestätigen“ (für die Oberfläche)

- `StatusInfo.serverChange?: { from?, to, reason: "address" | "behind" }` (`apps/web/src/worker/protocol.ts`). Gesetzt,
  solange der Sync auf die Entscheidung wartet; `state` ist dann `"error"`, `detail` der Satz `SERVER_CHANGE_PAUSED`.
- `StoreClient.confirmServerChange(to)` → `true`, wenn genau dieser Wechsel wartete. Danach läuft sofort eine Runde.
  Eine Zustimmung für eine andere Adresse (veralteter Dialog) bewirkt nichts.
- „Disconnect“ und Escape trennen den Sync nach Prüfung der Zieladresse. Die Daten bleiben lokal.
  Erst nach der Zustimmung speichert die App die neue Adresse und das Token für andere Bereiche.
  Für einen erneuten Wechsel nach einer Ablehnung muss man den Server in den Einstellungen auswählen.
- Bis zur Zustimmung geht keine Anfrage an die neue Adresse (auch kein Long-Poll, keine Datei). Bei `behind` wird nur
  der Serverstand geprüft. Neue Uploads warten auf die Entscheidung. Der Marker `sync.v2.restorePending`
  hält die Sperre auch nach einem Neustart aufrecht, falls die Anfrage an `info` fehlschlägt.
- In `packages/sync`: `pendingServerChange(persistence, url)`, `approveServerChange(persistence, url)`,
  `SyncClient.serverChange`, `SyncClient.approveServerChange()`, Option `onServerChange`, `SyncServerChangeError`.
- Der Dialog zeigt das Ziel, die Anzahl der Einträge auf diesem Gerät und die Warteschlange für Uploads.
  Explizite Löschungen und neuere Änderungen können Daten ersetzen. Die Übertragung ist nicht rückgängig zu machen.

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

1. **Server-seitig Unlesbares** ist gemeldet und geschützt (Befund 7). Rest: Der Swift-Server (`legacy/`) meldet
   nichts; ein Gast erfährt keine Schlüssel und führt deshalb, solange der Server etwas Unlesbares hält, je Sitzung
   einen Voll-Pull aus, der nichts löscht (auch berechtigte Löschungen warten so lange).
2. **Nachholen (Befund 8):** Eine lange laufende Sitzung holt höchstens stündlich nach. Über 200 gemerkte Bereiche
   werden zu einem zusammengelegt (mehr zu lesen, nichts verloren). Ein geschuldeter Voll-Pull läuft weiter nur einmal
   je Sitzung.
3. **Schutz unlesbarer lokaler Zeilen (Befund 9)** gilt für Schlüssel in `sync.v2.pushDeferred` (höchstens 10 000).
   Unlesbare Zeilen ohne eigene, ungepushte Änderung ersetzt der Server-Stand weiter – gewollt, der Server hat sie.
   Eine Zeile mit unlesbarem Stempel bleibt, bis ein Update sie lesbar macht; ihr Bereich wird so lange je Sitzung
   neu gelesen.
4. **Serverwechsel (Befund 10):** Die Bindung hängt an der Adresse. Derselbe Server unter neuer Adresse (IP → Name,
   anderer Port) fragt ebenfalls und führt nach der Zustimmung alles neu zusammen – sicher, aber unnötige Arbeit.
   Ein anderer oder zurückgespielter Server unter derselben Adresse wird seit 22.12.2026 immer erkannt, auch wenn er
   schon weitergeschrieben hat (`boot` und `restored` in `info`, siehe sync-protocol.md; Tests
   `apps/server/test/restored-server.test.ts` und `apps/web/e2e/two-devices.spec.ts`). Ältere Server ohne `boot`
   erkennt das Gerät weiter nur am Zähler. Die Mac-App und jede andere Hülle, die
   `SyncClient` direkt startet, braucht den Dialog ebenfalls, sonst steht der Sync nach einem Wechsel still (mit
   Status, ohne Datenverlust).
5. **Uhrkorrektur hat Sekunden-Auflösung** (Date-Header): Änderungen zweier Geräte innerhalb einer Sekunde können
   trotz Korrektur in der falschen Reihenfolge gewinnen.
6. **Datei-Uploads:** Schon hochgeladene Bytes eines abgebrochenen Imports bleiben auf dem Server (kein Löschweg,
   bekannt). `failed: "missing"` bleibt sichtbar, bis die Datei wieder auf dem Gerät liegt; einen Weg, den Eintrag zu
   verwerfen, gibt es in der Oberfläche nicht.
8. **`StampClock.now()`** (`packages/core/src/hlc.ts`, außerhalb dieses Auftrags) übernimmt jede Zahl der Geräte-Uhr
   ungeprüft. Der Sync rundet jetzt selbst; ein `Math.floor` dort wäre der zweite Riegel gegen Uhren mit Bruchteilen.
7. **Swift-Server und Swift-App** (`legacy/`) sind nicht geprüft und nicht geändert; die neuen Regeln gelten nur im
   TypeScript-Client.

## Offene Fragen

### Berechtigungsmodell (Teilen)

- Gäste mit einem Cursor unter `oldestSeq` machen im TypeScript-Client einen Voll-Pull; `docs/sync-protocol.md` sagt,
  Gäste prüften `oldestSeq` noch nicht. Der Gast bekommt nur Sichtbares und löscht lokal den Rest – für ein reines
  Gast-Gerät richtig. Was gilt für ein Gerät, das von Besitzer auf Gast wechselt (oder umgekehrt) und denselben
  lokalen Workspace behält? Die Cursor-Bindung hängt nur an der Adresse, nicht an der Rolle.
- `rejected` erzwingt die Server-Kopie. Die abgelehnte lokale Änderung ist danach weg, ohne dass der Nutzer sie
  sieht (nur ein Log-Eintrag). Soll sie in den Papierkorb oder in eine Kopie gerettet werden?
- `unreadable` geht nur an den Besitzer; Gäste bekommen `incomplete: true` (verrät, dass im Bereich etwas Unlesbares
  liegt, sonst nichts). Reicht das, oder soll ein Gast auch das nicht erfahren (dann löscht sein Voll-Pull wieder)?
- Soll das Zusammenführen nach einem Serverwechsel für Gäste ganz gesperrt sein? Heute fragt es wie beim Besitzer.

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

1. `bindCursors`/`addressChange`: Ein Server, der `info.seq` zu niedrig meldet, hält den Sync jetzt an (Rückfrage)
   statt neu zusammenzuführen. Die Ausnahme „mit der alten Adresse nie etwas ausgetauscht“ (beide Cursor 0).
2. Die Vormerkung beim Push (`deferredKeys`/`saveDeferred`): Fälle, in denen ein Schlüssel zu früh herausfällt.
3. Der Filter vor `applyRemote(…, rejected)`: gilt eine Freigabe-Ablehnung noch sicher, wenn der Nutzer weitertippt?
   (Erwartung: die nächste Runde lehnt erneut ab und erzwingt dann.)
4. `FULL_PULL_OWED_KEY`: ein Voll-Pull je Sitzung, solange der Server etwas Unlesbares führt – vertretbare Last?
5. `AssetSync.generation`: jeder Rückweg aus `flushOnce` nach einem Serverwechsel.
6. `failed: "missing"` in der Warteschlange (`meta assets.uploads`): ältere Builds lesen den Wert als „gescheitert“.
7. `readPage` in `syncOnce`: Zurückhalten (`heldBack`) und das erneute Lesen gemerkter Bereiche – besonders
   ungestempelte Löschungen aus `ShareService.pull` gegen eine zurückgestellte Zeile.
8. `ShareService.pull`: `incomplete` statt `unreadable` für Gäste; `movedBetween` liefert unlesbare Kinder weiter
   stillschweigend nicht mit.
