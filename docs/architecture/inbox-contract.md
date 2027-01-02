# Gemeinsamer Eingang: Daten- und Abfragevertrag

Stand 12.12.2026, Branch `fable/domain-and-automation`. Code: `packages/brain/src/inbox/unified.ts` (exportiert über
`domain`), Test `packages/brain/test/inbox-unified.test.ts`. Nur Daten und Abfragen; die Darstellung baut Codex.

## Befund

Vier Eingänge zeigen dasselbe Ereignis bis zu dreimal:

| Ereignis | Notifications | For you | Needs you (Home/Agents) | Requests (Tasks) |
|---|---|---|---|---|
| Lauf wartet auf Freigabe | `needsYou` | Regel `run-needs` | Lauf `needsYou` | – |
| Hauptagent fragt nach | `taskQuestion` | Regel `task` | – | Auftrag `question`/`proposal` |
| Zeile fällig | `due` | Regel `due` | – | – |
| Nachfassen fällig | `due` mit `followUpDueMs` | – | – | – |
| Lauf gescheitert | `runFailed`/`routineFailed` | Regel `run-failed` („Try again“) | – | – |

## Vertrag

```ts
import { domain } from "@based/brain";
const items = domain.inboxItems(store, Date.now());               // alle Einträge, nichts wird geschrieben
const view = domain.queryInbox(items, { groups: ["decide"], unreadOnly: true });
view.items; view.counts; view.unread; view.truncated;
domain.inboxTargets(item);  // { notificationIDs, suggestionID? } – das Einzige, was read/done/undo berühren darf
```

`InboxItem` (Auszug):

| Feld | Bedeutung |
|---|---|
| `id` | stabil je Ereignis, auf jedem Gerät gleich: `approval:<runID>:<callID>`, `question:<taskID>`, `failed:<runID>`, `review:<rowID>`, `notification:<id>`, `suggestion:<id>` |
| `kind` | approval, question, agentError, review, done, due, mention, comment, event, ping, suggestion, update (offen) |
| `group` | decide, attention, updates, suggestions (Reihenfolge der Abschnitte) |
| `category` | bisherige Filter der Notifications (approvals, agents, routines, tasks, calendar) oder suggestions |
| `priority` | 0–100 innerhalb der Gruppe |
| `target` | das ursprüngliche Objekt `{ type, id, databaseID? }` (run, task, row, page, event, routine) |
| `sources` | die echten Quell-Records: `notificationIDs`, `suggestionID`, `runID`, `taskID`, `rowID` |
| `read`, `done`, `archived` | drei getrennte Zustände, siehe unten |
| `decision` | nur Freigaben: `{ pending: true, runID, callID, tool, requestedBy? }` |
| `actions` | was möglich ist: open, read, done, undo, archive, approve, deny, answer, run |

### Deduplizierung

Nur über echte Quell-IDs, nie über Titel:

- Benachrichtigungen werden ihrem Lauf/Auftrag zugeordnet, indem dieselben Funktionen, die sie anlegen
  (`runNotifications`, `taskNotifications`), für genau diesen Lauf/Auftrag die ID ausrechnen.
- Regel-Vorschläge zu Freigaben und Rückfragen ebenso über `ruleSuggestions`.
- Regel-Vorschläge zu einer fälligen Zeile gehören zur Fälligkeits-Meldung mit demselben `target.id` (Zeilen-ID).
- Eine Aufgabe „In review“ mit fertigem Lauf ist ein Eintrag `review:<rowID>`; die „fertig“-Meldungen ihrer Läufe
  gehen darin auf.
- Ein fälliges Nachfassen trägt denselben `key` (`row:<Zeilen-ID>`) wie die Fälligkeit seiner Aufgabe. „For you“ und
  Home zeigen dafür eine Zeile. Steht die Aufgabe bereits als fällig im Eingang, entsteht keine zweite Meldung.
  Wird die Aufgabe erst nach dem Nachfassen fällig, liefert `inboxItems` beide Ereignisse.
- „Try again“-Vorschläge zu gescheiterten Läufen bleiben eigene Einträge (Gruppe suggestions): sie sind ein Angebot,
  kein Ereignis.

### Zustände

| | Benachrichtigung | Vorschlag | Eintrag aus mehreren |
|---|---|---|---|
| gelesen | `seen` | nicht mehr `open` | alle gefalteten Meldungen gelesen |
| erledigt | `done` | `done`/`resolved` | alle gefalteten Meldungen erledigt |
| archiviert | – (gibt es nicht) | `dismissed` | – |

Benachrichtigungen kennen kein „archiviert“; ein neuer Zustand im Record würde ältere Apps verwirren
(`NotificationState` ist geschlossen). Vorschlag für später: `archivedAt` als zusätzliches Feld, `state` bleibt `done`.

### Freigaben (harte Regel)

- `done`, `read`, `undo` an einem Eintrag rufen nur `InboxStore.seen/done/undo` mit `inboxTargets(item).notificationIDs`
  auf. Der Lauf, seine `approval` und sein Status bleiben unberührt (Test „erledigt räumt nur die Erinnerung“).
- Ein Eintrag mit `decision.pending` bleibt in der Liste und zählt in `counts.decide`, auch wenn seine Erinnerung
  erledigt ist. Er verschwindet erst, wenn der Lauf nicht mehr wartet.
- `approve`/`deny` gehen über die bestehenden Wege: Lauf-Freigabe im AgentRunner bzw. Rückfrage-Werkzeug
  (`tools/requests.ts`, nur durch einen Menschen in Based, nie über MCP `resolve_inbox`). Der Eingang bietet die Aktion
  nur an; die Prüfung bleibt dort.

## Neu in diesem Branch

- Art `mention` (offene Aufzählung): Ein Agent hat auf eine @Erwähnung an einer Aufgabe geantwortet. `InboxStore.sync`
  legt sie aus Antwort-Kommentaren der letzten 48 Stunden an (gleicher Durchgang über die Wurzel). Ältere Apps zeigen
  sie als „Update“.
- Art `comment` (22. 12. 2026, Gruppe „Comments“): Ein Gast oder Mitglied hat eine geteilte Seite kommentiert. Eigene
  Kommentare und Seiten im Papierkorb melden sich nicht. Ein Klick öffnet die Seite. Echte Erwähnungen eines Menschen gibt es im Datenmodell noch nicht.

## Für Codex: Filter und Tasten

- Filter: `groups`, `kinds`, `unreadOnly`, `includeDone`, `includeArchived`, `target` (alle Einträge zu einem Objekt,
  z. B. für die Seitenleiste einer Aufgabe), `limit`.
- Tastenvorschlag (nicht verbindlich, Aktion muss in `item.actions` stehen): `Enter` open, `e` done, `u` undo,
  `#` archive, `a` approve, `d` deny, `r` answer. `e` darf nie approve/deny auslösen; das ist hier strukturell so,
  weil `done` nur Benachrichtigungen kennt.
- Fällige Zeilen erscheinen erst nach `InboxStore.sync` (der durchsucht Datenbanken; `inboxItems` nicht).
- Kosten: `inboxItems` liest die Wurzel einmal (`listRecordsOf`) und die Zeilen der Aufgaben-Tracker nur, wenn es Läufe
  mit `taskRowID` gibt. Pro Render einmal aufrufen und `queryInbox` mehrfach auf dem Ergebnis.
