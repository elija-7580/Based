# Aufgaben und Projekte: gemeinsame Leseschnittstelle und Migrationsvorschlag

Stand 12.12.2026, Branch `fable/domain-and-automation`. Code: `packages/brain/src/domain/tasks.ts`,
`packages/brain/src/domain/projects.ts`. Nichts in diesem Dokument schreibt Daten um; es wird gelesen, was heute
gespeichert ist (docs/data-format.md: nur additiv, kein Workspace-weites Umschreiben).

## Teil 1 · Aufgaben

### Befund (Ist-Zustand im Code)

| Was | Record | Kennung | Zuständig | Ausführung |
|---|---|---|---|---|
| Tracker-Aufgabe | Zeile einer Datenbank mit `props.tracker: "tasks"` am Datenbank-Block | Block-ID der Zeile | Personen-Feld: „me“, Name, `agent:<id>`, `squad:<id>` | Läufe mit `taskRowID` |
| Request (Auftrag an den Hauptagenten) | `agentTask` (task.ts), Zustandsmaschine received … done | Record-ID | immer der Hauptagent | Lauf `kind: "main"` mit `taskID` |
| Workflow-Schritt | kein eigener Record; `props.taskWorkflow` am Tracker-Block | – | Handler des Schritts | Lauf mit `assignee: "workflow:<status>:<wert>"` und `taskRowID` |
| Vorbereitung („Prepare it“) | kein eigener Record; die Zeile bleibt, wie sie ist | – | Main Agent | Lauf mit `assignee: "prepare:<wert>"` und `taskRowID` |
| @Erwähnung | `taskComment` mit `rowID` | Kommentar-ID | erwähnter Agent/Squad | Lauf mit `assignee: "comment:<wert>"` und `taskRowID`; Antwort als Kommentar mit abgeleiteter ID |
| „Assign task“ im Bereich Agents | kein eigener Record | Lauf-ID | Agent oder Squad | der Lauf selbst, Nachfragen mit `parentID` |
| Rückfrage/Freigabe | Lauf `kind: "request"`, `status: "needsYou"`, `approval` | Lauf-ID | Mensch | – (das ist eine Entscheidung, keine Aufgabe; siehe inbox-contract.md) |

### Drei Begriffe

- **Aufgabe**: etwas, das erledigt werden soll und einen eigenen Stand hat (Tracker-Zeile).
- **Auftrag**: eine Bitte an einen Agenten (Request, „Assign task“). Ein Auftrag kann zu einer Aufgabe gehören
  (Feld, Workflow, Erwähnung) oder für sich stehen.
- **Ausführung**: ein Lauf. Eine Aufgabe und ein Auftrag können viele Läufe haben; alle bleiben als Verlauf sichtbar.

### Leseschnittstelle

```ts
import { domain } from "@based/brain";
const ix = new domain.TaskIndex(store);              // liest die Workspace-Wurzel einmal
domain.listTasks(store, { phases: ["open", "active"], assignee: "agent:<id>" }, ix);
domain.getTask(store, { kind: "row", id }, ix);      // kind: row | request | assignment
domain.taskOfRun(ix, runID);                          // TaskRef oder undefined (Chat, Routine, Plan, Rückfrage)
```

`TaskView`: `ref`, `title`, `phase` (open, active, waiting, review, done, cancelled, failed), `status` (echte Option bzw.
Zustand), `assignees` (mit `missing`, wenn es den Agenten/Squad nicht mehr gibt), `dueMs`, `project` (Auswahl im
Tracker), `agentProjectID`, `executions` (neueste zuerst, mit `via`: field, workflow, comment, request, assignment,
followUp, other; `resultBlockID`, wenn das Ergebnis in der Aufgabe steht).

Regeln:

- Keine Zusammenführung über Titel. Zeile und Request mit gleichem Text sind zwei Einträge.
- Ein Lauf gehört über `taskRowID`, `taskID` oder die Kette `parentID` zu genau einer Aufgabe bzw. einem Auftrag.
- Records mit unbekannter Version (`v ≠ 1`) werden nicht gelesen und nicht angefasst (wie `dataOf` bisher).
- Unbekannte Felder bleiben erhalten; die Schnittstelle schreibt nie.

### Mehrfachausführung

Heute schon gesichert (taskAssignment.ts, nur über gespeicherte Läufe, also auch nach Neustart):

- Feld: höchstens ein Lauf je Aufgabe und Zuständigem (auch fertige zählen).
- Workflow: höchstens ein offener Lauf je Schritt; nach einem Neustart reicht ein fertiger.
- Erwähnung: jede ist eine eigene Bitte.

Offen und bewusst nicht gebaut:

- Zwei Geräte vergeben dieselbe Zeile gleichzeitig, bevor sie synchronisiert haben: zwei Läufe sind möglich. Eine
  abgeleitete Lauf-ID (`derivedID("taskRun", rowID, assignee)`) würde das schließen, kollidiert aber mit dem Tombstone
  eines gelöschten Laufs (eine neue Zuweisung nach Löschen wäre dann unmöglich). Vorschlag: ID aus Zeile, Zuständigem
  und Anzahl bisheriger Läufe ableiten. Braucht eine eigene Entscheidung mit Zwei-Geräte-Test.
- `retryRun` setzt einen Lauf auf „queued“ zurück und überschreibt sein Ergebnis. Die Historie eines Fehlversuchs geht
  dabei verloren. Additiv lösbar mit einem neuen Lauf (`parentID` = alter Lauf) statt Zurücksetzen; betrifft die
  Oberfläche „Retry“ (Codex).

## Teil 2 · Projekte

### Befund

| Art | Wo | Was darauf zeigt |
|---|---|---|
| Agenten-Projekt | Record `agentProject` (`ProjectData`: Status, Ziel, `pageID`, `contextPages`, Budget, Regeln, Connections) | `projectID` an Läufen, Requests, Routinen, Plänen |
| Tracker-Projekt | Option der Auswahl „Project“ in jedem Aufgaben-Tracker (`createTaskTracker`) | Zeilen über den Auswahlwert; Projektfilter in Tasks (`projectScope`) |

Die beiden wissen nichts voneinander. Ein Fund am Rand: Die Aktion „file into project“ des Hauptagenten
(`executor.ts`) sucht ein Agenten-Projekt über den Namen (Groß/klein egal) und legt sonst eines an. Das bleibt
unverändert, ist aber der einzige Ort mit Namensabgleich.

### Leseschnittstelle

```ts
domain.listProjects(store)          // ProjectView[]: beide Arten, Zähler, Seiten, ausdrückliche Verbindungen
domain.proposeProjectLinks(store)   // LinkProposal[] je Tracker-Option: linked | suggested | ambiguous | unmatched
domain.linkProjectOption(store, projectID, { databaseID, optionID })    // nur nach Bestätigung
domain.unlinkProjectOption(store, projectID, { databaseID, optionID })
```

Als Befehle: `project.list`, `project.proposeLinks` (tasks.read), `project.link`, `project.unlink` (tasks.write,
idempotent).

### Migrationsvorschlag (additiv, ohne automatische Schritte)

1. **Neues optionales Feld** `ProjectData.trackerOptions: { databaseID, optionID }[]`. Ältere Apps lassen es stehen
   (ADR 0002). Es wird nur geschrieben, wenn ein Mensch eine Verbindung bestätigt. Eine Option gehört höchstens zu
   einem Projekt (`conflict` sonst). In `docs/data-format.md` fehlt der Eintrag noch (Datei liegt außerhalb dieses
   Branches).
2. **Vorschläge zeigen, nicht anwenden.** `suggested` nur bei genau einem Agenten-Projekt und genau einer Option mit
   gleichem normalisiertem Namen (NFKC, Leerraum, Groß/klein). Mehrere Kandidaten auf einer der beiden Seiten:
   `ambiguous`, die Oberfläche zeigt beide und fragt. Kein Lauf verbindet etwas im Hintergrund.
3. **Lesen über die Verbindung.** Ein verbundenes Agenten-Projekt zählt die Zeilen seiner Optionen mit; Läufe,
   Requests, Routinen und Pläne zählen wie bisher über `projectID`. Dokumente: `pageID` und `contextPages`.
4. **Später, eigene Entscheidung:** Zeilen bekommen eine Relation auf eine Projekt-Datenbank statt der Auswahl. Das
   wäre eine Änderung am Tracker-Schema und an `projectScope` in der Web-App; nicht Teil dieses Branches.

Nicht gemacht: Projekte aus Tracker-Optionen anlegen oder umgekehrt, Optionen umbenennen, Zeilen umschreiben.

## Nachtrag 22.12.2026 · Ein Projekt (Elija: „zu einer Sache machen“)

Bedingung: beim Lesen zusammenführen, keine bestehenden Daten umschreiben. Der Schritt „Connect“ entfällt.

- **Regel** (`domain.resolveProjectLinks`): Optionen eines Agenten-Projekts = ausdrückliche Verbindungen
  (`trackerOptions`) ∪ die Option, die oben `suggested` heißt (genau ein Agenten-Projekt und genau eine Option mit
  demselben normalisierten Namen; die Option gehört keinem anderen Projekt ausdrücklich). Die ausdrückliche
  Verbindung ist die stärkere Aussage und hält ein Umbenennen aus. Mehrdeutiges (`ambiguous`) wird nie
  zusammengeführt; die Projektseite zeigt dafür „Choose…“ und schreibt nur dann die ausdrückliche Verbindung.
- **Leser**, die darüber gehen: `listProjects` (Zähler, `linked` auf beiden Seiten), `projectTasks`, `projectsWork`
  (Projektbaum auf Home), `projectOfOption` (Rückrichtung für Tasks → Projects), `projectRoadmap`, `setProjectOption`
  beim Anlegen einer Aufgabe. `listTasks` filtert weiter nur nach der Option (`projectOptionID`).
- **Schreiben:** nichts beim Lesen. `trackerOptions` entsteht, wo ohnehin geschrieben wird (`createTask` für ein
  Projekt) oder wenn der Mensch bei mehreren Kandidaten wählt. Eine Tracker-Option ohne Agenten-Projekt bleibt, was
  sie ist; es wird kein Agenten-Projekt von selbst angelegt.
- **Roadmap:** Meilensteine als optionales Feld `milestones` am Projekt (`domain/roadmap.ts`,
  `docs/data-format.md`); Befehle `project.roadmap`, `project.milestone.add|update|remove` (`ROADMAP_COMMANDS`, noch nicht
  als MCP-Werkzeuge freigegeben – eigene Entscheidung).
