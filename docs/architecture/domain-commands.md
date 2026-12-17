# Gemeinsame fachliche Befehle

Stand 12.12.2026, Branch `fable/domain-and-automation`. Code: `packages/brain/src/domain/`.

Web, CLI, MCP und Agenten sollen für dieselbe fachliche Operation denselben Code benutzen. Bisher hatte jede Hülle eigene
Wege (Worker-Ops, MCP-Werkzeuge, Agent-Werkzeuge). Die Befehle hier sind die gemeinsame Mitte; Adapter rufen sie auf und
übersetzen nur Ein- und Ausgabe.

## Aufbau

```ts
import { domain } from "@based/brain";

const ctx: domain.CommandContext = {
  store, agents,                    // WorkspaceStore, AgentStore
  actor: { kind: "user" },          // user | agent | mcp | cli | routine (+ id)
  permissions: new Set(["tasks.read", "tasks.write", "agents.assign"]),
};
const r = domain.runCommand(ctx, "task.complete", { taskID });
if (r.ok) show(r.value);            // r.changed: false, wenn nichts zu tun war
else toast(r.error.message);        // r.error.code ist maschinenlesbar, r.error.field nennt das Eingabefeld
```

Oder typisiert: `domain.execute(domain.taskComplete, ctx, input)`.

`execute` prüft in dieser Reihenfolge, bevor die Fachlogik läuft:

1. **Berechtigung** – fehlt `def.permission` in `ctx.permissions`: `forbidden`. Nichts wird gelesen.
2. **Eingabe** – zod-Schema (`strictObject`: unbekannte Felder sind ein Fehler): `invalid-input` mit `field`.
3. **Schreibschutz** – Befehle mit Wirkung im schreibgeschützten Workspace: `read-only`.

Ergebnisse sind Werte (`{ ok, value, changed }` oder `{ ok: false, error: { code, message, field? } }`). Ausnahmen
gibt es nur bei unerwarteten Fehlern des Stores.

`domain.describeCommand(def)` liefert Name, Kurzbeschreibung, Berechtigung, Außenwirkung, Wiederholungsregel und
JSON-Schema der Eingabe, also das, was eine MCP-Werkzeugliste, ⌘K oder eine CLI-Hilfe braucht.

## Befehle

| Name | Berechtigung | Außenwirkung | Mehrfach | Nutzt |
|---|---|---|---|---|
| `task.get` | tasks.read | none | safe | `getTask` (domain/tasks.ts) |
| `task.list` | tasks.read | none | safe | `listTasks` |
| `task.complete` | tasks.write | workspace | idempotent | `setValue` wie die Tabelle |
| `task.reopen` | tasks.write | workspace | idempotent | `setValue` |
| `task.changeStatus` | tasks.write | workspace | idempotent | `setValue` |
| `task.assign` | agents.assign | agentRun | deduplicated | `assignTask` (agents/taskAssignment.ts) |
| `task.addComment` | tasks.write | agentRun | keyed (`commentID`) | `addTaskComment` (agents/taskComments.ts) |

### Regeln im Einzelnen

- **complete**: setzt die Option „Completed“ (sonst die erste der letzten Status-Gruppe). Steht die Aufgabe schon in
  der letzten Gruppe (auch „Canceled“), bleibt sie, wie sie ist (`changed: false`).
- **reopen**: nur aus der letzten Gruppe zurück auf „Not started“ (sonst erste Option der ersten Gruppe).
- **changeStatus**: `statusID` oder `statusName` (ohne Groß/klein), genau eins von beiden.
- Status-Befehle schreiben wie die Ansichten als lokale Transaktion. `TaskRowAgents` sieht sie also: ein Workflow-Schritt
  für den neuen Status startet genauso wie beim Ändern in der Tabelle.
- **assign**: dieselben Prüfungen wie das Personen-Feld (Titel, abgeschlossen, Zuständiger, doppelt). Der Befehl schreibt
  den Zuständigen nicht in die Zeile: Das Feld bleibt die Quelle für „wer ist zuständig“, der Befehl legt nur die
  Ausführung an. Zweite Zuweisung an denselben Zuständigen gibt den bestehenden Lauf zurück (`duplicate: true`), auch
  nach einem Neustart, weil allein die gespeicherten Läufe zählen.
- **addComment**: Ohne `agents.assign` wird der Kommentar gespeichert, @Erwähnungen starten aber keine Läufe
  (`mentionsSkipped: true`). So kann ein Agent mit Schreibrecht keine Kette anderer Agenten anstoßen. Mit `commentID`
  (UUID) ist der Aufruf wiederholbar; dieselbe ID an einer anderen Aufgabe ist `conflict`. Autor: `agent:<id>` bei
  `actor.kind === "agent"`, sonst „me“.

### Fehlercodes

`forbidden`, `invalid-input`, `read-only`, `not-found`, `not-a-task`, `untitled`, `task-closed`, `no-status`,
`unknown-status`, `invalid-assignee`, `unknown-agent`, `unknown-squad`, `empty`, `conflict`. Offen für weitere.

## Berechtigungen je Adapter (Vorschlag für Codex)

Ein Adapter bekommt eine feste Liste. Ein Tastenkürzel oder ein Prompt erweitert sie nie.

| Adapter | Liste |
|---|---|
| Web/Desktop (Mensch) | tasks.read, tasks.write, agents.assign |
| MCP mit Owner-Token | tasks.read, tasks.write, agents.assign |
| MCP nur lesend | tasks.read |
| Agent im Lauf (`actor.kind: "agent"`) | tasks.read, tasks.write; agents.assign nur Leitung eines Squads |
| Routine | tasks.read, tasks.write |

Was ein gestarteter Lauf dann tut, prüfen weiterhin seine eigenen Regeln (permissions.ts, safety.ts, Freigaben im
Eingang). `effect: "external"` (Mail senden usw.) gibt es in diesem Satz noch nicht; solche Befehle bleiben
freigabepflichtig.

## Was noch fehlt

- Weitere Befehle für Inbox und Routinen sowie die Umstellung weiterer Adapter.

## HTTP-MCP

`packages/brain/src/tools/domain-tools.ts` ordnet jedem der sieben Aufgaben- und vier Projektbefehle ausdrücklich
ein Werkzeug zu. Die Namen stehen in `docs/mcp.md`. Der Server bestimmt Akteur und Rechte. Das Eingabeschema kommt
aus dem Befehl. Der HTTP-Test `apps/server/test/mcp-inventory.test.ts` vergleicht die gemeldeten Schemas und die
erfolgreich aufgerufenen Befehle mit dem gesamten Register. Ein neuer Eintrag braucht Werkzeug und Test.
Die Entscheidung über Verknüpfungen fällt in der Inbox, das einmalige Ausführen nach der Bestätigung beim Server.
