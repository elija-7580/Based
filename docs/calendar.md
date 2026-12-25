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
eigenes Gerätepasswort je Adresse (Manager → Mail Service → Adresse → Devices), deshalb gibt es „Infomaniak Mail“ als zweiten Eintrag (`mail.infomaniak.com`, 993 TLS / 587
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

## Bedienung nach BusyCal (22.12.2026)

Elija: „Kalender soll auch wie BusyCal Funktionsweise sein.“ Vorbild sind BusyCals öffentliche Hilfeseiten
(busymac.com/docs/busycal), der Stil bleibt Based. Gebaut:

- **Quick Entry** (Taste `Q` oder der Stift in der Leiste): eine Zeile unter der Leiste, kein Fenster. Der Termin wird
  als Satz getippt, darunter steht, was Based liest; Enter legt an, der neue Termin ist danach gewählt. Gelesen wird in
  `apps/web/src/calendar/quickEntry.ts` (rein, Englisch und Deutsch, Tests in `quickEntry.test.ts`), die Zeile ist
  `QuickEntryLine.tsx`.
  - Datum: `today`, `tomorrow`, `Friday`, `next Tuesday`, `in 3 days`, `next week`, `Nov 7`, `7. November 2027`,
    `24.12.`, `2027-03-31`, `5/1` (Tag/Monat wie überall in Based). Ohne Datum gilt der gewählte Tag der Ansicht.
  - Zeit: `at 2` (1 bis 6 ohne Zusatz meint den Nachmittag), `09:00`, `3pm`, `14 Uhr`, `9:00-17:00`, `2-3pm`, `noon`.
    Ohne Zeit oder mit `allday` wird der Termin ganztägig. Dauer: `[45m]`, `[1h 30m]`, sonst eine Stunde.
  - Ort: `@ Room 2`, `at Cafe Blue`, `in Library` (bei `in` nur mit großem Anfang). Link: `<example.com>`.
  - Kalender: `/work`, es reicht der Anfang oder die Buchstaben in Reihenfolge (`/pjt` = „Project Titan“).
  - Wiederholung (nur Kalender „Based“): `every day`, `every weekday`, `every 2 weeks`, `every Friday and Saturday`,
    `monthly`, `yearly`, dazu `until 2.2.2027`. Text in geraden Anführungszeichen bleibt wörtlich im Titel.
  - Steht nur ein Datum da (`next week`, `3 days`, `2m`, `dec 2027`, `friday`), springt Enter dorthin (BusyCals „Go To Date“).
- **Tage und Wochen**: „Week view shows“ (eine Woche oder 2 bis 14 Tage) und „Month view shows“ (ein Monat oder 1 bis
  12 Wochen) unter „Calendars and display…“. Mit eigener Länge beginnt die Woche am gewählten Tag, der Monat in dessen
  Woche, und die Pfeile blättern um diese Länge. `⌘⌥←/→` blättert um einen Tag (Woche) bzw. eine Woche (Monat);
  `Alt+←/→` allein gehört dem Verlauf. Gespeichert je Gerät (`based.calendar.days`, `based.calendar.weeks`).
- **Verschieben in verbundenen Kalendern**: Ziehen, Größe ändern und `Umschalt+Pfeile` gehen jetzt auch für Termine aus
  iCloud, CalDAV und Google (`calendar_update_event` mit der gesehenen Fassung). Termine mit Gästen oder Wiederholung
  bleiben stehen, das lehnt der Server ab. Dort gibt es kein Undo, im Kalender „Based“ weiterhin.
- **Duplizieren**: `⌘D` am gewählten Termin, oder beim Ziehen die Alt-Taste halten.

- **Aufgaben am Fälligkeitstag** (Runde 2): offene Zeilen aus jeder Datenbank mit Datum und Status oder Kästchen
  (`dueItems`, dieselbe Regel wie Home) stehen an ihrem Tag: in Tag und Woche in der Ganztagszeile, im Monat unter den
  Terminen (zwei, dann „+n more tasks“), in der Liste zuerst. Überfälliges wandert auf heute und steht dort zuerst, in
  der Warnfarbe. Das Häkchen erledigt die Aufgabe (`completeDue`), der Hinweis bietet Undo. Abschaltbar unter
  „Calendars and display“ → „Show tasks on their due date“ (Gerät, `calendarDueTasks`). Rechnung: `dayTasks.ts`.
- **Kalender-Sets** (BusyCals Smart Filter, Runde 2): ab zwei Kalendern steht in der Leiste der Abschnitt „Sets“.
  „Save selection as set“ öffnet ein Namensfeld in der Leiste (kein Fenster), Enter speichert die gerade gezeigte
  Auswahl. `Alt+1`–`Alt+9` schalten auf ein Set, `Alt+0` zeigt alle Kalender (bis Runde 4 ohne Alt; die Ziffern allein gehören jetzt den Ansichten). Höchstens neun, je Gerät (`calendarSets`);
  gespeichert sind nur der Name und die abgeleiteten Schlüssel der ausgeblendeten Kalender.
- **Erinnerungen** (BusyCals Standard-Alarm, Runde 2): „Remind me before events“ unter „Calendars and display“ (aus,
  zum Beginn, 5 bis 60 Minuten vorher; je Gerät, Standard aus). Gilt für alle Termine mit Uhrzeit in sichtbaren
  Kalendern, auch verbundenen. Solange Based zu sehen ist, steht 30 Sekunden ein Hinweis mit „Open“ unten; im
  Hintergrund kommt ein Hinweis des Systems, wenn der Browser bzw. die App ihn erlaubt. Nichts steht im Termin: das
  Datenformat bleibt, fremde Kalender werden nicht verändert. Es erinnert nur ein Gerät, auf dem Based läuft.
  Code: `reminders.ts`, `EventReminders.tsx` (in `App.tsx`).
- **Erinnerung je Termin** (Runde 4): im Termin steht „Reminder“ neben „Show as“ (Default, None, At the start,
  5, 10, 30 Minuten, 1 Stunde, 1 Tag vorher). „Default“ nennt die Einstellung des Geräts und schreibt nichts; jede
  andere Wahl steht als `remind` (Minuten, `-1` = keine) im Based-Termin und gilt auf jedem Gerät, auch wenn dort
  „Remind me before events“ aus ist. Ein Vorkommen einer Serie kann seinen eigenen Wert haben. Ganztägige Termine und
  verbundene Kalender haben die Auswahl nicht (dort wäre es ein VALARM, der den fremden Kalender ändert).
  Bestehende Termine bleiben unverändert (`docs/data-format.md`).

- **Tasten an den Knöpfen** (Runde 3): „Today“ zeigt `T`, die Zeile des gewählten Termins `Enter` (Open) und `⌫`
  (Delete), beim Verschieben `Enter` und `Esc`; die Pfeile nennen `[` und `]` im Tooltip. `⌫` oder `Entf` löscht einen
  Based-Termin sofort und mit Undo (bei einer Wiederholung nur dieses Vorkommen); in verbundenen Kalendern öffnet die
  Taste den Termin, weil es dort keinen Rückweg gibt und „Delete“ nachfragt.
- **Anzeige** (Runde 3): die Kalenderfläche bekommt keinen Fokusrahmen (sie nimmt den Fokus nur für die Tasten), die
  Tagesansicht tönt ihre eine Spalte nicht, die Liste nennt den Kalender nur, wenn es mehrere gibt. Quick Entry liest
  zwei Zahlen direkt nach dem Datum als Uhrzeit („tomorrow 12-1“), sonst weiter nicht („Room 2-3“).
- **Ansichten und Größe mit Tasten** (Runde 5, BusyCal ⌘1–5 und ⌘⌥+ / ⌘⌥−): `1` bis `5` schalten auf Tag, Woche, Monat,
  Jahr, Liste (neben `D W M Y L`; ohne ⌘, weil ⌘1–9 im Browser die Tabs wechselt). `+` und `-` zeigen in der Woche
  einen Tag mehr oder weniger (2 bis 14), im Monat eine Woche mehr oder weniger (1 bis 12).
- **Aufgaben in der Ganztagszeile** (24.12., Elijas Bild aus 0.1.526): höchstens drei je Tag, einzeilig; darunter
  führt „+9 more“ in die Liste mit allen. Die Zeile rollt nicht einzeln. Im Kalender und auf Home stehen nur Zeilen
  aus Datenbanken, die sich erledigen lassen (Checkbox oder Status mit Erledigt-Gruppe, `doneValue`); vorher standen
  auch andere mit Kästchen da, und das Abhaken meldete „This list has no status or checkbox“.
- **Ziehen über Tage** (24.12., BusyCal „drag across days“): im Raster mit gehaltener Maus in eine andere Spalte
  ziehen legt einen Termin über die Tage dazwischen an; der untere Rand eines Termins lässt sich in spätere Tage
  ziehen (bei mehrtägigen sitzt der Griff am letzten Tag); in der Ganztagszeile ergibt Ziehen über Spalten einen
  mehrtägigen Ganztagstermin. Rückwärts ziehen zählt genauso.
- **Arbeitszeit** (25.12.): in Tag und Woche ist die Zeit vor und nach der Arbeitszeit an Werktagen getönt wie das
  Wochenende. Einstellbar unter „Calendars and display“ → „Working day starts“ / „Working day ends“ (Standard 9 bis 18,
  „Off“ nimmt die Tönung weg), je Gerät (`calendarWorkHours`). „Free times“ bietet Zeiten in derselben Spanne an.
- **Stunden zoomen** (25.12.): zwei Finger auf dem Trackpad (Chromium: Rad mit `ctrlKey`, WebKit: `gesturechange`),
  an den Stunden links ziehen (Doppelklick setzt zurück), `Alt++` / `Alt+-` oder „Height of an hour“; 50 bis 300 %, je
  Gerät (`calendarZoom`). Die Uhrzeit unter dem Zeiger bleibt stehen, bei den Tasten die in der Mitte.
- **Mehrere Termine** (25.12.): `⌘`-Klick nimmt einen Termin dazu oder heraus, Umschalt-Klick alles bis zu ihm, `X`
  und `Umschalt+X` dasselbe an der Stelle der Tasten, `⌘A` alle sichtbaren; `Esc` hebt auf. Ziehen eines gewählten
  Termins oder `Umschalt+Pfeile` und `Enter` verschiebt alle um dieselbe Strecke (Tage und Minuten der Wanduhr,
  ganztägige nur Tage), `⌘D` oder Alt beim Ziehen dupliziert, `⌫` löscht. Alles ist ein Schritt für `⌘Z`
  (`calendarBatch`, `changeWorkspaceEvents`). Termine in verbundenen Kalendern wandern mit und kommen mit `⌘Z` zurück;
  gelöscht werden sie nur einzeln, weil es dort keinen Rückweg gibt. Was sich nicht verschieben lässt (Gäste,
  Wiederholung, nur lesbar), bleibt stehen, der Hinweis nennt die Zahl. Seiten im Kalender sind nicht wählbar.
- **Mehrere Aufgaben** (25.12., Elija: „wie ⌘A und dann alle tun“): in der Liste gehen `J`/`K` auch durch die Aufgaben.
  `⌘A` wählt alle Aufgaben (steht man auf einem Termin: alle Termine), `X`, `Umschalt+X`, `Umschalt+J/K`, `⌘`- und
  Umschalt-Klick wählen einzelne, `E` erledigt die Auswahl oder die eine Aufgabe, `Enter` öffnet sie. Was kurz
  nacheinander erledigt wird, nimmt ein `⌘Z` zurück (`completeDueMany`, calendar/finishTasks.ts). Es sind immer nur
  Termine oder nur Aufgaben gewählt, damit `⌫` nichts Ungewolltes trifft.
- **Tagesseiten sind keine Aufgaben** (25.12.): eine Zeile, deren Name nur aus einem Datum besteht („@May 14, 2026“),
  gilt nirgends als fällig oder überfällig (`isDayTitle`, packages/brain/src/home/dayPage.ts). An den Daten ändert das nichts.
- **Aufgaben per Quick Entry** (25.12.): `todo Rechnung schreiben morgen`, `- Milch kaufen` oder `Aufgabe: …` legt eine
  Aufgabe im Bereich Tasks an (`newTask` → `createTask`), nicht einen Termin. Gelesen werden nur Tag und Uhrzeit, `@`
  und `/` bleiben im Titel. Ohne Tag hat sie keine Fälligkeit.
- **Agenten und Buchungslinks** (24.12., Elija: der Agent soll „Scheduling Links ausschicken“ können):
  `booking_link_create` (Titel, von/bis als Datum, Dauer, Arbeitszeit, Zone) legt denselben Link an wie „Booking
  link“ in der App und gibt die Adresse einmal zurück; `booking_link_list`, `booking_link_delete`. Server-Agenten und
  MCP-Clients haben sie (`bookingToolHost`, apps/server/src/booking-routes.ts), ebenso der Chat und die Agenten der App
  (`calendar/bookingTools.ts`, der Server führt sie über `/calendar/v1/booking-links/tool` aus). Ohne öffentliche Adresse
  am Server sieht der Chat nur `booking_link_list`; die Antwort nennt, was fehlt. Ohne `zone` gilt die Zone des Geräts.
  Verschickt wird mit `mail_send`, das immer fragt. `workspace_calendar_create_event`/`_update_event` kennen `remind` (Minuten, -1 = keine) und `remindDefault`.
- **Seiten im Kalender** (24.12., Elija: „gewisse Seiten auch im Kalender“): unter „Calendars and display“ steht jede
  Datenbank mit Datums-Spalte, die keine Aufgabenliste ist (`datedSources`, packages/brain/src/home/dated.ts). Eingeschaltet
  (je Gerät, `calendarPageSources`, Standard: keine) stehen ihre Seiten am Tag: ohne Uhrzeit in der Ganztagszeile, mit
  Bereich über alle Tage, mit Uhrzeit im Raster (eine Stunde, wenn kein Ende gesetzt ist). Sie belegen keine Zeit, lassen
  sich im Kalender nicht verschieben, und ein Klick öffnet die Seite. Nichts wird dafür in Records geschrieben.
- **Wochenenden** (Runde 5, BusyCal „Show Weekends“): `H` oder „Show weekends in the week“ unter „Calendars and
  display“ blendet Samstag und Sonntag in der Wochenansicht aus (je Gerät, `calendarWeekends`). Monat und Liste zeigen
  sie weiter.

Noch nicht gebaut (Reihenfolge): Erinnerung je Termin in verbundenen Kalendern (VALARM), Wochenenden ausblenden
und Arbeitszeiten, Vorschläge aus früheren Terminen, Mehrfachauswahl, Tags, Reisezeit, Quick Entry für Aufgaben,
Menüleisten-App am Mac. Der Termin neben dem Raster (BusyCals Info Panel) kommt aus dem
Durchgang „Weniger Popups“.
