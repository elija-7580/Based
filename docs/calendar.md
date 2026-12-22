# Kalender

Stand 11.12.2026. Based zeigt die Termine aus verbundenen Kalendern auf der Startseite (unter dem Überblick über
Fälliges): heute und die nächsten sieben Tage, höchstens sechs Zeilen. Based liest nur, es ändert keinen Termin.

## Verbinden

Einstellungen → Connections (eine Liste für Kalender, Werkzeuge und Modelle; „Connect“ bei „Google calendar link“, „iCloud calendar link“ oder „Calendar link“: ein Link zum Abonnieren, nur lesend). Ein Kalender wird über seine iCalendar-Adresse verbunden:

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

## Schreiben über CalDAV (iCloud, Fastmail, Nextcloud)

Connections → „iCloud, read and write“ oder „CalDAV calendar“: Apple-ID und App-Passwort gehen an den
Based-Server (`POST /calendar/v1/accounts`, geprüft durch Lesen der Kalender) und liegen dort verschlüsselt in
`<db>.caldav.json` (Schlüssel `<db>.caldav.key`). Werkzeuge für Chat und Server-Agenten (`packages/brain/src/calendar/caldav-tool.ts`):
`calendar_list`, `calendar_find`, `calendar_create_event`, `calendar_update_event` (nicht bei Gästen oder Wiederholungen),
`calendar_invite` und `calendar_delete_event` – die beiden letzten fragen immer (`mustAsk`); Server-Läufe lehnen sie ab. Über MCP (`POST /mcp`) gibt es dieselben Werkzeuge, sobald ein Konto verbunden ist; Einladen und Löschen werden dort eine Rückfrage im Eingang (docs/mcp.md).
Google Calendar kommt über Googles MCP-Server auf der Verbindungen-Seite, nicht hierüber.

**Infomaniak:** Connections → „Infomaniak Calendar“ (`CALDAV_PRESETS.infomaniak`, `https://sync.infomaniak.com/`): Benutzer ist
die Infomaniak-Kennung (z. B. `AB12345`), nicht die Mailadresse; dazu ein Anwendungspasswort. Mail hat bei Infomaniak ein
eigenes Passwort je Adresse, deshalb gibt es „Infomaniak Mail“ als zweiten Eintrag (`mail.infomaniak.com`, 993 TLS / 587
STARTTLS, auch für eigene Domains) und kein gemeinsames Konto wie bei iCloud. Kontakte: „Infomaniak Contacts“ (CardDAV).

**Gleichzeitige Änderung:** `/calendar/v1/events` liefert je Termin die Fassung (`etag`). Der Dialog gibt sie beim Ändern
und Löschen als `ifVersion` mit; hat inzwischen ein anderes Programm den Termin geändert, schreibt der Server nichts und
meldet „This event was changed in another app since it was opened …“. Die Ansicht lädt danach neu. Ohne `ifVersion`
(Agenten) gilt die gerade gelesene Fassung (`If-Match`).

**Auffrischen:** Die App holt die Termine der CalDAV-Konten beim Start (nicht erst beim Öffnen des Kalenders) und danach
zusammen mit den Abos höchstens alle zehn Minuten (`calendarStore().refresh()`, angestoßen von Home und alle 30 s von den
Routinen). So stehen sie auf Home, und eine Routine „Before a calendar event“ sieht auch einen Termin, den ein anderes
Programm angelegt oder verschoben hat. Ein Termin, der weniger als zehn Minuten vor seinem Vorlauf woanders entsteht, kann
entsprechend später gemeldet werden. Test: `apps/web/e2e/buchung-abnahme.spec.ts`.

**Wochenbeginn:** Vorgabe ist die rollende Woche: die Wochenansicht beginnt am gewählten Tag. Wer „Start the week on the selected
day“ (More → Calendars) abschaltet, bekommt die Woche ab dem eingestellten Wochenbeginn (Einstellungen → Language & region, sonst nach Sprache).
