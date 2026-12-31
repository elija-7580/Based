# Routinen und Automatisierung: Zuverlässigkeit

Stand 22.12.2026. Code: `packages/brain/src/agents/{store,schedule,routines,agentRunner}.ts`,
Test `packages/brain/test/routines-reliability.test.ts`.

## Prüfung der bestehenden Architektur

| Thema | Befund vorher | Jetzt |
|---|---|---|
| Doppelte Ausführung, ein Gerät | `claimSchedule` schiebt `nextAt` synchron weiter; Ereignisse je `cause.key` höchstens einmal | unverändert |
| Doppelte Ausführung, zwei Geräte | Beide konnten denselben Termin übernehmen, bevor sie abgeglichen hatten: zwei Läufe mit zufälligen IDs | `fireDueSchedule` und `fireRoutine` vergeben eine feste Lauf-ID aus Routine + Termin bzw. Ereignis (`scheduleRunID`, `routineRunID`). Beide Geräte schreiben denselben Record, der Sync führt zusammen. Das macht nur den Eintrag einmalig, nicht die Arbeit; seit 27.12.2026 siehe „Ein Lauf, ein Gerät“ |
| Neustart | Verpasste Termine laufen einmal nach (`nextAt` auf den nächsten künftigen Termin) | unverändert, jetzt mit Test über drei Starts |
| Zeitzone | „daily 07:00“ wurde in der Zone des **ausführenden** Geräts gerechnet. Der Server (UTC) startete eine Berliner 07:00-Routine um 08:00 bzw. 09:00 Ortszeit | Neues optionales Feld `ScheduleData.timeZone` (IANA). Neue und neu getaktete Routinen halten die Zone fest; `claimSchedule` rechnet in ihr. Ohne Feld wie bisher |
| Sommerzeit | `Date.setHours` des Geräts | Mit Zone: Uhrzeit in der Lücke (02:30 im März) eine Stunde später, doppelte Stunde (Oktober) einmal, beim ersten Auftreten. 07:00 bleibt über die Umstellung 07:00 |
| Wiederholte Ereignisse | `row.changed` mit `updatedAt` im Schlüssel, Mail mit Message-ID, Termin mit Beginn | unverändert; dazu feste Lauf-ID |
| Gelöschte Agenten | `deleteAgent` hängte Routinen an den Hauptagenten (bis 25.12.2026). Kam ein Lauf vor dem Abgleich zustande, lief er mit unbekanntem Agenten | Fehlt der Agent: abgebrochener Lauf mit Grund „the agent of this routine no longer exists“, nie still als Hauptagent (der mehr Rechte haben kann). „Run now“ meldet einen Fehler. Seit 25.12.2026 pausiert `deleteAgent` die Routinen des Agenten; einschalten geht erst, wenn jemand einen anderen Agenten wählt. Wartende Läufe eines gelöschten Agenten enden beim Start mit Grund |
| Fehlerhafte Ausführung | Lauf `failed`, Benachrichtigung, Vorschlag „Try again“ | Vorübergehende Fehler wiederholen sich selbst (nächster Abschnitt), der Rest wie bisher |
| Abbruch und Wiederaufnahme | Lease je Lauf (5 min), Freigaben überstehen Neustart (`resume`) | unverändert |
| Endlosschleifen | 20 Läufe je Routine und Stunde. Zwei Routinen mit `by: "anyone"`, die einander auslösen, kamen zusammen auf 40 und mehr | Zusätzlich höchstens 60 Ereignis-Läufe aller Routinen zusammen je Stunde (`ROUTINE_MAX_EVENT_RUNS_PER_HOUR`), danach ein Vermerk je Routine |
| Rechte | Routinen laufen mit den Regeln ihres Agenten; Außenwirkungen gehen über Freigaben | unverändert. Siehe offene Risiken |

## Ein Lauf, ein Gerät (27.12.2026)

Führt der Server selbst nichts aus, laufen Routinen in den offenen Apps. Die Lease am Lauf steht zuerst nur auf dem eigenen
Gerät; zwei Geräte mit demselben Takt begannen deshalb beide, und das spätere überschrieb beim Abgleich die Lease des
früheren. Darum fragt die App vor dem Anlegen, vor jedem Schritt und vor der Übernahme eines verlassenen Laufs den Server
(`AgentRunnerOptions.reserve`, `apps/web/src/tasks/runClaims.ts`, `apps/server/src/run-claims.ts`). Wer die Zusage nicht
hat, schreibt nichts. Die Regel steht in `packages/brain/src/agents/recovery.ts` bei `RUN_NEW`.

| Fall | Verhalten |
|---|---|
| Kein Server verbunden | wie bisher, das Gerät beginnt selbst |
| Server antwortet nicht oder langsam (10 s) | nichts beginnt, der nächste Takt (30 s) fragt wieder. Dieselbe Regel wie bei `reservesQueue` |
| Antwort verloren, Zusage erteilt | dieselbe Kennung bekommt sie beim nächsten Fragen wieder |
| App nach der Zusage beendet | die Zusage endet nach fünf Minuten wie eine Lease, dann übernimmt ein anderes Gerät |
| Gerät ohne Modell für den Lauf | es legt ihn an, führt ihn aber nicht aus. Er wartet auf ein Gerät, das ein Modell hat, und sagt das. Ganz ohne Server endet er wie bisher mit „No model is set up“ |
| Freigabe (`resume`) | ein eigener Schritt: Auch hier bekommt nur ein Gerät die Zusage. Meldet es sich fünf Minuten nicht, endet der Lauf mit „no confirmed result“, statt den erlaubten Aufruf zu wiederholen |
| Gerät mit altem Stand | ein älterer Versuch als der bekannte wird nicht vergeben |
| Uhr eines Geräts geht falsch | Lease und Termine zählen nach der Uhr des Servers; einen fremden Lauf übernimmt ein Gerät erst, wenn der Server die Lease für abgelaufen hält |
| Termin eines fremden Kalenders, Server führt selbst aus | die App legt den Lauf an (Zusage `new`), der Server führt ihn aus |
| Älterer Server (404) | wie bisher; zwei offene Geräte können dort doppelt laufen |
| Ältere App neben neuer | die ältere fragt nicht und kann denselben Lauf beginnen |
| Server startet zwischen Zusage und Abgleich neu | die Zusage bleibt in `server_run_claims` erhalten. Andere Geräte warten auf den Ablauf, eine unbestätigte Freigabe wird nicht erneut vergeben |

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
- **Anfragen an den Hauptagenten** (`TaskRunner`) warten bei Überlast und Limits mit denselben Pausen. Die Zeit bis
  zum nächsten Planversuch steht im Auftrag (`planRetry`) und gilt auch nach einem Neustart.
- **Fortsetzen** behält bei einem sicheren Leseversuch die Laufkennung, den Verbrauch, das gewählte Modell und das
  Gespräch. Die nächste Anfrage erhält bereits gespeicherte Werkzeugergebnisse. Ein unvollständiger Entwurf bleibt
  im Verlauf. Die Wiederaufnahme nach einem Antwortlimit löst ein Mensch am betroffenen Schritt aus.
- **Warteschlange** sortiert bereitstehende Schritte nach Priorität und Alter. Ein pausierter Schritt hält keinen Platz.
  Beim Übernehmen prüft der Store erneut Abhängigkeiten, Pause, Gerätevorgabe, Versuch und frühesten Beginn.

### Abnahme 22. 12. 2026: Kette „zuweisen → Ergebnis sehen“ am laufenden Server geprüft

Gespielt mit einem echten lokalen Server und einem Testmodell (Anthropic-Schnittstelle, `BASED_ANTHROPIC_BASE_URL`):
App geschlossen, Neustart mit SIGTERM und `kill -9`, Freigabe mitten im Lauf, Fehler 500/400, hängendes Modell, drei
Läufe gleichzeitig, Server aus beim Zuweisen. Was dabei geändert wurde:

- **Harter Absturz:** Der Server merkt sich lokal die Kennungen früherer Starts (`apps/server/src/run-owners.ts`,
  Tabelle `server_run_owners`, nicht synchronisiert). Eine Lease mit einer solchen Kennung übernimmt `AgentRunner.tick`
  sofort (`deadOwner`), statt fünf Minuten auf ihren Ablauf zu warten. Leases anderer Server und Geräte bleiben unberührt.
- **Auftrag auf Home, App gleich zu:** Die Lease am Auftrag gilt zwei Minuten und wird verlängert, solange ein Prozess
  daran arbeitet (`TASK_LEASE_SECONDS`, `runner.ts`). Der Server übernimmt nach gut zwei statt gut fünf Minuten.
- **Squads auf dem Server:** Die Werkzeuggruppe „team“ gehört zur Server-Engine. Im Lauf darf nur die laufende Leitung
  `delegate_task` rufen, immer an ihrem eigenen Lauf, höchstens 24-mal (`WorkspaceTools.callForRun`).
- **Fehlertexte:** `httpErrorText` (`messages.ts`) macht aus dem JSON-Körper eines Anbieters einen Satz mit Status und
  Fehlerart („HTTP 400: Your credit balance is too low … (invalid_request_error)“). `recovery.ts` liest weiter denselben Text.
- **Warten mit Grund:** `apps/web/src/home/runWait.ts` nennt unter einem eingereihten Lauf den letzten Fehler, einen
  nicht erreichbaren Server oder ein fehlendes Modell auf dem Server.

Offen bleibt: Ein Lauf, der nach einer Freigabe schon geschrieben hat und dann abstürzt, scheitert mit „Interrupted“
und „Retry blocked“ (richtig, er wird nicht blind wiederholt), der Text nennt aber die App statt des Servers.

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

Am 22. 12. 2026 mit dem Code abgeglichen:

- **Alte Routinen ohne Zone** rechnen weiter in der Zone des ausführenden Geräts, bis jemand die Uhrzeit ändert.
  Kein automatisches Nachtragen, weil das jeden Workspace umschriebe.

Erledigt: Ereignisse in der Ruhezeit (60 bzw. 15 s) gehen auch ohne Server nicht mehr verloren, wenn die App in dieser
Zeit schließt. Die App hält sie in der lokalen Datei (`apps/web/src/worker/routineJournal.ts`) und holt sie beim nächsten
Öffnen nach; die feste Lauf-ID verhindert einen zweiten Lauf, falls ein Server schneller war. Legt ein Agent eine Routine an oder ändert er sie, braucht das eine Freigabe, außer der Hauptagent tut es ohne
Projekt und mit ausdrücklich erlaubter Regel (`agentRunner.ts`, `rules`). Ein gelöschter Ereignis-Lauf entsteht nicht neu,
weil `fireRoutine` auch die gelöschten Kennungen prüft.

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

## Abgeschaltet heißt abgeschaltet (25.12.2026)

Vor dem Start prüft `AgentStore.claimRun` jeden wartenden Lauf noch einmal (`startStop`), auf dem Server und in der App:

- **Routine pausiert oder gelöscht:** Der Lauf endet als „Skipped“ mit Grund. Pausieren und Löschen beenden wartende
  Läufe schon selbst; die Prüfung beim Start fängt Änderungen von anderen Geräten ab. „Run now“, „Retry“ und eine
  erteilte Freigabe sind ausdrücklich gewollt und laufen weiter. Ein Lauf, der schon arbeitet, wird nicht abgebrochen.
- **Agent gelöscht:** Der Lauf endet mit Grund, statt mit den Verbindungen des Hauptagenten zu laufen. Fehlt der Agent
  oder die Routine nur, weil der Abgleich noch aussteht (kein Löschvermerk), wartet der Lauf.
- **Dieselbe Routine arbeitet schon:** Der Lauf wartet. Nach der Uhr wartet höchstens einer; ein neuerer Termin ersetzt
  ihn. Läufe aus Ereignissen (Mail, Zeile) werden nie ersetzt, sie laufen nacheinander.

`updateSchedule` rechnet den nächsten Termin nur neu, wenn sich Zeit, Zeitzone oder Auslöser wirklich ändern. Der Dialog
schickt sie bei jedem Speichern mit. Eine wartende Mail-Zustellung wird vor dem Start neu zugeordnet: Passt die Routine
nicht mehr zur Mail, entfällt sie.

**Grenze:** Zwei Geräte, die sich nicht erreichen, sehen den laufenden Lauf des anderen nicht. Ein Lauf, der auf eine
Freigabe wartet, sperrt die Routine nicht.

## Abnahme von Projektaufträgen (31.12.2026)

Eine Nachricht im Hauptgespräch verweist über die Projekt-ID auf die Leitung. `conversationEntries` liefert
einen Eintrag für diesen Auftrag am ursprünglichen Zeitpunkt. `team.parts` nennt die Teilaufträge, `team.status`
den gemeinsamen Stand. Erst `team.result` enthält den vollständigen Bericht. Der Text der Leitung allein kann
noch eine Übergabebestätigung sein. Projektchat und Hauptgespräch benutzen dafür `projectRunEntry`.
Eine Frage zum Ergebnis läuft über `projectFollowUp` und `sendProjectTurn` mit der ursprünglichen
`replyTo`-Kennung. Die Zuordnung wird beim Senden und bei der Übernahme geprüft. Ein Entwurf bleibt erhalten.
Eine fachliche Rückfrage hat eine eigene Kennung. Ihre Antwort kann keine Werkzeugfreigabe erteilen.

### Wiederanlauf für Geräte und Sync

`bash scripts/project-team-soak.sh` führt einmal vier Testsuiten auf isolierten Datenbanken aus. Die Tests
verwenden zwei gleichnamige Projekte, zwei unabhängige Kopien des Client-Zustands und simulierte Werkzeuge.
`project-team-restart.test.ts` schließt den Scheduler samt SQLite-Datei während eine Antwort aussteht und eine
Freigabe wartet. Nach dem Öffnen treffen gegensätzliche Antworten und ein alter Sync-Stand ein. Nur die erste
gültige Entscheidung zählt. Die spätere Lieferung von 37 Plätzen aus der Testdatei und Beleg 42 müssen beim
selben Auftrag landen. Bei Ablehnung, Zielwechsel oder Abbruch darf keine Wirkung eintreten. Eine Nachfrage
kennt beide Befunde und erzeugt keine weitere Aufgabe.

`project-queue.test.ts` deckt zusätzlich den Abbruch ohne Freigabe der Ausführungsrechte, den Wechsel des
Workers, verspätete Antworten, Gerätebindung, Budget und unvollständige Antworten ab. Die SQLite-Tests prüfen
beide Record-Formate. Die Serverausführung läuft dabei ohne aktiven Mac-Client. Ein echter App-Abbruch auf
zwei Geräten mit getrennter Netzverbindung bleibt ein eigener Gerätetest.

### Wiederholung für die Integration

Für einen Tag Wiederanläufe auf einem Testrechner `bash scripts/project-team-soak.sh 86400` ausführen.
Die Ausgabe pro Durchlauf mit dem geprüften Commit sichern. Die erste verletzte Erwartung bricht den Lauf ab.
Jeder Durchlauf erzeugt neue Datenbanken und prüft während des Durchlaufs die Wiederaufnahme derselben Läufe.
Das misst wiederholte Neustarts. Für einen durchgehend geöffneten Workspace zusätzlich die Geräteprüfung
mit gesperrtem Mac, offline wartendem Gerät und späterer Rückkehr des Geräts durchführen.

Die sichtbare Übergabe mit `BASED_E2E_PORT=48804 BASED_SCREENSHOTS=1 pnpm --filter @based/web exec playwright test --trace off project-team.spec.ts project-results.spec.ts`
prüfen. Bei freiem Port entstehen in Chromium Bilder für beide Themes mit synthetischen Daten.
