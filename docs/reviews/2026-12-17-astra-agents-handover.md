# Übergabe an Task 2

## G1, Vertrag auf astra/agents-ready

Modul `apps/web/src/ai/model.ts`. Der Hook reagiert auf Gerätewechsel und nachträgliche Serverantworten.

```ts
import { useModel } from "../ai/model.js";

const model = useModel();
const hint = model.ready ? model.ref : model.checking ? "Checking connection…" : model.fix;
```

`ready` bedeutet ausführbar. Während `checking` bitte keinen Einrichtungshinweis zeigen. Bei fehlendem Modell ist `fix` der nächste Schritt. `source` ist `"plan"`, `"server"` oder `"local"`, sonst fehlt es. Bestehende Test-Engines im jeweiligen Controller weiter berücksichtigen. Die tatsächliche Auswahl kommt auch aus `aiConfig().activeModel()`.

Bitte in `apps/web/src/` die bisherigen Einrichtungstexte in `calls/CallScreen.tsx`, `team/TeamScreen.tsx`, `tasks/TasksScreen.tsx`, `home/TaskCard.tsx`, `home/PlannerControls.tsx`, `inbox/ForYouScreen.tsx` und `chat/ChatView.tsx` damit ersetzen. Keine Auswahl auf dem Gerät voraussetzen. Die Anmeldung am Abo bleibt auf dem Server.

## Vorhandene Daten

- `GET /agents/v1/background` liefert `enabled`, optional `model` und `github`. Den Inhalt von `github` in den Verbindungen anzeigen.
- Am Lauf stehen `model`, `trigger`, `startedAt`, `endedAt`, `result`, `taskRowID` und `chatID`. Zeitangaben in Swift-Sekunden. In Home und Inbox fehlgeschlagene oder unterbrochene Läufe mit Grund und Wiederholung anbieten.
- Benachrichtigung mit `kind: "capture"` hat optional `captureSuggestion` und `captureFiling` mit Zuständen `pending`, `copied`, `failed`.
- Bitte in `team/RoutineDialog.tsx` den synchronen Schutz von `save` und in `apps/web/e2e/team.spec.ts` den Tastaturtest aus e5f1d22b prüfen und fehlende Teile übernehmen. Die am Zeitplan gespeicherte `timeZone` bei Uhrzeiten anzeigen.
