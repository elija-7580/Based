<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# Übergabe an Task B

## A1 · Anzeige des Modellstatus

- `apps/web/src/components/ModelState.tsx`, `ModelState` und `ModelNotice`. Bitte `useModel(config)` aus `../ai/model.js` verwenden. Ein gesetztes `ready === true` für Testläufe hat Vorrang. Bei `state.ready` keine Aufforderung. Bei `state.checking` keine Einrichtung einblenden. Bei `!state.ready && !state.checking` für einen verbundenen Server (`config.serverModel() !== undefined`) nur `state.fix` anzeigen. Der Text enthält bei fehlender Anmeldung bereits den Serverbefehl. Kein Schlüsselformular. `state.settings` ist `"sync" | "connections"`. Ohne Server bleibt die Ersteinrichtung verfügbar.
- `apps/web/src/chat/ChatView.tsx`, Modellmenü im Composer. Bei verbundenem Server ohne verfügbares Modell den letzten Menüpunkt und die Fußzeile auf Verbindungsstatus umstellen. Im Fehlerfall denselben Hinweis nur einmal anzeigen. Bei Erfolg liefert `state` die Felder `ref`, `provider`, `model` und `source` (`plan | server | device | local`).
- Die Stellen für Calls, Team, Aufgaben, Home-Karte, Planung und Eingang, die direkt `ModelNotice` aufrufen, bitte ebenfalls über `ModelState` führen. Nach Anmeldung ohne Neuladen muss der Hinweis verschwinden. Bitte die Zustände Anmeldung, offline und wieder verbunden in beiden Browsern prüfen.
- Bei der Ideenregel für neue Einträge „Aktuelles Abo“ mit `model: "subscription"` verwenden. Bei Änderungen den zurückgegebenen Wert beibehalten. Nur bei ausdrücklicher Wahl auf `"chatgpt/auto"` oder `"claude/auto"` festlegen.

## A2 · Neue Mail

- In der Routinenbearbeitung eine Vorlage mit Auslöser `{kind:"event", event:"mail.received"}` und Auftrag `[mail:triage] Fasse die Mail zusammen, lege eine Aufgabe an und bereite eine Antwort vor.` anbieten. Optional `titleContains` und `fromContains` am Auslöser. Nur ein Serverabo und ein Agent mit Rechten für `mail_read`, `mail_draft`, `add_row`. Kein Senden.
- Im Lauf bei `trigger.mailTriage === true` das Feld `mailTaskID` als Link zur Zeile unter Tasks verwenden und auf Mail → Review replies verweisen. Dort liegen die Antworten bis zur persönlichen Freigabe. Die übrigen Mailroutinen behalten ihre bisherigen Anweisungen.
- D1. Die drei gemeldeten Testfehler sind mit #260 auf f95cfd3b behoben.
- Mehrere passende Antwortregeln teilen eine Quelle. Nur die erste passende Triage-Regel startet. Im laufenden Eingang laufen alle neuen Nachrichten durch die Filter. Nach UIDVALIDITY-Wechsel gilt das Fenster der letzten 500 Nachrichten mit neuer Eingangszeit. Die Antwortprüfung gilt für die letzten 24 Stunden. Bei fehlender Server-Engine steht der Wartegrund in `result`.

## A3 · Rechte von KI-Apps

- `apps/web/src/desktop/AIAppsSection.tsx`. Mit Haupttoken den Katalog über `GET /devices/mcp/commands` laden. Für ein bestehendes MCP-Gerät `GET /devices/mcp/:id/commands` verwenden. Antwort `{ restricted, commands: [{ name, group, write, approval: "required" | "conditional" | "none", available, enabled }] }`. Gruppen nach Bereich, Schreiben und Freigabepflicht anzeigen. Fehlende Konten über `available` erklären.
- Beim Anlegen über `POST /devices/mcp` zusätzlich `commands: string[]` übergeben. Änderungen als vollständige Liste `{ commands: string[] }` an `POST /devices/mcp/:id/commands`. Leer sperrt alle Befehle. Ohne Liste beim Erstellen bleibt der bisherige allgemeine Zugriff. Nur das Haupttoken darf Rechte verwalten. Die Bestätigung bleibt in Inbox → AI requests oder in der Beta unter Connect AI apps.

## A4 · Idee im Eingang

- Im Ideenfenster öffnet „Ablage“ die Zielwahl. Für einen zweiten Einstieg kann B in den Einstellungen `Filing` aus `apps/web/src/capture/filing.tsx` mit `{client, back}` einbinden. Serverzugriff mit dem aktuellen Workspace über `workspaceAPI`. Erst „Regel aktivieren“ erlaubt die Ausarbeitung neuer Eingänge mit dem Abo. Erst die zusätzliche Sprachzielseite erlaubt Whisper für WAV. Ohne Modell in Einstellungen auf `GET /local/transcribe` und den bestätigten Download von `whisper-base` auf dem verbundenen Server verweisen.
- In der Eingangszeile für `NotificationData.kind === "capture"` sowie in `apps/web/src/inbox/CaptureTranscript.tsx` die Funktion `ideaProgress(data)` aus derselben Datei verwenden. Ergebnis `{state, reason?, pageID?}`. Die vier Zustände `saved`, `synced`, `transcribed` und `filed` heißen lokal gespeichert, synchronisiert, transkribiert und abgelegt. Bei pageID die Ausarbeitung öffnen, sonst bleibt das Original erreichbar. Bei fehlender Regel kann nur der lokale Beleg vorliegen. Grund umbrechen. Wiederholen über POST an `ideaRoute` mit `{retry: notificationRecord.id}` nach Prüfung.

## A5 · Fehler, Verlauf, Routinen und GitHub

- In `apps/web/src/screens/Home.tsx` bei den erledigten Karten über `card.runID`, in `apps/web/src/inbox/NotificationsScreen.tsx` in `Preview` über `data.runID` (älter ggf. `target.type === "run"`) und in `home/AgentDetail.tsx` über die Lauf-ID nachladen. `client.agents({op:"runActivity", id})` liefert bei vorhandenem Lauf `ReturnType<typeof runActivity>` aus @based/brain. `model` kann vor einem Aufruf oder bei alten Einträgen fehlen. `trigger`, `durationMs`, `reason`, `result`, `target:{type:"page"|"run",id}`. Volle Fehlerursache umbrechen, Ergebnis öffnen. Nur bei `retry` den Knopf „Erneut versuchen“ zeigen, sonst `blocked` erklären. Mit `client.agents({op:"retryRun",id,attempt:info.attempt})` auslösen und Fehler anzeigen. Der Worker prüft den aktuellen Versuch nochmals. Bei unklarer Wirkung keinen weiteren Auftrag automatisch anlegen.
- In `apps/web/src/team/RoutinesView.tsx` je Routine `client.agents({op:"scheduleActivity",id})` bzw. `scheduleActivity(schedule, runs, events)` aus @based/brain. `nextMs` ist Unix-Zeit, sonst bei aktivem Zeilenauslöser „Bei der nächsten passenden Zeile“, bei Kalender „Kein passender Termin im Kalenderfenster“. `trigger.databaseID`, `last?.result`, `last?.reason`, `last?.id`, `missed`. Die Worker-Abfrage deckt den Based-Kalender ab. Lokale Kalender nur mit den zugehörigen Terminen anzeigen.
- `apps/web/src/home/AgentDetail.tsx` bei der Aufgabenkarte mit `d.task.data.githubIssue` die Vorschau `reviewGitHubTask({url,token}, d.task.id)` aus `apps/web/src/brain/github.ts` laden. Repository, Nummer und Titel aus `issue` zeigen. Nur für `issue.closeOnDone && issue.state === "open"` den Knopf „Issue auf GitHub schließen“ anbieten. Erst auf den ausdrücklichen Klick `confirmCompletion()` derselben Vorschau aufrufen. Bei neuer Version erneut vorlegen, bei `pending` den Abgleich abwarten.
