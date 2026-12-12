# Routinen und Automatisierung: Zuverlässigkeit

Stand 12.12.2026, Branch `fable/domain-and-automation`. Code: `packages/brain/src/agents/{store,schedule,routines,agentRunner}.ts`,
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
| Fehlerhafte Ausführung | Lauf `failed`, Benachrichtigung, Vorschlag „Try again“ | unverändert |
| Abbruch und Wiederaufnahme | Lease je Lauf (5 min), Freigaben überstehen Neustart (`resume`) | unverändert |
| Endlosschleifen | 20 Läufe je Routine und Stunde. Zwei Routinen mit `by: "anyone"`, die einander auslösen, kamen zusammen auf 40 und mehr | Zusätzlich höchstens 60 Ereignis-Läufe aller Routinen zusammen je Stunde (`ROUTINE_MAX_EVENT_RUNS_PER_HOUR`), danach ein Vermerk je Routine |
| Rechte | Routinen laufen mit den Regeln ihres Agenten; Außenwirkungen gehen über Freigaben | unverändert. Siehe offene Risiken |

## Neue Schnittstellen

```ts
agents.fireDueSchedule(id, nowMs?)      // claim + Lauf in einem Schritt, feste Lauf-ID, Agent geprüft
agents.createSchedule(name, when, prompt, { timeZone: "Europe/Berlin" })   // Standard: Zone des Geräts
agents.updateSchedule(id, { when, timeZone })                              // Zone nur, wenn sich die Uhrzeit ändert
nextFire(parseSchedule(when, tz), after, tz); zonedTime(y, m, d, h, mi, tz); deviceTimeZone()
AgentRunBackend.fireDueSchedule?(id, nowMs)   // optional; AgentRunner nimmt es, wenn vorhanden
```

## Für Codex / Server (außerhalb dieses Branches)

1. `apps/server/src/scheduler.ts` `tick()`: `claimSchedule` + `createRun(scheduledRun(…))` durch
   `agents.fireDueSchedule(s.id, now)` ersetzen.
2. `apps/web/src/worker/agents.ts`: im Backend des AgentRunner `fireDueSchedule` anbieten
   (`(id, n) => agents.fireDueSchedule(id, n)`).
3. Routinen-Dialog: die Zone anzeigen („07:00 Europe/Berlin“) und beim Anlegen über MCP auf dem Server die Zone des
   Menschen mitgeben (sonst gilt UTC des Servers). Das Werkzeug `create_schedule` (`tools/agent-tools.ts`) kennt noch
   kein `timeZone`.
4. `docs/data-format.md`: Feld `ScheduleData.timeZone` (optional) eintragen.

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
