# Beziehungen zwischen Objekten (lesend)

Stand 12.12.2026, Branch `fable/domain-and-automation`. Code: `packages/brain/src/domain/relations.ts`, Test
`packages/brain/test/domain-relations.test.ts`. Ziel: eine spätere „Connected“-Ansicht an jedem Objekt.

## Grundsatz

Es wird nichts gespeichert. Jede Kante steht schon in einem Record und wird nur gesammelt. Keine zweite Datenhaltung,
keine Migration.

## Objekte

`objectRefOf(store, id)` → `{ type, id }`:

| type | woran erkannt |
|---|---|
| run, request, project, agent, squad, routine, plan, comment | Record-Typ (`agentRun`, `agentTask`, `agentProject`, `agentProfile`, `agentSquad`, `agentSchedule`, `agentPlan`, `taskComment`) |
| file, folder | `driveFile`, `driveFolder` |
| task | Zeile eines Aufgaben-Trackers |
| person, company | Zeile der CRM-Datenbanken People/Companies (feste IDs) |
| row | jede andere Datenbankzeile |
| page | alles andere |

Wer `row` für eine Aufgabe sagt, bekommt dieselben Kanten wie mit `task`.

## Kanten

| Art | Label | von → nach | Quelle |
|---|---|---|---|
| trigger | task | task → run | `run.taskRowID` |
| result | result in task | run → task | Ergebnis-Block `taskResultBlockID(run)` existiert |
| trigger | request | request → run | `run.taskID` |
| trigger | follow-up | run → run | `run.parentID` (Nachfrage, Weitergabe im Squad) |
| trigger | routine | routine → run | `run.scheduleID` |
| trigger | event | page/row/task → run | `run.trigger.subjectID` bei Ereignis-Routinen |
| trigger | plan | plan → run, request/run → plan | `run.planID`, `plan.taskID`, `plan.runID` |
| reference | depends on | run → run | `run.dependsOn` |
| reference | project | run/request/routine/plan → project | `projectID` |
| reference | agent, squad | run/routine → agent/squad | `agentID`, `squadID` |
| reference | project page, context | project → page | `pageID`, `contextPages` |
| result | note, created | request → page/Objekt | `noteID`, `targets` |
| reference | comment on | comment → task | `comment.rowID` |
| trigger | mention | comment → run | `comment.runIDs` |
| result | reply | run → comment | Antwort-Kommentar mit abgeleiteter ID |
| reference | leader, member | squad → agent | Squad-Record |
| reference | assignee | task → agent/squad | Personen-Werte `agent:`/`squad:` in Trackern |
| reference | relation:&lt;Name&gt; | Zeile → Zeile/Person/Firma | Relationswerte der gefragten Zeile (jede Datenbank) |
| reference | mention | page/… → Objekt | LinkIndex der App (Erwähnungen, Links) |

## Schnittstelle

```ts
const ix = new domain.RelationIndex(store);
const off = ix.attach();                         // einmal je Store, z. B. im Worker
const c = domain.relationsOf(ix, { type: "task", id }, { links });   // links: LinkIndex des Store-Hosts
c.outgoing; c.incoming;                          // Relation { kind, label, from, to }
```

Gelöschte oder im Papierkorb liegende Gegenstücke fallen weg (der Hauptagent zählt immer als vorhanden).

## Kosten

- Der Index liest die Workspace-Wurzel einmal (`listRecordsOf`) und die Zeilen der Aufgaben-Tracker. Er wird erst
  wieder gebaut, wenn sich ein indizierter Record, eine Tracker-Zeile oder eine Datenbank ändert. Tippen in einer Seite
  baut ihn nicht neu (Test „Kosten“).
- Relationswerte beliebiger Zeilen und Seiten-Erwähnungen werden nur für das gefragte Objekt gelesen.
- Messwerte: siehe automation-reliability.md, Abschnitt Performance.

## Lücken (bewusst)

- Eingehende Einweg-Relationen fremder Datenbanken (Zeile X zeigt auf Y, Y weiß nichts davon) erscheinen nur, wenn der
  LinkIndex sie kennt oder die Relation zweiseitig ist. Ein Index darüber bräuchte einen Durchgang über alle Zeilen
  aller Datenbanken; das gehört in den Store-Host (Worker), nicht ins Rendern.
- Dateien: Drive-Dateien haben heute keine Verweise auf Aufgaben oder Läufe. Sobald ein Lauf Dateien anlegt, sollte
  er sie wie `targets` an Requests nennen (additives Feld am Lauf).
- Mails und Termine sind keine Workspace-Records und fehlen deshalb.
- Inbox-Einträge zu einem Objekt liefert `queryInbox(items, { target })` (inbox-contract.md), nicht dieser Index.
