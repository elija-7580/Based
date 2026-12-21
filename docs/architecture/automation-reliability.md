# Routinen und Automatisierung: Zuverlässigkeit

Stand 22.12.2026. Code: `packages/brain/src/agents/{store,schedule,routines,agentRunner}.ts`,
Test `packages/brain/test/routines-reliability.test.ts`.

## Prüfung der bestehenden Architektur

| Thema | Befund vorher | Jetzt |
|---|---|---|
| Doppelte Ausführung, ein Gerät | `claimSchedule` schiebt `nextAt` synchron weiter; Ereignisse je `cause.key` höchstens einmal | unverändert |
| Doppelte Ausführung, zwei Geräte | Beide konnten denselben Termin übernehmen, bevor sie abgeglichen hatten: zwei Läufe mit zufälligen IDs | `fireDueSchedule` und `fireRoutine` vergeben eine feste Lauf-ID aus Routine + Termin bzw. Ereignis (`scheduleRunID`, `routineRunID`). Beide Geräte schreiben denselben Record, der Sync führt zusammen |
| Neustart | Verpasste Termine laufen einmal nach (`nextAt` auf den nächsten künftigen Termin) | unverändert, jetzt mit Test über drei Starts |
| Zeitzone | „daily 07:00“ wurde in der Zone des **ausführenden** Geräts gerechnet. Der Server (UTC) startete eine Berliner 07:00-Routine um 08:00 bzw. 09:00 Ortszeit | Neues optionales Feld `ScheduleData.timeZone` (IANA). Neue und neu getaktete Routinen halten die Zone fest; `claimSchedule` rechnet in ihr. Ohne Feld wie bisher |
| Sommerzeit | `Date.setHours` des Geräts | Mit Zone: Uhrzeit in der Lücke (02:30 im März) eine Stunde später, doppelte Stunde (Oktober) einmal, beim ersten Auftreten. 07:00 bleibt über die Umstellung 07:00 |
| Wiederholte Ereignisse | `row.changed` mit `updatedAt` im Schlüssel, Mail mit Message-ID, Termin mit Beginn | unverändert; dazu feste Lauf-ID |
| Gelöschte Agenten | `deleteAgent` hängt Routinen an den Hauptagenten. Kam ein Lauf vor dem Abgleich zustande, lief er mit unbekanntem Agenten | Fehlt der Agent: abgebrochener Lauf mit Grund „the agent of this routine no longer exists“, nie still als Hauptagent (der mehr Rechte haben kann). „Run now“ meldet einen Fehler |
| Fehlerhafte Ausführung | Lauf `failed`, Benachrichtigung, Vorschlag „Try again“ | Vorübergehende Fehler wiederholen sich selbst (nächster Abschnitt), der Rest wie bisher |
| Abbruch und Wiederaufnahme | Lease je Lauf (5 min), Freigaben überstehen Neustart (`resume`) | unverändert |
| Endlosschleifen | 20 Läufe je Routine und Stunde. Zwei Routinen mit `by: "anyone"`, die einander auslösen, kamen zusammen auf 40 und mehr | Zusätzlich höchstens 60 Ereignis-Läufe aller Routinen zusammen je Stunde (`ROUTINE_MAX_EVENT_RUNS_PER_HOUR`), danach ein Vermerk je Routine |
| Rechte | Routinen laufen mit den Regeln ihres Agenten; Außenwirkungen gehen über Freigaben | unverändert. Siehe offene Risiken |

## Läufe erholen sich selbst (22.12.2026)

Code: `packages/brain/src/agents/recovery.ts`, Test `packages/brain/test/recovery.test.ts`. Anlass waren Läufe auf dem
echten Server, die an einem Neustart, einem Abo-Limit („resets 9pm“) und einer kurz abgelehnten Anmeldung scheiterten
und danach auf jemanden warteten, der „Try again“ drückt.

| Ursache | Verhalten |
|---|---|
| Netz, Überlast, HTTP 408/425/429/5xx, Sitzung abgebrochen, zu viele offene Sitzungen | neuer Versuch nach 1, 5 und 30 Minuten |
| Limit des Abos | zur genannten Uhrzeit plus 2 Minuten; ohne Uhrzeit nach 30 Min, 1 h, 1 h, 2 h, 2 h |
| Anmeldung abgelehnt | nur Routinen: ein zweiter Versuch nach 5 Minuten. Wer selbst einen Auftrag gibt, liest den Grund sofort |
| Server oder App beendet, Update, Absturz | beim nächsten Start sofort weiter, danach wie bei Netzfehlern |
| Guthaben, falscher Schlüssel, eigene Budgets, Zeitlimit des Laufs, Unbekanntes | kein neuer Versuch, der Lauf scheitert und meldet sich |

- **Grenze:** Automatisch wiederholt wird nur, was nachweislich noch nichts geschrieben hat (`retryBlock`, dieselbe
  Regel wie bei „Try again“), keine erteilte Freigabe verbraucht und jünger als 24 Stunden ist. Sonst meldet sich der
  Lauf wie bisher als gescheitert. Nur Routinen (`schedule`) und Aufträge (`subagent`).
- **Sichtbar:** Der wartende Lauf zeigt „Tries again 07:05“ und den Grund. Eine Meldung gibt es erst, wenn kein Versuch
  mehr folgt.
- **Beenden:** `AgentRunner.shutdown()` übergibt laufende Läufe, bevor Datenbank und Agenten-Sitzungen schließen
  (`Scheduler.stop()` steht deshalb am Anfang von `App.close()`).
- **Anfragen an den Hauptagenten** (`TaskRunner`) warten bei Überlast und Limits mit denselben Pausen, statt nach zwei
  Fehlern als Notiz abgelegt zu werden. Die Pause steht nur im Speicher.

## Neue Schnittstellen

```ts
agents.fireDueSchedule(id, nowMs?)      // claim + Lauf in einem Schritt, feste Lauf-ID, Agent geprüft
agents.createSchedule(name, when, prompt, { timeZone: "Europe/Berlin" })   // Standard: Zone des Geräts
agents.updateSchedule(id, { when, timeZone })                              // Zone nur, wenn sich die Uhrzeit ändert
nextFire(parseSchedule(when, tz), after, tz); zonedTime(y, m, d, h, mi, tz); deviceTimeZone()
AgentRunBackend.fireDueSchedule?(id, nowMs)   // optional; AgentRunner nimmt es, wenn vorhanden
```

Alle Anschlüsse sind erledigt (geprüft 22.12.2026): Server und App rufen `fireDueSchedule`, `create_schedule` verlangt
eine Zeitzone für Uhrzeiten und fragt vor dem Anlegen, das Feld steht in `docs/data-format.md`.

## Offene Risiken

- **Rechte über create_schedule.** Das Werkzeug legt Routinen des Hauptagenten an. Kann ein Agent mit engeren Regeln
  es aufrufen, läuft seine Routine später mit den Regeln des Hauptagenten. Vorschlag: Routinen, die ein Agent anlegt,
  laufen als dieser Agent (`agentID` = Aufrufer), und der Aufrufer darf `agentID` nicht auf einen anderen setzen.
  Liegt in `tools/` und braucht eine Entscheidung.
- **Ereignisse in der Ruhezeit** (60 s / 15 s) liegen nur im Speicher des `RoutineWatcher`. Wird Based in dieser Zeit
  geschlossen, geht das Ereignis verloren.
- **Tombstone und feste Lauf-ID.** Löscht jemand einen Ereignis-Lauf und dasselbe Ereignis kommt wieder (gleicher
  Schlüssel), entsteht derselbe Record erneut. Wie der Sync einen neuen Record unter einer gelöschten ID behandelt,
  ist nicht mit zwei Geräten geprüft.
- **Alte Routinen ohne Zone** rechnen weiter in der Zone des ausführenden Geräts, bis jemand die Uhrzeit ändert.
  Kein automatisches Nachtragen, weil das jeden Workspace umschriebe.

## Performance (Auftrag 7)

Messung: `BASED_BENCH=1 pnpm --filter @based/brain exec vitest run test/domain-bench.test.ts` (Größen über
`BASED_BENCH_SIZES`). Synthetischer Workspace mit festem Zufall: n Records unter der Wurzel (45 % Läufe, 20 %
Benachrichtigungen, Kommentare, Aufträge, Vorschläge, Seiten) und n/10 Aufgaben-Zeilen. Median aus 5 Durchläufen
(sync: 3), Container ohne Last, Node 22. Ohne `BASED_BENCH` wird der Test übersprungen.

### Befund vor der Optimierung (10.000 Records)

| Messung | vorher | nachher |
|---|---:|---:|
| `InboxStore.sync()` | 2.425 ms | 26 ms |
| `TaskRowAgents.assignRow` (3 Zuständige) | 8,4 ms | 3,3 ms |

Ursache sync: `agentName` las je Lauf die ganze Workspace-Wurzel (`AgentStore.agentName` → `agents()` →
`listRecords`), also Läufe × Records. Bei 50.000 Records wären das rund eine Minute je Abgleich gewesen. Jetzt einmal
je Abgleich. Ursache assignRow: je Zuständigem drei Durchgänge (`agents()`, `squads()`, `runs()`); jetzt einer je Zeile
(`AssignLookup`).

### Stand nach der Optimierung

| Messung | 1.000 | 10.000 | 50.000 |
|---|---:|---:|---:|
| listRecords(agentRun) | 0,45 ms | 1,96 ms | 23,85 ms |
| AgentStore.snapshot() | 1,15 ms | 6,66 ms | 61,73 ms |
| assignTask (Doppel-Prüfung) | 0,15 ms | 2,81 ms | 20,69 ms |
| TaskRowAgents.assignRow (3 Zuständige) | 0,28 ms | 3,33 ms | 29,6 ms |
| InboxStore.sync() | 3,85 ms | 25,87 ms | 187,44 ms |
| inboxItems + queryInbox | 2,9 ms | 25,98 ms | 141,88 ms |
| listTasks (Zeilen, Requests, Aufträge) | 1,82 ms | 16,04 ms | 82,88 ms |
| getTask | 0,38 ms | 3,7 ms | 38,83 ms |
| listProjects | 0,2 ms | 3,2 ms | 28,86 ms |
| RelationIndex bauen + relationsOf | 1,13 ms | 10,84 ms | 79,39 ms |
| relationsOf (Index steht) | 0,01 ms | 0,01 ms | 0 ms |

Alles wächst jetzt linear. Der verbleibende Grundpreis ist der Durchgang über `children("w")`: jeder Record-Typ
liegt unter derselben Wurzel, `listRecords` liest also immer alles. `listRecordsOf` (neu) liest mehrere Typen in einem
Durchgang; die neuen Schnittstellen nutzen es.

### Empfehlung (nicht gebaut, braucht packages/core)

Ein Typ-Index im Store (`store.childrenOfType("w", type)`, nachgeführt in `_set`/`_remove` wie `childIndex`) würde
`listRecords` von O(alle Records) auf O(Records des Typs) bringen, ohne Datenformat oder Protokoll zu ändern. Das ist
der nächste Schritt, wenn 50.000 Records realistisch werden; eine eigene Datenbank ist nach diesen Zahlen nicht nötig.
Ein Cache über `store.revision` in brain wurde verworfen: Lesezugriffe innerhalb einer laufenden Transaktion würden
veraltete Listen sehen.
