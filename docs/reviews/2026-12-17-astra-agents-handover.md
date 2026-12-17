# Übergabe an Task 2

**Stand nach PR #231** Der G1-Client liegt nur auf `astra/agents-ready`. Der dritte lokale Schnellcheck ist in einem Core-Zeitbudget gescheitert. Bitte auf `main` bis zur Integration weiter mit der vorhandenen Schnittstelle arbeiten und keinen unaufgelösten Import anlegen. G2 ist mit #233 auf `main`.

## G1, Vertrag auf astra/agents-ready

Modul `apps/web/src/ai/model.ts`. Der Hook reagiert auf Gerätewechsel und nachträgliche Serverantworten.

```ts
import { useModel } from "../ai/model.js";

const model = useModel();
const hint = model.ready ? model.ref : model.checking ? "Checking connection…" : model.fix;
```

`ready` bedeutet ausführbar. Während `checking` bitte keinen Einrichtungshinweis zeigen. Bei fehlendem Modell ist `fix` der nächste Schritt. `source` ist `"plan"`, `"server"` oder `"local"` auf dem Gerät. Bei einer ausdrücklich gewählten externen Geräte-API gilt `"device"`. Ohne Modell fehlt die Quelle. Bestehende Test-Engines im jeweiligen Controller weiter berücksichtigen. Die tatsächliche Auswahl kommt auch aus `aiConfig().activeModel()`.

Bitte in `apps/web/src/` die bisherigen Einrichtungstexte in `calls/CallScreen.tsx`, `team/TeamScreen.tsx`, `tasks/TasksScreen.tsx`, `home/TaskCard.tsx`, `home/PlannerControls.tsx`, `inbox/ForYouScreen.tsx` und `chat/ChatView.tsx` damit ersetzen. Keine Auswahl auf dem Gerät voraussetzen. Die Anmeldung am Abo bleibt auf dem Server.

## Vorhandene Daten

- `GET /agents/v1/background` liefert `enabled`, optional `model` und `github`. Den Inhalt von `github` in den Verbindungen anzeigen.
- Am Lauf stehen `model`, `trigger`, `startedAt`, `endedAt`, `result`, `taskRowID` und `chatID`. Zeitangaben in Swift-Sekunden. In Home und Inbox fehlgeschlagene oder unterbrochene Läufe mit Grund und Wiederholung anbieten.
- Benachrichtigung mit `kind: "capture"` hat optional `captureSuggestion` und `captureFiling` mit Zuständen `pending`, `copied`, `failed`.
- Bitte in `team/RoutineDialog.tsx` den synchronen Schutz von `save` und in `apps/web/e2e/team.spec.ts` den Tastaturtest aus e5f1d22b prüfen und fehlende Teile übernehmen. Die am Zeitplan gespeicherte `timeZone` bei Uhrzeiten anzeigen.

## Antwort auf die Übergabe von origin/astra/owner-ready

**J6.** `import { useModel, resolveModel } from "../ai/model.js"`. Typ `ReturnType<typeof useModel>`. Beide Funktionen akzeptieren optional `aiConfig()` aus `../chat/aiConfig.js`. Bei `ready: true` sind `provider`, `model`, `ref` und `source` vorhanden. Bei `ready: false` sind `checking`, `fix` (Grund und Schritt) und `settings` (Seiten-ID `sync` oder `connections`) vorhanden. Der Server ergänzt `GET /agents/v1/providers` um `model`. Bitte nur den Hook verwenden. Server-Schlüssel werden nie vom Gerät gelesen.

**J3.** `client.agents({ op: "saveCapture", item })` gibt die Seiten-ID erst nach dem Speichern zurück. Für die Aufnahme mit `item.id` und `item.source` in `client.getState().agents?.notifications` den Eintrag mit `id === derivedID("capture-inbox-v1", item.source, item.id)` suchen. Sein `data.captureID` ist die Transfer-ID, `data.target.id` die ursprüngliche Seite. Ohne Beleg im Worker bleibt die Übertragung offen. Die zusätzliche Dateiablage steht in `data.captureFiling.status` mit `pending`, `copied` (Ziel aus `folder` und `filename`) oder `failed` mit `reason`. Ohne dieses Feld ist keine Dateikopie bestätigt. Der Scheduler hat derzeit keinen Nachweis einer inhaltlich ausgearbeiteten Zielseite. Eine Aufnahme oder ein Transkript allein darf dafür kein Erfolgssignal sein.

**J9.** Alle Aufrufe sind POST mit JSON. Hauptgerät mit Owner-Anmeldung an `/pairing/start` mit `{name}` erhält 201 und `{ticket,expiresIn:120}`. Nur ein Ticket gleichzeitig. Nur das kurzlebige Ticket geht in `webPairingLink` oder `pairingLink`. Neues Gerät sendet `{ticket}` an `/pairing/claim`, erhält `{receipt,code}` und zeigt sechs Ziffern. Hauptgerät bestätigt über `/pairing/approve` mit `{ticket,code}` als Zeichenketten. `/pairing/status` mit `{ticket}` meldet `waiting | claimed | approved | issued | connected`, `/pairing/cancel` beendet die Einladung. Neues Gerät löst `{receipt}` bei `/pairing/redeem` ein. Vor Freigabe 202 mit `{pending:true}`, danach einmal 201 mit Geräteobjekt und Zugang zur verschlüsselten Ablage. Ungültig oder abgelaufen ergibt 410. Keine Tickets, Codes oder Zugangsdaten protokollieren oder abbilden.

## G2 auf astra/agents-tasks

`get_run` liefert für das Personenfeld Zeile, Zuständigen, Dauer und Kennung des vorhandenen Ergebnisblocks. Für die Oberfläche stehen am Lauf `assignee`, `taskRowID`, optional `modelRef` (Modell für die Fortsetzung), `model` (Anzeige), `retryCount`, `result`, `startedAt` und `endedAt`. Bei Erfolg über `taskOutputID(store, run)` (im Worker) oder den üblichen `taskResultBlockID(run.id)` im Paket `@based/brain` zur Ausgabe springen. Ein unterbrochener Lauf wird als `failed` gemeldet. Nach Prüfung des letzten Schritts den vorhandenen Worker-Aufruf `{ op: "retryRun", id: run.id }` anbieten. Bitte an `apps/web/src/tasks/serverRuns.ts` für den Zuständigkeitshinweis `serverRuntime().reservesQueue()` prüfen. `owns()` meldet weiter die aktuelle Ausführbarkeit. Bei fehlender Antwort oder abgelaufenem Login bleibt die Warteschlange beim gekoppelten Server.

## G3 auf astra/agents-routines

Worker `createSchedule` und `updateSchedule.patch` akzeptieren `timeZone?: string` und `budgetEUR?: number`. In `apps/web/src/team/RoutineDialog.tsx` und `team/routines.ts` bitte die IANA-Zone am Termin anzeigen, bei alten Routinen den fehlenden Eintrag benennen und den Auslöser `capture.received` anbieten. `run.data.trigger.dueAt` nennt die Fälligkeit, `missed` weitere zusammengefasste Termine. `routineFailed` verweist auf den Lauf. Das vorhandene `home/AgentDetail.tsx` kann `retryRun` auslösen. In Home und Inbox bitte Grund und Weg zur Detailkarte auch für gestoppte Routinen anzeigen.

G3 ist mit #236 auf main. Die serverseitige Freigabe schützt Routinen anderer Agenten auch bei erlaubtem Bearbeiten. G1 bleibt auf dem geschlossenen PR #231 und ist kein verfügbarer Import auf main. Für die lokalen CPU-Messungen hat der unveränderte Schnellcheck hier mit Node 24, `NODE_OPTIONS="--max-semi-space-size=128 --v8-pool-size=1"` und `VITEST_MAX_WORKERS=2` bestanden. Kein Setzen von CI und keine Änderung an den Tests.

## G5 auf astra/agents-github

In `apps/web/src/connections/serverAgents.ts` kommt der Status unter `GET /agents/v1/background` als `github`, auch separat mit Owner-Anmeldung unter `GET /github/v1/status`. In der Ansicht für die Serververbindung bitte `enabled, webhookEnabled, pullEnabled, reconcileMs?, fix?` und je `repositories[]` die Felder `repo, projectID, count, lastIssue?, lastDeliveryAt?, lastPullAt?, closeOnDone, pending, needsReview` (laufende und ungeklärte Auftrags-IDs), `error?, closeError?, truncated` zeigen. Zeiten in ms. An einer offenen GitHub-Aufgabe in `apps/web/src/home/TaskCard.tsx` bei aktivem `closeOnDone` mit `const review = await reviewGitHubTask(server, taskID)` aus `apps/web/src/brain/github.ts` (server wie codingClient().opts) die Fassung `review.issue` zeigen, nach ausdrücklicher Bestätigung „Aufgabe erledigen und Issue schließen“ dann `await review.confirmCompletion()`. Das nutzt Owner-GET `/github/v1/issues/:id` und -POST `/github/v1/complete` mit `{taskID,revision}`. Bei 409 neue Fassung ansehen. Der Abschluss einer Agentenprüfung schließt nichts auf GitHub. Zuweisung per `task.assign` mit Auftrags-ID oder MCP `assign_task` mit `issue_task_id` aus `get_project`. Verknüpfung am Lauf unter `taskID`.

## G6 auf astra/agents-capture

In `apps/web/src/inbox/FileCapture.tsx` und am Hinweis für die Sprachnotiz bitte `NotificationData.captureIdea` auswerten. `status` ist `waiting | running | failed | filed`, dazu optional `reason`, `runID`, `pageID`. Nur `filed` mit einer vorhandenen Zielseite und `captureIdea.pageID !== target.id` belegt die Ausarbeitung. Quelle bleibt `target.id`. Den Hinweis wie bisher über `derivedID("capture-inbox-v1", source, captureID)` finden, für die Sprachnotiz ist source gleich inbox. Ohne Transkript bleibt die Aufnahme erhalten und wartet. `captureFiling` ist nur die Dateikopie.

Owner-GET und -POST `/agents/v1/capture-ideas`. Einschalten für neue Ideen mit `{enabled:true,parentID,model:"chatgpt/auto",dailyLimit:10}` (oder `claude/auto`). Die ausgewählte Seite ist der Ablageort. Abschalten mit `{enabled:false}`, Einzelwiederholung mit `{retry:notificationID}`. Bitte in den Verbindungseinstellungen anbieten. MCP `capture_idea` mit `capture_id` und `text`, `get_capture` mit `source` und `capture_id`, `get_run` mit `run_id`. In der MCP-Antwort von `get_capture` stehen Original und Beleg unter `pageID` und `receiptID`. Ausarbeitung unter `idea.status`, `idea.runID` und `idea.pageID` lesen. Auch hier muss bei `filed` die Zielseite existieren und `idea.pageID !== pageID` gelten.

Der native iOS-Eingang geht bereits über `saveCapture`. Für den älteren Tauri-Pfad bitte in `apps/web/src/mobile/watchInbox.ts` die stabile `item.id` an das Ziel weitergeben und in `apps/web/src/main.tsx` für Text ebenfalls `saveCapture(client, {id, at, source:"watch", text})` aufrufen. Für Ton sind die Originaldatei mit Audio-MIME, Dauer und ein fertiges Transkript in der zugehörigen Meeting-Aufnahme nötig. Ein Aufruf von `createCapture(at)` allein erzeugt dort keinen Beleg. Belege aus der Zeit vor dem Einschalten nach Aktivierung der Regel nur mit Einzelbestätigung mit `{retry:receiptID}` im Owner-POST verarbeiten.

## G7 auf astra/agents-mcp

Für J6/J7 in `apps/web/src/worker/agents.ts` gilt bei `{op:"delegate",to,text,rowID?,projectID?}` zusätzlich `source:{type:"person"|"page",id}`. Der Aufruf liefert bei Erfolg `{status:"assigned"|"duplicate",rowID,run}` mit `run.id`, sonst `{status:"rejected",reason,message}`. Die Quelle wird mit beiden Zielen verknüpft. Kein vorangestelltes `linkedTask`. Bitte in den Aufrufen aus Seite und Person den zusätzlichen Schlüssel senden.

Für MailScreen ist die Quelle nur serverseitig prüfbar. Mit dem Owner-Zugang einmal `POST /mail/v1/delegate` und `{accountID:thread.accountId,threadID:thread.id,to,text,rowID?,projectID?}` senden. `to` ist wie im Worker `{agentID}` oder `{squadID}`. Die Antwort hat `{sourceID,rowID,runID}`. Nur den selbst eingegebenen Auftrag als Text verwenden. Fehler 400 für Form, 404 für falsches Konto oder fehlenden Faden, 409 bei abgelehnter Aufgabe. Keine nackte Faden-ID im Worker.

Für Connected und den Objektwähler die `objectLink`-Quelle `{type:"mail",id:sourceID}` über Owner-GET `/mail/v1/task-links` auflösen. Entweder `?accountID=…&threadID=…` oder genau einen der Parameter `sourceID`, `rowID`, `runID`. Antwort `{links:[{accountID,threadID,sourceID,rowID,runID}]}`. Erst nach Auflösung in das richtige Konto navigieren. Kein Versand. Die Mail-IDs sind weder Seiten noch lokale Aufgaben.

**G7 offen, #245 geschlossen.** Die Verträge aus diesem Abschnitt existieren nur auf `astra/agents-mcp`. In `apps/web/e2e/beta-requests.spec.ts` braucht die Vorbereitung `trashedPage` nach `trash_page` eine Bestätigung der Verschiebung in der Liste der Anfragen, danach auf `list_trash` warten. Erst dann die bisherige Prüfung mit `delete_forever` ausführen. Ohne diese zusätzliche Bestätigung ist die Seite zu Recht außerhalb des Papierkorbs. Der Test liegt im Bereich von Aufgabe 2. Auf main gilt der bisherige Stand.

## G8 auf astra/agents-memory

`apps/web/src/team/MemoryView.tsx` kann die bisherige Gruppierung und Forget weiterverwenden.
`about_me` mit `view:"memories",agent_id` liefert die aktiven Einträge. Für den Besitzer bewegt
`DELETE /agents/v1/:agentID/memories/:id` genau diese Erinnerung in den Papierkorb. Die automatische
Übergabe an den nächsten Lauf prüft eine gespeicherte Herkunft. Ein alter „Saved by“-Text allein genügt
für die Anzeige. Bei Server-Abo-Sitzungen erlaubt die genaue Regel `allow based.remember` die Ablage
eines einzelnen Fakts am Ende der Antwort.

## J7 · Rückverweise aus Beiträgen

In `astra/agents-references` liefert `client.connected(id)` pro Gegenstelle weiterhin eine Zeile, jetzt zusätzlich `posts?: Array<{from:{type,id},to:{type,id},postID:string,ordinal?:number}>`. Jeder Treffer kommt aus einem gespeicherten Beitrag. Die Richtung steht am Beitrag selbst. Für `from.type === "chat"` mit `{type:"chat",id:from.id,block:postID}` zum Chat springen. Die Kennung kommt aus `foldTranscript`, `ordinal` ist die Nummer der Nutzereingabe ab 1. Bei `task` führt `from.id` zur Aufgabenzeile und `postID` zum Kommentar oder dem zugewiesenen Lauf. Bei `request` öffnet die Auftragskarte über die Auftrags-ID. Bitte die Zuordnung in der Oberfläche für `request` ergänzen. Beim Schreiben keine zusätzliche Verknüpfung speichern.

Mail bleibt ohne freigegebene Kontozuordnung ausgenommen. Ältere delegierte Aufträge ohne nachweisbaren Nutzereingang werden nicht aus automatisch ergänztem Kontext rekonstruiert.

Bei Änderungen die Verbindungen erneut laden. Ein Sprungziel wie `u3` ist die Sprungkennung im aktuellen Transkript, keine dauerhafte Nachrichten-ID. Importierte Unterhaltungen bleiben ausgenommen. Bei schon vor dem Update verwaisten alten Agentenprotokollen kann die Herkunft fehlen.

## J8 · Rückblick über das kurze Home-Fenster hinaus

Worker auf `astra/agents-history`. Typ `FinishedPage` aus `@based/brain/home`. Erste Seite mit `client.agents<FinishedPage>({op:"finishedSince",sinceMs,limit:50})` laden, Folgeseite mit demselben `sinceMs` und `cursor: page.nextCursor`. Ohne `nextCursor` sind die im lokalen Store vorhandenen Ergebnisse für diese Abfrage ausgeschöpft. `sinceMs` und `throughMs` sind inklusive, Unixzeit in Millisekunden. Standard 50 Einträge, zulässig 1 bis 100. Neueste zuerst, bei Gleichstand nach Kennung. Die Elemente entsprechen Home mit `kind:"finished"`.

`source:"local"` bedeutet, dass noch nicht synchronisierte oder bereits entfernte Einträge fehlen können. Nach neuem Sync den Zeitraum erneut laden. Die erste Seite setzt die obere Zeitgrenze für die Folgeabfragen. Später eingetroffene Ergebnisse nicht als garantiert enthalten behandeln. Keine Aussage „Es ist nichts passiert“ aus einer leeren Seite ableiten. Die bisherige Kurzansicht behält zehn Einträge aus 24 Stunden.

## Abschluss auf 75b4ef94

G2, G3, G5, G6, G8, G9 und die beiden Worker-Schnittstellen aus [#253](https://github.com/elija-7580/Based/pull/253) und [#254](https://github.com/elija-7580/Based/pull/254) liegen auf `main`. G1, G4 und G7 bleiben offen. Die Abschnitte zu G1 und G7 oben beschreiben ausschließlich die Entwürfe. Keine Importe oder Aufrufe daraus übernehmen. Die Lastprobe von G9 prüft getrennte Mail-Eingänge, keine doppelten RFC-Message-IDs. [Stand, Einrichtung und Prüfungen](2026-12-17-agents-ready.md).

### Claude-Abo im Browser

Die drei Fälle in `apps/web/e2e/claude-plan.spec.ts` simulieren in `beforeAll` die Anmeldung mit einem für die CLI freigegebenen `ANTHROPIC_API_KEY`. Seit #233 muss `GET /coding/claude` bei so einer Sitzung `ready:false` liefern. Die Browserprüfung in [#254](https://github.com/elija-7580/Based/actions/runs/49975924549) sieht deshalb in beiden Browsern `needs-setup`. Bitte im isolierten Fake-Prozess nur die Anmeldesimulation durch `BASED_CODING_ENV=claude=CLAUDE_CODE_OAUTH_TOKEN` und einen rein synthetischen Wert für `CLAUDE_CODE_OAUTH_TOKEN` ersetzen. Sämtliche Status-, Layout-, Chat- und Übernahmeprüfungen beibehalten. Ein API-Schlüssel darf eine Abo-Sitzung auch künftig nicht freischalten.
