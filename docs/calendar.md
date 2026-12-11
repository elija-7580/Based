# Kalender

Stand 11.12.2026. Based zeigt die Termine aus verbundenen Kalendern auf der Startseite (unter dem Überblick über
Fälliges): heute und die nächsten sieben Tage, höchstens sechs Zeilen. Based liest nur, es ändert keinen Termin.

## Verbinden

Einstellungen → Connections (eine Liste für Kalender, Werkzeuge und Modelle; „Connect“ bei Google Calendar, iCloud Calendar oder Other calendar). Ein Kalender wird über seine iCalendar-Adresse verbunden:

- **Google Calendar:** Einstellungen → der Kalender → „Integrate calendar“ → „Secret address in iCal format“.
- **iCloud:** Kalender-App → Kalender teilen → „Public Calendar“ → Link kopieren (`webcal://…`).
- Jeder andere Dienst mit einer `.ics`-Adresse (Outlook, Fastmail, Nextcloud …).

Die Adresse ist das Geheimnis. Sie liegt verschlüsselt auf dem Gerät (`shell/secrets.ts`), nicht im Workspace und
nicht im Sync; nach dem Speichern zeigt die App nur noch den Namen und den Dienst. Jedes Gerät verbindet seine
Kalender selbst. Termine werden nicht gespeichert, nur im Speicher gehalten und höchstens alle zehn Minuten neu
geholt (nach einem Fehler nach einer Minute).

## Aufbau

| Teil | Ort |
| --- | --- |
| iCalendar lesen (Wiederholungen, Ausnahmen, Zeitzonen, ganztägig), Agenda je Tag | `packages/brain/src/calendar` (rein, getestet in `packages/brain/test/calendar.test.ts`) |
| Abos, Holen, Zustand | `apps/web/src/calendar/store.ts` |
| Startseite | `apps/web/src/calendar/Agenda.tsx` |
| Einstellungen | `apps/web/src/calendar/CalendarsSection.tsx` |
| Werkzeug `calendar_events` | `packages/brain/src/calendar/tool.ts`, angebunden in `apps/web/src/chat/runtime.ts` und `apps/web/src/tasks/runtime.ts` |
| Server-Route für den Browser | `apps/server/src/calendar-routes.ts` (`POST /local/calendar/fetch`, siehe `docs/server.md`) |

Geholt wird in der Mac-App direkt (Tauri-HTTP), im Browser über den eigenen Server (der Browser darf fremde Adressen
wegen CORS nicht selbst lesen).

## Für Chat und Agenten

Sobald ein Kalender verbunden ist, haben der Chat und die Agenten dieses Geräts das Werkzeug `calendar_events`
(`packages/brain/src/calendar/tool.ts`): Termine ab einem Tag für 1 bis 31 Tage, je Tag gruppiert, nur lesen. Damit
fasst ein Agent den Tag zusammen oder bereitet ein Meeting vor. Läufe auf dem Server haben das Werkzeug nicht (die
Adressen liegen nur auf dem Gerät).

## Grenzen

- Wiederholungen: täglich, wöchentlich, monatlich, jährlich mit `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY`, `BYMONTHDAY`.
  Seltene Regeln (`BYSETPOS`, stündlich …) zeigen nur den ersten Termin.
- Zeitzonen mit IANA-Namen. Bei unbekannten Namen (ältere Outlook-Exporte) gilt die Zeit des Geräts.
- Noch offen: Kalender ohne AI-Startseite, Anmeldung mit Google-Konto (OAuth)
  statt Adresse, Termine anlegen.
