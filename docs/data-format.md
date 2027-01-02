# Datenformat: was fest ist, was sich noch ändert

Stand 18. 11. 2026 · BSD-569, BSD-578, BSD-579. Frage dahinter: Bleiben die Daten eines Beta-Testers bis zur Release-Version so, wie sie
sind? Diese Seite sagt je Schicht, was gilt. Sie wird bei jeder Formatänderung nachgeführt.

## Regeln (gelten für jede Änderung)

- **Nur anhängen.** Neue Felder sind optional, neue Werte kommen in offene Aufzählungen. Kein Feld ändert seine
  Bedeutung, keines wird umbenannt. Unbekannte Felder und Blockarten bleiben beim Lesen und Schreiben erhalten (ADR 0002).
- **Jede Änderung an der Datei braucht eine Migration** in `packages/sync/src/migrations.ts` (anhängen, nie ändern), mit
  Sicherung vorher und einem Test, der eine Datei der Vorversion öffnet.
- **Beta-Dateien sind eingefroren.** `packages/sync/test/fixtures/beta/` hält je Beta-Version eine echte Datei; der
  aktuelle Stand muss jede öffnen und denselben Inhalt lesen (`beta-fixtures.test.ts`). Dateien dort nie ändern oder
  löschen; zu jedem Beta-Build kommt eine dazu.
- **Der Rückweg ist das Based-Archiv** (`.based.zip`, Version 2). Es bleibt im alten, tragbaren Format, die App
  schreibt es vor jedem Update. Eine neuere App liest jedes ältere Archiv.
- Eine Datei aus einer neueren App öffnet eine ältere nicht (`newerFormat`), statt sie falsch zu lesen.

## Library-Typen (20. 12. 2026)

Optionales Zusatzfeld `props.libraryType` auf einem Datenbank-Quellblock. Ein Objekt mit `name` und `color`
legt die Farbmarke für die Quelle und ihre Zeilen fest, `false` blendet sie aus, ohne Feld gilt die Vorgabe.
Keine Änderung an Werten, Beziehungen oder am Dateiformat. Ältere Clients ignorieren die Marke.

## Stand je Schicht

| Schicht | Stand | Für Beta-Daten heißt das |
|---|---|---|
| Records (Seiten, Blöcke, Zeilen, Ansichten) | fest, nur additiv | bleiben, wie sie sind |
| Datenbank-Spalten als eigene Records (ADR 0014) | **neue Dateien beginnen so (BSD-569)**; alte werden ausdrücklich umgestellt | wer mit der Beta anfängt, braucht keine Umstellung |
| Workspace-Listen (Favoriten, Teamspaces) als feinere Records | offen (ADR 0014, Schritt 9); gleichzeitige Änderungen führt der Abgleich seit 27.12.2026 auch so zusammen | spätere Migration, ohne Verlust |
| Prozent-Zahlen | fest: gespeichert wird der Anteil (0.25 = 25 %), wie Notion (BSD-564) | – |
| Datum ohne Uhrzeit | **fest (BSD-578): trägt den Kalendertag `day` / `endDay`**, gilt in jeder Zeitzone | neue Werte sind eindeutig; ältere ohne `day` bekommen ihn bei der nächsten Änderung |
| Wer hat geschrieben (`createdBy`, `updatedBy`, Personen-Werte) | fest als Regel: **`"me"` heißt „der Besitzer des Workspaces“** (s. u.) | kein Record wird je umgeschrieben; das erste Konto setzt einmal `workspace.ownerID` |
| Herkunft Mensch/Agent (`origin`, `author`) | im Format (BSD-522) | – |
| Projektaufträge (31. 12. 2026) | Optional enthält der Lauf der Leitung in `squadPartIDs` die Kennungen ihrer Teilaufträge. `squadQuestion` am Teilauftrag enthält `id`, `text` und nach Klärung optional `answer`. Abhängigkeiten verwenden weiterhin `dependsOn`. | Ohne Liste werden wie bisher die zugehörigen Teilaufträge über die Elternkennung ermittelt. Eine fehlende Antwort lässt den Teilauftrag auf derselben Kennung warten. Keine Umschreibung beim Öffnen. |
| Agenten und Squads (11. 12. 2026) | additiv: neue Record-Art `agentSquad` (Leitung, Mitglieder), optionale Felder `role`/`instructions` am Agenten und `system`/`squadID` am Lauf | ältere Apps lassen die neue Art und die Felder unangetastet (ADR 0002); nichts wird umgeschrieben |
| Uhrzeit an Transkript-Ereignissen (11. 12. 2026) | additiv: fertige Ereignisse eines Agenten-Laufs tragen `at` (ms seit 1970); die Ereignisse sind „loose“, ältere Apps lassen das Feld stehen | ältere Transkripte haben keine Zeiten: die Lauf-Seite zeigt dann nur die Schritte, nichts wird nachgetragen |
| Kommentare an Aufgaben (11. 12. 2026) | neue Record-Art `taskComment` unter „w“ (`props.comment`: `rowID`, `author`, `body`, optional `runIDs`/`runID`); Läufe aus einer @Erwähnung tragen `assignee` = `comment:<wert>` | ältere Apps kennen die Art nicht und lassen die Records unberührt; die Aufgabenzeile selbst ändert sich nicht |
| Skills je Agent (11. 12. 2026) | additiv: `AgentData.skills` (Kennungen von Skills aus dem Agent Brain), optional; `connections` gab es schon und wird jetzt im Dialog gesetzt | ältere Apps lassen das Feld stehen; ohne Feld bekommt ein Agent keine festen Skills |
| Workflow am Aufgaben-Tracker (11. 12. 2026) | additiv: `props.taskWorkflow` am Block der Datenbank (`{ v: 1, steps: [{ statusID, handler, instructions?, nextStatusID? }] }`); Läufe eines Schritts tragen `assignee` = `workflow:<status>:<wert>` | ältere Apps ignorieren das Feld; ohne Feld passiert nichts |
| Eigene Apps (28. 12. 2026) | additiv: neue Blockart `app` unter „w“, der Name steht in `text`, der Aufbau in `props.app` (`{ v: 1, icon?, pages: [{ id, name, list?: { databaseID, blockID }, blocks: [{ id, kind, title?, width?, follow?, via?, databaseID?, viewBlockID? }] }] }`). `kind`, `width` und `icon` sind offene Aufzählungen. Datenbank-Bausteine sind gewöhnliche verknüpfte Ansichten (`databaseInline`) unter der App. Gelöscht heißt `trashedAt`. Zeilen, Mails und Termine werden nicht kopiert; Mail und Termine stehen in keinem Record | ältere Apps lassen die Blockart samt Kindern unangetastet (ADR 0002) und zeigen sie nicht; angelegt wird erst, wenn jemand eine App anlegt; nichts wird umgeschrieben. Unbekannte Bausteine und Felder einer neueren App bleiben beim Ändern stehen |
| Customers (11. 12. 2026) | additiv: neue Blockart `crm` (Markierung unter dem Workspace, `props.crm.v`); Firmen, Personen und Pipelines sind gewöhnliche Datenbanken (`databaseInline`) darunter, Firmen und Personen mit festen Kennungen | ältere Apps lassen die Blockart unangetastet (ADR 0002); angelegt wird erst beim ersten Eintrag, nichts wird umgeschrieben |
| Gmail-Anmeldung (16. 12. 2026) | In der privaten Serverdatei `<db>.mail.sqlite` kennzeichnet das erste Byte des verschlüsselten Felds `mail_accounts.password` ein Passwort (1) oder eine OAuth-Berechtigung (2). Für die OAuth-Variante bindet AES-GCM den Inhalt an Kontokennung und E-Mail-Adresse. Die Kontoantwort kann `auth: "google"` enthalten. Seit 21.12.2026 kann der verschlüsselte Grant zusätzlich eine zufällige `contactsID` für Google Contacts enthalten. Der Sync-Status ordnet sie per `gmailAccountID` dem Postfach zu. Die Kontaktdatei enthält nur den bisherigen Abgleichstand unter dieser Kennung. Der gemeinsame Grant verbleibt ausschließlich in der Maildatei. | Bestehende Passwörter bleiben unverändert. Frühere Server können die OAuth-Variante nicht als Passwort öffnen. Keine Änderung an Workspace-Records. |
| Google Calendar an der Gmail-Anmeldung (22. 12. 2026) | additiv: der verschlüsselte Grant in `mail_accounts.password` (Variante 2) kann zusätzlich `calendar: true` tragen – dann öffnet der Server mit derselben Anmeldung Google Calendar über CalDAV (Bearer). In `<db>.caldav.json` steht dafür nichts; `GET /calendar/v1/accounts` nennt das Konto mit `auth: "google"` und `mailbox` (Kennung des Postfachs). `GET /calendar/v1/events` kann `problems` (`account`, `message`, optional `signIn`) tragen, `POST /calendar/v1/tool` nimmt `view: true` (aus der Ansicht), `POST /mail/v1/gmail/config` meldet `calendarAvailable`/`includeCalendar`, `…/gmail/start` nimmt `includeCalendar` und `keep`. | Bestehende Grants ohne das Feld bleiben, wie sie sind (kein Kalender). Ältere Server lesen den Grant weiter und beachten das Feld nicht (kein Kalender); ältere Apps ignorieren die neuen Antwortfelder und bekommen beim erneuten Anmelden eines Postfachs mit Kalender 409 statt ihn still zu trennen. Keine Änderung an Workspace-Records. |
| Kontaktkonten (16. 12. 2026) | In der privaten Serverdatei `<db>.contacts.json` kann ein Eintrag zusätzlich `source` (Anbieter, E-Mail, verschlüsselte Zugangsdaten) und der Löschbericht eine optionale `approval` zur Bestätigung genau dieses Stands enthalten. Der separate Schlüssel `<db>.contacts.key` entsteht erst bei der Einrichtung. | Die bisherigen CalDAV-Zuordnungen bleiben unverändert. Ältere Server erkennen die separaten Konten nicht. Keine neuen Workspace-Records. |
| Einmalige Anmeldung bei weiteren Diensten (1. 1. 2027) | Optionales Feld `appSignIns` in `GET /connections/v1` mit Katalogkennungen. `POST /connections/v1/apps/:service/start` und `/finish` für die Anmeldung. Der Server verwendet die versiegelten OAuth-Einträge aus v1. | Keine Änderung des Dateiformats oder vorhandener Records. Ältere Clients ignorieren die Liste. Fehlt sie, bleibt die manuelle Einrichtung möglich. |
| Google Workspace ohne Postfach (1. 1. 2027) | Optionales Feld `googleWorkspace` in `GET /connections/v1`. Neue Aufrufe `POST /connections/v1/google/start` und `POST /connections/v1/google/finish` für die Werkzeugauswahl und die Freigabe. Der Server verwendet die vorhandenen verschlüsselten OAuth-Einträge in `<db>.connections.json` (v1). | Keine Änderung an Dateien oder Workspace-Records im Bestand. Ältere Clients ignorieren das Feld. Fehlt es, bleibt die bisherige Anmeldung am Gerät oder über Gmail verfügbar. |
| Anmeldungen für alle Geräte (22. 12. 2026) | Neue private Serverdatei `<db>.connections.json` (`v: 1`, Listen `connections`, `models`, `calendars`; Geheimnisse je Eintrag mit AES-256-GCM versiegelt und an Kennung und Adresse gebunden) mit dem Schlüssel `<db>.connections.key`. Beide entstehen erst, wenn jemand etwas ablegt. Unbekannte Felder einer neueren Version bleiben beim Schreiben stehen; eine unlesbare Datei wird beiseitegelegt, nicht überschrieben. | Keine neuen oder geänderten Workspace-Records. Ältere Server und Apps kennen die Datei nicht: Geteiltes fehlt dort, die Verbindung zeigt „Not signed in yet“, nichts geht verloren. |
| Zugänge für Agenten (28. 12. 2026) | Additiv in `<db>.connections.json`: `secrets` (Name, Art, Ziel `via`/`host`/`port`/`user`/`signIn`/`header`, Fingerabdruck des SSH-Servers, `free`; der Wert versiegelt und an Kennung und Ziel gebunden) und `secretAsks` (offene Bitten von Agenten, ohne Wert, verfallen nach 7 Tagen). Neue Art `secret` im Protokoll. | Keine Workspace-Records, keine Migration. Beide Listen entstehen erst beim ersten Eintrag; ein älterer Server lässt sie stehen und bietet sie nicht an. |
| Passwort-Tresore (28. 12. 2026) | Additiv in `<db>.connections.json`: `vaults` (Art, Name, Adresse, Konto, `signIn`; die Anmeldung versiegelt und an Kennung und Art gebunden). An `secrets` optional `from` (Namen von Tresor, Eintrag und Feld); versiegelt liegt dann statt des Werts, wo er steht. Neue Art `vault` im Protokoll. | Keine Workspace-Records, keine Migration. Ein älterer Server lässt `vaults` stehen; ein Zugang mit `from` meldet sich dort nicht an, weil er keinen Wert hat. |
| Mitglieder-Konten (24. 12. 2026) | Neue Tabellen in der Server-Datenbank: `member_accounts` (Adresse, Name, Rolle `admin`/`member`, scrypt-Hash, optional der Nutzer des Teilens und `code_by`: Adresse des Admins, dessen Code das Passwort setzte), `member_codes` (Einmal-Codes, nur als Hash, mit dem ausstellenden Konto), `member_devices` (Geräte und App-Zugänge eines Admins). Sie entstehen leer beim Start. `owner_account` und `share.v1` behalten ihre Form; ein Mitglied ist dort ein gewöhnlicher Nutzer, der mehrere Tokens haben kann. Ein Link des Teilens trägt optional `by` (Nutzer, der ihn angelegt hat); fehlt das Feld, gehört er dem Besitzer wie bisher, ältere Server ignorieren es. Die Antwort von `/account/v1/login` trägt zusätzlich `role`, `/devices` je Gerät optional `member`. Eine unbekannte Rolle gilt als `member`. | Keine neuen oder geänderten Workspace-Records, keine Migration. Ein bestehender Server arbeitet unverändert; ein älterer Server kennt die Tabellen nicht und lässt sie liegen (Mitglieder können sich dort nicht anmelden, ihre Tokens als Nutzer des Teilens gelten weiter, Admin-Geräte gelten dort als Geräte des Besitzers: vor einem Rückschritt Admins entfernen). Test: `apps/server/test/members.test.ts`. |
| Zweiter Faktor und Firmen-Login (24. 12. 2026) | Neue Tabellen in der Server-Datenbank für TOTP, Wiederherstellungs-Codes (nur Hash), Einrichtung des Firmen-Logins, verknüpfte Firmenkonten und gesperrte Identitäten. Geheimnisse mit AES-256-GCM versiegelt, Schlüssel in der privaten Datei `<db>.signin.key`, die erst beim ersten Bedarf entsteht. Neue Aktionsnamen im Protokoll. | Keine Workspace-Records, keine Migration. Alle Tabellen starten leer; ohne Einschalten verhält sich der Server wie vorher. Ein älterer Server kennt den zweiten Faktor nicht und fragt nicht danach. Tests: `apps/server/test/two-factor.test.ts`, `company-login.test.ts`. |
| Protokoll des Servers (24. 12. 2026) | Neue Tabelle `audit_log` in der Server-Datenbank (Zeit, Aktion, Handelnder, Ziel, Einzelheiten als JSON), nur anhängend; Aktionsnamen sind eine offene Aufzählung und werden nur ergänzt. Links in `share.v1` tragen optional `raised` (`{by, from}`: wer die Rolle angehoben hat und was vorher galt); `by` kann auch die Kennung eines Admin-Kontos sein. | Keine Workspace-Records, keine Migration, nichts wird nachgetragen. Ältere Server lassen die Tabelle liegen und ignorieren `raised`. Test: `apps/server/test/audit.test.ts`. |
| Aufbewahrung des Protokolls, Stand der Sicherungen (26. 12. 2026) | Zwei neue Tabellen in der Server-Datenbank: `audit_retention` (Frist in Jahren, letzter Durchgang; ohne Zeile: für immer) und `backup_status` (je Quelle letzter Erfolg, letzter Fehlschlag, Grund als festes Wort; nur, wenn der Server Sicherungen kennt). Neue Aktionsnamen `log_retention_changed`, `log_entries_removed` im Protokoll. | Keine Workspace-Records, keine Migration. Gelöscht wird erst, wenn der Besitzer eine Frist wählt. Ältere Server lassen beide Tabellen liegen und löschen nichts. Tests: `apps/server/test/audit-retention.test.ts`, `backup-status.test.ts`. |
| Bestätigte Wiederherstellungs-Codes, Speicher von Gästen (26. 12. 2026) | Nur Server-Datenbank, additiv: optionale Spalte `batch` in `owner_recovery` und `two_factor_codes` (gesetzt: neue Codes, deren Empfang noch niemand bestätigt hat; leer: gültig wie bisher) und neue Tabelle `share_asset_uploads` (Gast, Datei, Bytes). Neue Arten im Protokoll: `content_exported`, `log_export_stopped`, `log_entries_missed`. | Keine Workspace-Records, keine Migration von Zeilen. Ein älterer Server beachtet `batch` nicht (dort gelten beide Listen) und lässt die Tabelle liegen. Tests: `apps/server/test/two-factor.test.ts`, `share-assets.test.ts`. |
| Zweiter Faktor für alle, Schwärzen am Server, wer Rechte vergab (28. 12. 2026) | Nur Server-Datenbank, additiv: neue Tabellen `two_factor_policy` (seit wann Pflicht, wer es einschaltete; ohne Zeile: freiwillig) und `run_redaction` (an/aus, Arten, Namen, Zeit; ohne Zeile: aus). Freigaben in `share.v1` tragen optional `by` (Konto, das sie vergab) und `raised` (`{by, from}`: wer die Rolle erhöhte und was vorher galt). Neue Arten im Protokoll: `two_factor_policy_changed`, `two_factor_sign_out`, `run_redaction_changed`. | Keine Workspace-Records, keine Migration; vorhandene Freigaben werden nicht umgeschrieben und nennen niemanden. Ein älterer Server lässt die Tabellen liegen und kennt dann weder die Pflicht noch das Schwärzen. Tests: `apps/server/test/two-factor-policy.test.ts`, `run-redaction.test.ts`, `members-given.test.ts`. |
| Kontakte und Vertrieb (11. 12. 2026) | additiv, keine neue Record-Form: Spalten mit festen Kennungen an People (`crmTitle`, `crmRhythm`) und an Pipelines (`crmNextStep`, `crmNextDate`); Beziehungen zwischen Personen sind Zeilen einer gewöhnlichen Datenbank „Relationships“ (feste Kennung) unter der Markierung `crm`, eine Zeile je Beziehung | Spalten und Datenbank entstehen erst bei der ersten Änderung, die sie braucht, nie beim Lesen; Verlauf, Prognose und Fälligkeiten werden gerechnet, nicht gespeichert |
| Aufgaben (11. 12. 2026) | additiv: Aufgaben sind Zeilen einer gewöhnlichen Datenbank; ihr Block trägt `props.tracker: "tasks"`. Der Tracker des Bereichs „Tasks“ hat feste Kennungen (`…-00007A5C0001` ff.), damit zwei Geräte dieselben Records anlegen. Personen-Werte kennen zusätzlich `agent:<Record-ID>` und `squad:<Record-ID>` (Name steht im Agenten-Record). Am Lauf optional `taskRowID` und `assignee`; das Ergebnis beginnt in der Aufgabe mit einem Block, dessen Kennung aus der des Laufs abgeleitet ist. Abhängigkeiten: eine gewöhnliche Relation der Datenbank auf sich selbst („Blocked by“, im Tracker des Bereichs mit fester Kennung `…-00007A5C0100`); einem Tracker von vorher wird nur diese eine Spalte angefügt. Swimlanes: optionales Feld `swimlanePropertyID` an der Ansicht (nur der TS-Stack kennt es). Unteraufgaben: zweiseitige Relation der Datenbank auf sich selbst („Parent task“ ↔ „Sub-tasks“, feste Kennungen `…-00007A5C0101`/`…0102`), alten Trackern angefügt | ältere Apps zeigen den Wert als Text und lassen die Felder unangetastet; bestehende Tracker und Zeilen werden nicht umgeschrieben |
| Routinen mit Auslösern (11. 12. 2026) | additiv: optionale Felder `trigger` (Ereignis statt Uhr) und `condition` am Zeitplan (`agentSchedule`), `trigger` (Anlass) und `loopGuard` am Lauf; eine Ereignis-Routine hat `when: ""` und kein `nextAt` | ältere Apps zeigen sie als Zeitplan ohne weiteren Termin und starten sie nicht; unbekannte Ereignisse bleiben stehen und feuern nicht; nichts wird umgeschrieben |
| Eingang (11. 12. 2026) | additiv: neue Record-Arten `notification` (Benachrichtigung: Art, Stand unseen/seen/done, Ziel), `suggestion` (Vorschlag für „For you“) und `inboxPrefs` (stumm geschaltete Gruppen); offene Aufzählungen bei Art und Stand. IDs aus dem Anlass abgeleitet (`derivedID`), damit zwei Geräte nichts doppelt anlegen. Optionales Feld `purpose` am Lauf | ältere Apps lassen die neuen Arten unangetastet (ADR 0002); nichts wird umgeschrieben. Erledigte Einträge des Eingangs löscht die App nach 30 Tagen – nur diese eigenen Records |
| Automationen finden (24. 12. 2026) | additiv: neue Zeitform im vorhandenen Textfeld `when` des Zeitplans, „every 2d 08:00“ (jeder n-te Kalendertag zur Uhrzeit, gezählt in Tagen seit 1970 in der Zone der Routine). Verworfene Routinen-Vorschläge eines Agenten (`suggestion`, `kind: routine`, `status: dismissed`) bleiben stehen (die jüngsten 200), statt nach 30 Tagen gelöscht zu werden, ebenso eingeschaltete, solange ihre Routine lebt und nachdem sie gelöscht wurde. Offene Routinen-Vorschläge eines Agenten werden nach 30 Tagen `resolved`. Die ID eines Zeitplans aus einem Vorschlag ist aus Vorschlag und `stateChangedAt` abgeleitet (zwei Geräte treffen denselben Record). Optionales Feld `dismissedBy: "agent"` am Vorschlag, wenn ein Agent ihn weggeräumt hat (zählt nicht als Nein) | ältere Apps können die Zeitform nicht lesen: sie zeigen die Routine und lassen sich dort nicht bearbeiten oder pausieren; ein schon gesetzter Termin läuft höchstens einmal, danach rechnen sie keinen nächsten. Ab dieser Fassung bleibt eine unbekannte Zeitform beim Bearbeiten stehen; nichts wird umgeschrieben |
| Agent stumm (11. 12. 2026) | additiv: optionales Feld `mutedAgents` (Agenten-IDs) in `inboxPrefs`; deren „fertig“/„gescheitert“ legen keine Benachrichtigung an, „braucht dich“ schon | ältere Apps ignorieren das Feld und melden weiter alles; nichts wird umgeschrieben |
| Drive: Dateien und Ordner (11. 12. 2026) | additiv: zwei neue Record-Arten unter „w“ – `driveFile` (`props.file`: `asset` als gewöhnlicher AssetRef, optional `folderID`, `starred`, `trashedAt`) und `driveFolder` (`props.folder`: optional `parentID`, `starred`, `trashedAt`); der Name steht in `text`. Die Bytes liegen im Dateispeicher des Syncs (SHA-256, wie Anhänge in Seiten) | ältere Apps lassen beide Arten unangetastet (ADR 0002); Sicherung und Archiv nehmen die Dateien über den AssetRef mit; nichts wird umgeschrieben |
| Projektgespräche und Routinen (01. 01. 2027) | Ein Lauf mit `via: "project-comment"` verweist in `projectComment` auf Projektseite, Gespräch und Fingerabdruck des Startkommentars. Erst eine bestätigte Antwort wird als gewöhnlicher Seitenkommentar gepostet. Optional pinnt `workflow` am Zeitplan dieselbe Fassung wie am Lauf. | Nur neue oder ausdrücklich geänderte Records. Vor Verwendung alle ausführenden Clients aktualisieren. Ältere Runner prüfen die Bindungen nicht und können den ursprünglichen Zeitplan ohne Ablauf ausführen. |
| Projektabläufe (29. 12. 2026) | Additiv am Projekt unter `workflows` liegen Fassungen mit Name, Version, geprüften Schritten und optionalem `disabled`. An Plan und Lauf verweist `workflow` über Quellprojekt, Name, Version und Fingerabdruck der Schritte auf die gewählte Fassung. Keine Freigaben oder Zugangsdaten. | Keine Migration. Ältere Clients kennen die erneute Prüfung bei Start eines solchen Entwurfs nicht. Vor Verwendung alle Clients aktualisieren. Bestehende Pläne und eingebaute Vorlagen bleiben unverändert. |
| Agenten-Graph (11. 12. 2026) | additiv: optionale Felder am Lauf `dependsOn` (Lauf-IDs), `wave`, `role` (offene Aufzählung: orchestrator, advisor, implementer, reviewer, researcher), `planID`, `planNodeID`, `external` (Lauf eines Agenten außerhalb von Based, über MCP `create_run` eingetragen: kein Runner führt ihn aus oder meldet ihn als unterbrochen); neue Record-Art `agentPlan` (`props.plan`: Knoten mit `id`, `title`, `dependsOn`, `wave`, `role` …, gespeicherter Stand nur `draft`/`started`/`cancelled`). Läufe eines Plans haben IDs aus Plan und Knoten (`derivedID`), damit zwei Geräte nichts doppelt anlegen. Fortschritt wird gerechnet, nicht gespeichert. Am Projekt optional `contextPages` (Seiten-IDs des Kontext-Pakets). Budget des Plans (`budgetEUR`) wird gegen die gerechneten Kosten seiner Läufe geprüft; Vorlagen sind Code, kein Record | ältere Apps starten einen Lauf mit `dependsOn` sofort (sie kennen das Feld nicht) und melden einen laufenden `external`-Lauf ohne Lease als unterbrochen; Pläne lassen sie unangetastet; nichts wird umgeschrieben |
| Agenten von außen an Aufgaben (28. 12. 2026) | additiv: optionales Feld `externalAgent` am Lauf (Anzeigename des Programms, z. B. „Claude Code“; nur mit `external`). `taskRowID` steht jetzt auch an externen Läufen, mit derselben Bedeutung wie an eigenen | ältere Apps zeigen an diesen Läufen den Hauptagenten als Namen; nichts wird umgeschrieben |
| Coding an Aufgaben und Projekten (28. 12. 2026) | additiv: optionales Feld `codeFolder` am Projekt (Ordner auf dem Server, der die Coding-Sitzungen ausführt) und `coding` am Lauf (`session`, `folder`, optional `place` = Kennung des Servers der Sitzung, optional `host` = anderes Programm, in dem der Agent läuft, offene Aufzählung `herdr`, `t3`, `orca`, …; nur mit `external` und `taskRowID`) | ältere Apps zeigen den Lauf wie einen Agenten von außen und lassen die Felder unangetastet; nichts wird umgeschrieben |
| Plan-Graph im Auftrag (11. 12. 2026) | additiv: neue Aktion `plan_graph` im gespeicherten Plan eines `agentTask` (`title`, `goal`, `nodes` mit `id`, `title`, `instructions`, `role`, `agent`, `depends_on`, `estimateEUR`); nach „Go ahead“ ein `agentPlan` mit `taskID` und je Knoten ein Lauf, der zusätzlich `taskID` trägt | ältere Apps zeigen die Aktion ohne Beschriftung und führen sie nicht aus; nichts wird umgeschrieben |
| Projekt löschen (26. 12. 2026) | kein neues Feld: ein gelöschtes Projekt ist der Record `agentProject` mit dem vorhandenen Block-Feld `trashedAt`. Projektseite, offene `agentTask` (samt Lauf des Hauptagenten) und Plan-Entwürfe des Projekts tragen denselben Wert und kommen daran beim Zurückholen wieder mit; Routinen bekommen `enabled: false`, unfertige Läufe `cancelled`. Aufgaben im Tracker ändern sich nicht. Additiv: neue Aktionen `trash_project { projectID }` und `update_project { projectID, name?, status?, goal? }` im gespeicherten Plan eines `agentTask`. „Keep project“ endet im vorhandenen Zustand `done` mit leerem `applied`. | ältere Apps blenden Records mit `trashedAt` schon aus, können Projekte aber nicht zurückholen; die neuen Aktionen zeigen sie ohne Beschriftung und führen sie nicht aus. Nichts wird umgeschrieben. Test: `packages/brain/test/project-trash.test.ts` |
| Delegierte Aufträge (16. 12. 2026) | `agentTask` kann den Zustand `delegated` und `delegatedRunIDs` für diesen Versuch enthalten. Nach dem letzten Ergebnis folgt die gemeinsame Prüfung am Auftrag. | Ältere Runner kennen den Zustand nicht. Für offene Aufträge die Runner zusammen aktualisieren. Kein Umschreiben vorhandener Aufträge. |
| Hintergrundaufträge und GitHub (16. 12. 2026) | `project.backgroundTasks` bindet neue Aufträge per optionaler `agentTask.serverRequest` an den Server. Die optionale `agentTask.githubIssue` enthält Repository, Nummer, Titel, Status, zwei Zeitpunkte in Unix-Millisekunden und ggf. `closedByGitHub`. Ein Issue erhält `derivedID("github-issue", projectID, repo.toLowerCase(), String(number))`. | Ältere Clients erkennen die Serverbindung nicht. Vor dem Einschalten Server und alle Clients aktualisieren. Keine Migration, keine Zugangsdaten im Workspace. |
| Aufgaben vom Hauptagenten und aus GitHub (22. 12. 2026) | Keine neue Form. `create_task` im Plan eines Auftrags legt eine gewöhnliche Zeile im Aufgaben-Tracker an (vorher ein To-do-Block in der Inbox-Seite); ihre Kennung ist das vorab vergebene Ziel der Aktion. Ein GitHub-Issue steht zusätzlich als Zeile mit `derivedID("github-issue-row", projectID, repo.toLowerCase(), String(number))`. | Bestehende To-dos in der Inbox-Seite bleiben, wie sie sind, und stehen auf Home unter „To-dos in pages“. Ältere Apps zeigen die neuen Zeilen als gewöhnliche Aufgaben. Keine Migration. |
| Wiederholung von Aufgaben (22. 12. 2026) | Keine neue Form. Eine Aufgabe wiederholt sich über ein gewöhnliches Auswahl-Feld „Repeat“ (Optionen Daily, Weekdays, Weekly, Monthly, Yearly; gelesen wird nach dem Namen der Option). Das Feld entsteht erst, wenn jemand eine Wiederholung setzt (`setTaskRepeat`); im Tracker des Bereichs mit festen Kennungen (`…7A5C0103`, Optionen `…7A5C0110`–`…0114`), damit zwei Geräte dasselbe anlegen. Beim Erledigen entsteht die nächste Aufgabe als Zeile mit `derivedID("task-repeat", rowID)`; die erledigte Zeile wird nicht geändert. | Kein Tracker wird ungefragt geändert, keine Migration. Ältere Apps zeigen „Repeat“ als gewöhnliches Feld und legen keine Folgeaufgabe an; öffnet eine neue App die erledigte Zeile später wieder (Änderung an der Zeile), holt sie das nach. |
| Ein Projekt: Agenten-Projekt und Tracker-Option (22. 12. 2026) | Keine neue Form, nichts wird geschrieben. Ein Agenten-Projekt und die Option „Project“ eines Aufgaben-Trackers gelten als dasselbe Projekt, wenn sie ausdrücklich verbunden sind (optionales Feld `project.trackerOptions`: `{ databaseID, optionID }[]`, seit 12. 12. 2026) **oder** wenn genau ein Agenten-Projekt und genau eine Option denselben normalisierten Namen tragen (NFKC, Leerraum, Groß/klein) und die Option keinem anderen Projekt ausdrücklich gehört. Das wird bei jedem Lesen gerechnet (`resolveProjectLinks`). `trackerOptions` entsteht weiter nur, wenn ohnehin geschrieben wird: beim Anlegen einer Aufgabe für das Projekt oder wenn der Mensch bei mehreren Kandidaten wählt. | Kein Record wird umgeschrieben, keine Migration. Ältere Apps zeigen die beiden weiter getrennt und lassen `trackerOptions` stehen. Mehrdeutige Namen werden nie zusammengeführt. Test: `packages/brain/test/domain-project-one.test.ts` (auch: Lesen ändert weder Revision noch Stempel). |
| „All tasks“ nach Status gruppiert (22. 12. 2026) | keine Änderung an Records: hat die erste Ansicht des Trackers im Bereich „Tasks“ (feste Kennung `…-00007A5C0015`) kein `groupBy`, zeigt die Tabelle sie nach Status gruppiert (`taskListGroup`). Wählt jemand dort „None“, steht `groupBy: { propertyID: "" }` an der Ansicht. | Ältere Apps zeigen beide Formen ohne Gruppen. Vorhandene Ansichten werden nicht umgeschrieben. Test: `packages/core/test/task-list-group.test.ts`. |
| Sendeauftrag am gesicherten Entwurf (26. 12. 2026) | Nur auf dem Gerät (IndexedDB `based-mail-drafts`, Version bleibt 1), additiv: optionales Feld `order` (`id`: Kennung des Sendeauftrags, `content`: Stand des Entwurfs, für den sie gilt) an der Zeile eines Entwurfs. Es steht dort, bevor die Mail hinausgeht, und fällt mit dem Ende des Auftrags weg. | Keine Workspace-Records, keine Migration. Ältere Apps übergehen das Feld und lassen es beim nächsten Schreiben der Zeile weg: dann gilt wie bisher nach dem Neuladen kein Auftrag. Test: `apps/web/src/mail/draftKeeper.test.ts`, `sendSafety.test.ts`. |
| Leerer Tracker „Tasks“ mit ältestem Stempel (26. 12. 2026) | Keine neue Form. Legt `ensureWorkspaceTasks` den Tracker des Bereichs an, tragen seine Records den Stempel `{ millis: 1, counter: 0, node }` statt der Uhrzeit. Legen Server und Gerät ihn gleichzeitig an, gewinnt so jede echte Änderung gegen die leere Vorlage (vorher ging das Projekt der ersten Aufgabe aus GitHub verloren). Nach einem Löschen für immer gilt der gewöhnliche Stempel. | Bestehende Tracker bleiben unberührt, keine Migration. Ältere Apps lesen den Stempel wie jeden anderen; legt eine ältere App den Tracker an, gilt dort noch die Uhrzeit. Test: `packages/core/test/database-ops.test.ts`. |
| Meilensteine am Projekt (22. 12. 2026) | additiv: optionales Feld `project.milestones` am Record `agentProject`, eine Liste aus `{ id, name, day, doneAt? }`. `day` ist der Kalendertag `YYYY-MM-DD` und steht im Record (nicht aus der Zeitzone des Geräts gerechnet, wie `day` beim Datum, BSD-578); `doneAt` in Unix-Millisekunden, fehlt bei offenen. Die Reihenfolge der Liste hat keine Bedeutung (gelesen wird nach `day`). Welche Aufgaben zu einem Meilenstein gehören, wird gerechnet: Fälligkeit der Zeile (ihr gespeicherter Tag, bei Zeiträumen `endDay`) nach dem vorigen Meilenstein und spätestens an seinem Tag. Tracker, Zeilen und Ansichten bekommen kein Feld. | Ältere Apps lassen das Feld stehen (ADR 0002) und zeigen keine Roadmap. Ohne Feld gibt es keine Meilensteine; nichts wird nachgetragen. Geschrieben wird nur der eine Projekt-Record, wenn der Mensch einen Meilenstein anlegt oder ändert; unbekannte Felder eines Eintrags und Einträge, die eine Version nicht versteht, bleiben dabei erhalten. Test: `packages/brain/test/domain-roadmap.test.ts` („ältere und neuere Stände“, Tagesgrenzen, Wert aus anderer Zeitzone). |
| Optionale Ergebnisprüfung (16. 12. 2026) | `project.autoReview` aktiviert für neue projektgebundene Delegationen eine werkzeugfreie Bewertung. `agentTask.goalReview` hält Phase, Eingabeschlüssel und ggf. Empfehlung. Die Eingabe wird aus Auftragsziel, Projektziel, Antworten und Ergebnissen desselben Projekts berechnet. | Fehlende Felder bedeuten manuell. Eine schon begonnene Prüfung wird nach einem Abbruch nicht erneut bezahlt. Ältere Runner kennen die Bewertung nicht und können die normale manuelle Prüfung anzeigen. Keine Migration. |
| Projektbudget (16. 12. 2026) | Optional am Lauf `budgetHold` mit `eur` und Ablauf `until` in Swift-Sekunden sowie `costByMonthEUR` nach Kalendermonat (YYYY-MM). Beträge ohne Monatsangabe zählen zum Startmonat. | Ältere Runner beachten Reservierungen nicht. Keine Migration. |
| Serverfreigaben (16. 12. 2026) | Der Lauf hält in `approval.server` und bei Bestätigung in `resume.server` dieselbe optionale Anforderungs-ID. Die Ausführung ist an das Journal des anfragenden Servers gebunden. | Zur Fortsetzung App und Server zusammen aktualisieren. Alte Anfragen ohne ID behalten den lokalen Pfad. |
| Einzelne Freigaben (31. 12. 2026) | `agentRun` kann in `approval.scope` und `resume.scope` die Frage (`id`), Lauf, Versuch, Agent, ggf. Projekt, Gespräch, Gerät und Konto sowie `effect` (Lesen, Ändern oder Außenwirkung) und `expiresAt` (Unix-Millisekunden, 24 Stunden ab Anfrage) festhalten. Werkzeug, Aufrufkennung und Eingaben bleiben in den bisherigen Feldern. `pendingEffect` hält die Aufrufkennung ab Beginn einer Außenwirkung bis zur bestätigten Antwort fest. | Keine Migration. Fragen ohne `scope` werden im bisherigen Journalformat geprüft. Neuere Server beziehen den Umfang in den vorhandenen Prüfwert ein. Bei offenem Ausgang bleibt die Wiederholung gesperrt. App und Server zusammen aktualisieren. Tests in `apps/server/test/approval-scope.test.ts`. |
| Gespräch mit dem Hauptagenten (28. 12. 2026) | Additiv: optionales Feld `conversation` am Lauf (heute nur `"main"`). Mit `kind: "chat"` ist der Lauf eine Nachricht des Nutzers samt Antwort, sonst ein Auftrag, der daneben läuft; `result` darf dort bis 20 000 Zeichen lang sein. | Keine Migration, nichts wird umgeschrieben. Ältere Apps zeigen die Mitschriften der Antworten als einzelne Chats, ein älterer Server beantwortet neue Nachrichten nicht: Server und Apps zusammen aktualisieren. Test: `packages/brain/test/conversation.test.ts`. |
| Der Hauptagent meldet sich (28. 12. 2026) | Additiv: am Zeitplan `checkIn` (`from`, `to` als volle Stunden in dessen Zeitzone, `seen` mit kurzen Kennungen dessen, was beim letzten Mal anstand; feste Kennung `CHECK_IN_ID`) und `conversation` (`"main"`: Das Ergebnis geht ins Gespräch); am Lauf `quiet` (nachgesehen, nichts gefunden) und die Rolle `watcher`; an einer Mitteilung das Ziel `{ type: "conversation", id: "main" }`. | Keine Migration, bestehende Routinen bleiben, wie sie sind. Ältere Apps und Server zeigen den Zeitplan als gewöhnliche Routine „Check-in“ und beachten Stunden und „nur bei Neuem“ nicht: Server und Apps zusammen aktualisieren. Test: `packages/brain/test/check-in.test.ts`. |
| Merken aus dem Gespräch (28. 12. 2026) | Additiv: optionales Feld `keepDecisions` (nur `true`) am Lauf einer Nachricht. Die Mitschrift bekommt danach dieselben Ereignisse `memorySuggestion` und `memoryDecision` wie ein Chat. | Keine Migration. Ohne das Feld (ältere Apps, ausgeschalteter Schalter) wird nichts gemerkt; ein älterer Server beachtet es nicht. Test: `packages/brain/test/conversation.test.ts`. |
| Antworten über einen Formular-Link (28. 12. 2026) | kein neues Feld: die Zeile trägt im vorhandenen `createdBy` die Gast-Kennung `g-form` (`formGuest`); Kennung der Zeile `derivedID("form-response", <Link>, <Schlüssel der Anfrage>)`. Die Links stehen in der Server-Tabelle `form_links`, nicht im Sync. | ältere Apps zeigen die Zeile wie jede andere, bei „Created by“ die Kennung |
| Meeting-Aufgaben (16. 12. 2026) | Optionales `objectLink.sourceSegmentID` aus Meeting, Abschnitt und normalisiertem Text verweist auf die Gesprächsstelle. Terminnotizen verwenden aus Ereignis-ID und Beginn abgeleitete IDs für Seite und Meeting. | Die Verknüpfung bleibt in älteren Versionen lesbar, der Sprung zur Stelle entfällt. Keine Kopie des Transkripts im Link. |
| Private Notiz je Person (12. 12. 2026) | additiv: neue Record-Art `personNote` unter „w“ (`props.note`: `v`, `personID`, `body`, optional `agents`), Kennung `derivedID("personNote", personID)`; der Name ist leer | ältere Apps lassen die Art unangetastet (ADR 0002); die Personen-Zeile ändert sich nicht |
| Eigene Personen-Datenbank (13. 12. 2026) | additiv: neue Record-Art `peopleSource` unter „w“ (`props.source`: `v`, `databaseID`, `columns` mit optionalen Spalten-IDs für `email`, `phone`, `company`, `title`, `linkedin`), feste Kennung `derivedID("peopleSource", "people")`; `databaseID: ""` = keine | ältere Apps lassen die Art unangetastet; die Zeilen der gewählten Datenbank ändern sich nicht |
| Verbindung von Hand (13. 12. 2026) | additiv: neue Record-Art `objectLink` unter „w“ (`props.link`: `v`, `a` und `b` als Objektverweis `{ type, id }`, optional `label`), Kennung `derivedID("objectLink", <beide IDs sortiert, mit „|“>)`, damit zwei Geräte dieselbe Verbindung nur einmal anlegen; Lösen löscht den Record | ältere Apps lassen die Art unangetastet (ADR 0002); die verbundenen Objekte ändern sich nicht |
| Entscheidungen über CRM-Vorschläge (2. 1. 2027, #727) | additiv: neue Record-Art `crmDecision` unter „w“ (`props.decision`: `v`, `state` `accepted`/`dismissed`/`noted`, offen erweiterbar, `key`). Je Vorschlag und Quelle ein Record mit zufälliger Kennung, erkannt an `key` = `derivedID("crm-decision-v1", <JSON des Gegenstands>, from)` mit `from` = `derivedID("crm-source-v1", <Art des Gegenstands>, <JSON aus Art und ID der Quelle>)`; bei Serienterminen zählt die ID der Serie (`<Serie>@<Beginn in ms>` oder `workspace:<Serie>@<Tag>`), im Verlauf statt des JSON der Quellenlink des Eintrags, Klammern darin als `%28` und `%29`. `from` selbst steht nur an Beziehung und Verlauf, zusammen mit `about`, damit sich `key` beim Zusammenführen neu rechnen lässt. An Person, Zuordnung und Deal fehlt es, und weil es die Art des Gegenstands enthält, hilft auch das einer Beziehung aus derselben Quelle nicht, eine Adresse zu raten. Ob eine vermutete Adresse entschieden wurde, lässt sich damit nur mit der ursprünglichen Kennung der Quelle prüfen, bei einem Gespräch also mit der Kennung seines Blocks. Entscheiden zwei Geräte zugleich, stehen zwei Records mit demselben `key` da. Am Deal stehen `target`, `field` und `sourceMs`. Eine Übernahme trägt `target` (Person, Beziehung oder Deal), `sourceMs`, `source` (`kind`, `id`) und am Deal `before`, `after` und `cell` (`id` der Spalte, `was`: gespeicherter Wert vorher oder `null`). Steht `was` wieder in der Spalte, etwa nach dem Undo eines anderen Geräts, oder gibt es die Spalte nicht mehr, gilt die Übernahme nicht mehr, weder in der Vorschau noch beim Schreiben, und der Vorschlag ist wieder offen. Hat ein Gerät das Feld vorher ohne Verbindung von Hand geändert, steht in seinem `was` ein anderer Wert als der, den das Undo des anderen Geräts zurückbringt. Dann gilt seine Übernahme weiter, obwohl ihr Wert weg ist. Die `id` der Quelle steht als `hash:<Prüfwert>` da (`derivedID("crm-evidence-v1", <Art>, <ID>)`), weil sie Text enthalten kann. Nur wenn sie ein Gespräch in diesem Workspace ist, steht die Kennung seines Blocks im Klartext. Eine unbekannte Art heißt `other`. `noted` gehört zu einem Verlaufseintrag mit Quelle: `about` (Record und Tag), `lineID` (Block der Zeile) und `wrote` (Prüfwert ihres ersten Texts). Weicht der Text des Blocks davon ab, hat ihn jemand umgeschrieben. Steht in einer Gruppe gleicher Quellen mehr als ein `key`, zählt jeder für sich. Beim Zusammenführen ändern sich `target`, `about` und `key`. Adresse, Kontaktname, Betreff und Text stehen nicht darin. Offene Vorschläge werden gerechnet und nicht gespeichert | ältere Apps lassen die Art unangetastet (ADR 0002), zeigen abgelehnte Vorschläge weiter und legen gelöschte Verlaufseinträge wieder an. Überschrift und Einträge im Verlauf bleiben gewöhnliche Blöcke |
| Chat-Verläufe: Fassungen, /compact, Anheften, Abzweigen (14. 12. 2026, nach Odysseus) | additiv: zwei neue Ereignisarten im Transkript – `answerVariants` (frühere Fassungen einer Antwort, `variants: [{ text, label?, model? }]`, `label?`) direkt nach der Nutzer-Nachricht und `compacted` (`summary`, `turns`, `at?`) als Marke, ab der das Modell nur die Zusammenfassung bekommt; optionale Felder `pinned` und `forkedFrom` in `props.chat` | ältere Apps lassen unbekannte Ereignisse im Transkript stehen und zeichnen sie nicht (sie schicken dann den ganzen Verlauf ans Modell); die Felder bleiben unangetastet; nichts wird umgeschrieben |
| Worauf sich eine Chat-Nachricht bezog (24. 12. 2026) | additiv: optionales Feld `about` (`key` wie `mail:<Kennung>` oder `page:<Record-ID>`, `label` als Text im Augenblick des Sendens) am Ereignis `userMessage` | ältere Apps lassen das Feld im Transkript stehen und zeigen es nicht; bestehende Nachrichten bekommen es nicht nachgetragen |
| KI-Spalte füllt neue Zeilen (14. 12. 2026) | additiv: optionales Feld `autofill` an der Property (`auto`, `instruction`, `since` als Swift-Zeit; nur TS-Stack, offen für weitere Felder). Gefüllt werden nur Zeilen, die ab `since` angelegt wurden; der Wert ist ein gewöhnlicher Zellwert | ältere Apps lassen das Feld stehen und füllen nichts; das Einschalten schreibt nur die eine Property, keine Zeile wird nachgefüllt oder umgeschrieben |
| Einzeln erlaubter Aufruf (22. 12. 2026) | additiv: optionales `run.grantedCall` (`name`, `arguments`) zwischen „Allow“ und Ausführung. Es wird beim Schreiben verbraucht und bei jedem Zustandswechsel gelöscht. | Ältere Apps und Server übergehen das Feld und lehnen außerhalb der Schreibziele weiter ab. |
| Sprachnotiz (22. 12. 2026) | additiv: optionales `meeting.voiceNote` (Ja/Nein) an der Aufnahme. Nach der Spracherkennung bekommen Aufnahme und Seite den Anfang des Gesagten als Titel, solange sie noch den von Based vergebenen tragen. | Ältere Apps erkennen Sprachnotizen weiter am Titel „Voice note …“; eine umbenannte steht dort unter Meetings. Bestehende Records bleiben unverändert. |
| Erstes Transkript einer Sprachnotiz (27. 12. 2026) | Keine neue Form. Schreibt ein Gerät das erste Transkript einer Aufnahme mit `meeting.voiceNote`, bekommen dessen `transcript`-Blöcke die Kennung `derivedID("voice-transcript-v1", meetingID, String(index))`. App und Server, die dieselbe Aufnahme gleichzeitig abschreiben, legen damit denselben Block an, der jüngere Stand gilt. Ist die Kennung schon vergeben oder gelöscht, und bei jedem späteren Transkript, bleibt es bei einer neuen zufälligen. | Bestehende Transkripte bleiben unverändert. Ältere Apps vergeben weiter zufällige Kennungen und lesen die neuen Blöcke wie bisher. Keine Migration. |
| Erwähnungen in Textzellen und Seitenkommentaren (22. 12. 2026) | Keine neue Form. Eine Textzelle mit „@“ speichert vorhandenen Rich Text: Läufe, der Titel als Text mit Link `based://<art>/<id>` (`m.link`); ohne Erwähnung bleibt der Wert der String. Ein Seitenkommentar behält seinen `body` als String mit `[Titel](based://<art>/<id>)`, wie der Kommentar an einer Aufgabe. Rückverweise sind abgeleitet (Link-Index, Beziehungs-Index). | Ältere Apps zeigen in der Zelle den Titel als Text und im Kommentar die Klartextform. Geschrieben wird nur die Zelle oder der Kommentar, den jemand ändert; keine Migration. |
| Zielseite einer Routine (22. 12. 2026) | additiv: optionales `targetPageID` am Record `agentSchedule`. Läufe dieser Routine dürfen an genau diese Seite ohne Rückfrage anhängen. Nur der Mensch setzt das Feld (Dialog der Routine), kein Werkzeug. | Ältere Apps und Server kennen das Feld nicht: dort fragt der Lauf wie bisher oder wird abgelehnt. Bestehende Routinen bleiben unverändert und ohne Zielseite. |
| Untergruppen in Tabellen (1. 1. 2027) | Keine neue Form. Eine gruppierte Tabelle liest und schreibt dasselbe optionale `swimlanePropertyID` der Ansicht wie das Board mit seinen Bahnen. Wer ein Board mit Bahnen in eine Tabelle umstellt, sieht dieselbe Aufteilung als Untergruppen. | Ältere Apps behalten das Feld und zeigen die Tabelle nur nach ihrer Gruppe. Keine Migration. |
| Unterzeilen in Tabellen (1. 1. 2027) | additiv: optionales `subItemsPropertyID` an der Ansicht, die Kennung der Relation auf dieselbe Datenbank, in der die Oberzeile steht. Die Verschachtelung selbst sind gewöhnliche Werte zweier gespiegelter Relationen („Parent item“ mit `limitOne`, „Sub-items“). Das Einschalten nutzt ein vorhandenes Paar oder legt es an, das Ausschalten nimmt nur das Feld weg. Angelegte Spalten tragen feste Kennungen, `derivedID("sub-items-v1", <Datenbank-ID>, "parent" oder "children", <n>)`, damit zwei Geräte dasselbe Paar anlegen. `n` beginnt bei 0 und steigt, wenn die Kennung noch an einer Spalte hängt oder eine Löschmarke trägt. Paare mit anderen Kennungen gelten weiter. Beide Spalten tragen das optionale `hideByDefault: true`: Eine Tabelle zeigt sie erst, wenn die Ansicht sie eigens einblendet. Verliert eine der beiden ihre Gegenseite (gelöscht oder auf eine andere Datenbank gerichtet), entfällt das Feld an der übrigen Spalte. Grenze: Eine ältere App kennt das Feld nicht. Ändert sie in einer anderen Tabelle derselben Datenbank eine Spalte, schreibt sie das Paar dort als `visible: true` in die Ansicht; danach ist es dort auch in der neuen App sichtbar, bis man es ausblendet. So schreibt das Einschalten nur die eine Ansicht. Grenze bei zwei Geräten: Undo des einen löscht das gemeinsame Paar auch beim anderen, und kennt nur eines eine Löschmarke, entstehen zwei Paare (Issue 959). | Ältere Apps behalten das unbekannte Feld und zeigen dieselben Zeilen ohne Einrückung, die Relationen als gewöhnliche Spalten. Keine Migration. |
| Eigene Vorlagen (28. 12. 2026) | additiv: neue Record-Art `pageTemplate` unter „w“; der Name steht als Text, `props.template` hält `v` (1), `description?`, `shape?` (offene Aufzählung für das Bild der Karte), `body` (die Kopie der Seite samt Unterseiten und Datenbanken als ein JSON-Text) und `assets?` (`{ asset, was }`, damit Dateien der Vorlage Verweise behalten und mit ins Archiv kommen). Die Vorlage ist ein Stand: spätere Änderungen an der Seite ändern sie nicht. Beim Anlegen bekommt jeder Record eine neue Kennung. Die Sammlung von Based liegt im Code (`template-gallery.ts`), nicht im Workspace. Weitergegeben wird eine Vorlage als `.based.zip` mit genau diesem Record; Personen und Verweise auf Seiten außerhalb bleiben draußen | ältere Apps lassen die Art unangetastet und zeigen sie nicht; keine vorhandene Seite wird geändert |
| Datei `based.sqlite` | Records als Zeilen, fest; Spalten und Indizes darüber sind abgeleitet (ADR 0017 B) | Index-Aufbau beim Start, keine Umstellung der Daten |
| Kompakte Records, Umschlag für Ende-zu-Ende (ADR 0017 C) | geplant vor Based Cloud – nach dem Grundsatz unten: beides lesen, Neues schreiben | bestehende Records bleiben, wie sie sind |
| Ort der Daten am Mac | OPFS im Datenbereich der App (`~/Library/WebKit/<Kennung>/`); natives SQLite geplant | Umzug der Datei, kein Formatwechsel |
| Sync-Protokoll | 2 (alt) bzw. 3 (Spalten als Records); 4 geplant | Server und App melden „Update nötig“ statt Daten zu mischen |
| Based-Archiv | Version 2, fest | – |
| Import-Kennungen (Notion-ID → Record-ID, Fingerabdruck) | fest; derselbe Notion-Export aktualisiert statt zu verdoppeln. Seit 26. 12. 2026 zusätzlich Merkfelder an Datenbanken und Ansichten (unten) | nicht ändern, sonst verdoppelt ein erneuter Import |

## Grundsatz: keine Datei wird als Ganzes umgeschrieben (Elija, 18. 11. 2026)

Ein Update darf nie alle Records eines Workspaces neu schreiben müssen. Daraus folgt für jede künftige Änderung:

1. **Beides lesen, Neues schreiben.** Eine neue Form eines Records (kompakter, mit Zusatzfeld, verschlüsselt) wird
   gelesen, sobald die App sie kennt; geschrieben wird sie nur für Records, die sich ohnehin ändern. Alte Records
   bleiben gültig – für immer, nicht für eine Übergangszeit.
2. **Bedeutung steht im Record, nicht im Gerät.** Was von Zeitzone, Sprache, Nutzer oder Einstellung des schreibenden
   Geräts abhängt, wird mitgeschrieben (Beispiel: `day` beim Datum). Sonst ließe es sich später nur durch Umschreiben
   retten.
3. **Abgeleitetes ist kein Format.** Spalten und Indizes der Datei (`parent`, `sk`, Suchindex, Link-Tabelle,
   Vektoren) werden aus den Records gebaut und dürfen jederzeit neu entstehen. Das ist ein Index-Aufbau, keine
   Umstellung der Daten (so macht es schon „Fast start“, ADR 0017 B1).
4. **Neue Record-Arten statt Umbau alter.** Wird etwas feiner (Workspace-Listen), kommt eine neue Art dazu; die alte
   Liste bleibt als Rückweg stehen, wie bei den Spalten (ADR 0014).

Was das für die geplanten Schritte heißt – sie sind so zu bauen, nicht als eine große Umstellung (ändert ADR 0017
„eine Formatumstellung statt mehrerer“):

| Geplant | So, dass nichts umgeschrieben wird |
|---|---|
| Kompakte Records (ADR 0017 C) | zweite Schreibform mit Kennzeichen je Zeile; der Leser kann beide; eine Spalte dafür lässt sich in SQLite ohne Umschreiben anhängen |
| Ende-zu-Ende-Verschlüsselung | betrifft den Weg zum Server und dessen Ablage, nicht die lokale Datei; der Server bekommt die Records beim nächsten Sync verschlüsselt |
| Bereich je Record (`scope`) für geordneten Pull und Agenten-Zugriff | ergibt sich aus der Eltern-Kette; wird berechnet und als Spalte geführt, nicht in jeden Record geschrieben |
| Zugriffsstufe für Agenten (Private / Balanced / Open) | Feld an Workspace, Teamspace oder Seite; additiv |
| Erinnerungen der Agenten | gewöhnliche Records (Datenbank); Vektoren sind abgeleitet und werden nie synchronisiert |
| Chat-Verläufe als Ereignisse | in der Beta entstehen keine (AI ist aus); das Ereignis-Format kommt, bevor AI eingeschaltet wird |
| Sprecher im Transkript | Zusatzfeld je Abschnitt; ohne Feld gilt „unbekannt“ |
| Natives SQLite am Mac | dieselbe Datei an einem anderen Ort; einmal kopieren, nicht umschreiben |
| Konten und Teilen | `"me"` behält seine Bedeutung (unten); neue Schreiber tragen ihre Kennung |

## Festgelegt: `"me"` (BSD-579)

`createdBy`, `updatedBy`, Personen-Werte und Personen-Erwähnungen tragen heute `"me"`. Das heißt ab jetzt verbindlich:
**der Besitzer dieses Workspaces.** Solange es keine Konten gibt, ist das der eine Mensch am Gerät. Mit dem ersten
Konto schreibt die App einmal `workspace.ownerID`; jeder Leser setzt `"me"` damit gleich. Andere Menschen und Agenten
schreiben von Anfang an ihre eigene Kennung (`u-…`, `g-…`, `a-…`, BSD-522). Kein Record muss dafür je geändert werden.
Voraussetzung, die deshalb gilt: Vor Konten darf kein zweiter Mensch als `"me"` in denselben Workspace schreiben
(Gäste schreiben als Gast).

## Festgelegt: Datum ohne Uhrzeit (BSD-578)

Bisher war ein Datum ohne Uhrzeit nur ein Zeitpunkt: Mitternacht in der Zeitzone des schreibenden Geräts.
„18. November“ aus Wien ist `2026-11-17T23:00Z` und stand auf einem UTC-Server oder in New York als 17. November
(nachgemessen am 18. 11.). Jetzt trägt der Wert zusätzlich den Tag: `day: "2026-11-18"`, bei Bereichen `endDay`.

- Geschrieben wird `day` überall, wo ein Datum entsteht: beim Lesen von Text (`parseDate`, alle Importe, Notion-API)
  und bei jeder eigenen Änderung im Store (`withCalendarDays`). Was von einem anderen Gerät kommt, behält dessen Tag.
- Gelesen wird über `resolveDate`: Datenbank-Abfragen (Filter, Sortierung, Kalender, Timeline, Formeln) und die
  Anzeige nehmen den Tag. `start` bleibt für ältere Stände und als Sortierwert.
- Der Import-Fingerabdruck rechnet ohne `day`; ein erneuter Notion-Import erkennt Unverändertes weiter.
- Werte ohne `day` (vor dieser Änderung entstanden) bleiben, wie sie sind, und bekommen den Tag, wenn sie das nächste
  Mal geändert werden. Niemand schreibt sie in einem Durchgang um.
- Noch offen (Verhalten, kein Format): Datumsauswahl in der Zelle und Datums-Erwähnungen im Editor lesen noch `start`
  direkt. Auf dem Gerät, das geschrieben hat, ist das dasselbe; in einer anderen Zeitzone zeigt die Auswahl bis dahin
  den Nachbartag, die Zelle den richtigen.
- Die Suite läuft in UTC. Den Zeitzonen-Fall prüft `calendar-day.test.ts` in eigenen Prozessen (Wien, UTC, New York,
  Tokio, Auckland).

## Was die Beta garantieren kann

- Inhalt geht nicht verloren: Datei-Migrationen laufen mit Sicherung, vor jedem Update entsteht ein Archiv, jede
  Beta-Datei bleibt als Testfall im Repo.
- Kein Update schreibt den Workspace als Ganzes um (Grundsatz oben). Neue Formen kommen dazu und werden gelesen;
  alte Records bleiben gültig.
- Was sich noch ändern darf: abgeleitete Indizes in der Datei und ihr Ort am Mac.

## Zuordnung der Kalender zu Konten (31.12.2026)

`GET /calendar/v1/events` liefert je Kalender optional `account`, die bereits in `GET /calendar/v1/accounts` sichtbare Kennung.
Beide Antworten sind dem Besitzer vorbehalten. Ältere Apps ignorieren das Feld. Fehlt es bei mehreren Konten, ordnet die
App die Kalender keinem einzelnen Konto zu. Keine Dateiänderung und keine neuen Workspace-Records.

## Workspace-Kalender und Inbox-Übertragungen (16.12.2026)

- Ein `calendarEvent` ist ein synchronisierter Record mit Formatversion 1. `startMs` und `endMs` sind Unix-Millisekunden mit exklusivem Ende. Der Datensatz enthält Titel, Ort, Ganztagsmerkmal, eine Revision und optional `taskID` für eine Aufgabenzeile. Den offenen Editor gegen die inzwischen geladene Revision prüfen. Gleichzeitige Änderungen zweier noch getrennter Geräte führt der Abgleich je Feld und je Tag zusammen (`docs/sync-protocol.md`).
- Optional enthält der Termin Notizen (`notes`), einen HTTP- oder HTTPS-Link (`url`), die IANA-Zeitzone (`zone`) und die Verfügbarkeit (`free`). Nur `free: true` gibt den Zeitraum für Buchungen frei. Bei neuen ganztägigen Terminen bestimmen `day` und `endDay` die Kalendertage in der jeweiligen Anzeigezone. Das Ende ist exklusiv. Ältere Einträge behalten ihre gespeicherten Zeiten bis zur nächsten Bearbeitung.
- Eigene Erinnerung (23. 12. 2026): optional trägt der Termin `remind`, ganze Minuten vor dem Beginn (0 bis 40 320), `-1` heißt keine Erinnerung. Fehlt das Feld, gilt die Einstellung des Geräts (`based.calendar.remind`, steht nicht im Workspace). Das Feld wird nur geschrieben, wenn jemand im Termin eine eigene Zeit wählt; „Default“ nimmt es wieder weg. Bestehende Termine werden nicht umgeschrieben, ältere Apps lassen das Feld stehen und erinnern nach ihrer Geräte-Einstellung. Ein bearbeiteter Einzeltermin einer Serie (`exceptions`) kann seinen eigenen Wert tragen. Verbundene Kalender (CalDAV) bekommen das Feld nicht.
- Herkunft (26. 12. 2026): optional trägt der Termin `outside: true`, wenn ihn jemand anderes geschrieben hat (Buchung über einen Link, importierte Kalenderdatei). Das Feld entsteht nur beim Anlegen und bleibt beim Bearbeiten stehen. Agenten behandeln solche Termine als fremden Text. Bestehende Termine werden nicht umgeschrieben: ältere Buchungen erkennt Based am Titel („… · Name (Adresse)“), ältere Importe gelten weiter als eigene. Ältere Apps lassen das Feld stehen.
- Eine Serie bleibt ein Record. `recurrence.frequency` ist `daily`, `weekly`, `monthly` oder `yearly`. Das Intervall beträgt 1 bis 999. Für Wochenserien kann `weekdays` mehrere Wochentage enthalten (Sonntag = 0, Wochenbeginn Montag). `until` schließt den letzten lokalen Kalendertag ein. Serien behalten ihre lokale Startzeit beim Wechsel der Sommerzeit. Monate ohne passenden Tag werden übersprungen.
- In `exceptions` verweist das ursprüngliche Startdatum im Format `YYYY-MM-DD` auf den bearbeiteten Einzeltermin oder auf `null` bei einer Absage. Ein verschobener Einzeltermin behält diese Kennung. Änderungen benötigen die aktuelle Revision und einen Geltungsbereich (`occurrence` oder `series`). Eine neue Regel darf bearbeitete Einzelfälle nicht verwerfen. Ältere Clients verstehen nur den Ausgangstermin und sollten Serien nicht bearbeiten.
- Die Kalenderwahl zur Anzeige gehört dem Gerät. Ausgeblendete Ereignisse zählen bei der Verfügbarkeitsplanung weiterhin. Beim ICS-Export der sichtbaren Woche bleiben interne Referenzen, Teilnehmer und Alarme im Arbeitsbereich.
- Ein Capture erzeugt eine Seite und einen `notification`-Record mit `kind=capture`. Deren IDs leiten sich aus Quelle und Transfer-ID ab. Das wiederholte Zustellen eines bereits gespeicherten Transfers erzeugt keine zweite Seite. Die Datei liegt im Asset-Speicher. Die Seite und `captureFile` verweisen auf ihren Hash. Text und Bildbeschriftungen sind unabhängig vom Modell nutzbar.
- `captureSuggestion` ist ein Vorschlag. `captureFiling` meldet den Stand einer automatischen Kopie mit `pending`, `copied` oder `failed`. Die Freigabe des konkreten Zielordners sowie die Regeln und Wiederholungen verwaltet der Server. Ein synchronisierter Vorschlag allein gestattet keine Kopie.
- Ältere Tabs können die Sperre für den schreibenden Store halten. Der neue Client verlangt für Kalenderänderungen, Importe und Eingang eine Antwort des passenden Typs. Ohne Antwortwert bleibt der Vorgang offen. Vor einem Versionswechsel Arbeit sichern und alle offenen Based-Fenster derselben Adresse schließen.

### 31.12.2026 · Bestätigung einer Watch-Notiz

Nach der dauerhaften Ablage im iPhone-Eingang sendet WatchConnectivity eine zusätzliche Nachricht
`{kind: "based.watch.queued.v1", id: <UUID>}` an die Uhr. Eine Wiederholung nutzt dieselbe UUID.
Ältere iPhone-Apps senden keine Bestätigung. Die neue Watch-App behält dann ihre Kopie und erlaubt nach
drei automatischen Versuchen weiterhin den manuellen Versand. Der iPhone-Eingang bleibt bis zur dauerhaften
Speicherung im Workspace erhalten. Übertragungsformat der Datei, Ausgangsindex, Workspace und Record-IDs bleiben
unverändert.

Bei der vorübergehenden Inbox-Vorschau auf der Uhr bedeutet `status: "preview"` einen lokal gespeicherten,
noch nicht vollständig abgeglichenen Stand ohne mögliche Entscheidung. `status: "sync"` meldet, dass wegen des
Abgleichs keine Entscheidung gespeichert wurde. Frühere Watch-Apps behandeln beide Werte wie andere unbekannte
Antworten und verweisen auf das iPhone.

### Calendar routine ownership

An optional `serverCalendar: true` flag inside `agentSchedule.trigger` opts a `calendar.event` routine
into server detection of synced Based events. Absent means device detection. The corresponding server-created
run carries the same flag inside `trigger` so a local runner leaves it to the server. Event keys and run IDs
keep their existing format. Existing records are unchanged. Update both server and apps before switching this on.

### 17.12.2026 · Zuweisungen an Agenten

Am bestehenden `agentRun` sind `modelRef` (Anbieter/Modell für Fortsetzung und erneuten Versuch, unabhängig vom Anzeigenamen `model`) sowie `durationMs` (Dauer des letzten Ausführungsversuchs in Millisekunden) und `retryCount` (Anzahl manueller Wiederholungen, fehlt anfangs und zählt dann als 0) optional. Das optionale `fromPersonField: true` unterscheidet die Zuweisung über ein Personenfeld vom direkten Befehl ohne Eintrag im Feld. Neue Feldzuweisungen erhalten die ID `derivedID("task-assignment", rowID, assignee)`. Vorhandene Läufe behalten ihre Kennung und werden zuerst über Zeile und Zuständigen erkannt. Server-Leases verwenden `server:<UUID>`, der bisherige Wert `server` bleibt gültig. Neue Fehlerberichte beginnen mit `derivedID("task-failure", runID, String(retryCount ?? 0))`, der Erfolgsblock behält seine Kennung. Liegt auf dieser bereits ein älterer Fehlerbericht, erhält die neue Antwort `derivedID("task-recovery", runID)`. Die optionale `declinedApprovalID` bindet eine Ablehnung an die konkrete Serverfrage. Keine Dateiumstellung.

### 17.12.2026 · Auslöser und Kosten von Routinen

`agentSchedule.schedule.timeZone` ist eine optionale IANA-Zone. Ein alter Zeitplan ohne Zone behält die Ortszeit des ausführenden Geräts, bis der Benutzer die Zeit oder Zone ändert. `budgetEUR` ist optional und begrenzt die Kosten je Lauf. Fehlt es, gilt `perTaskEUR` oder dessen Standard 0,50 €. Der neue Auslöser `capture.received` bezieht sich auf die Seite des Eingangsbelegs. Der Zeitplanlauf kann im vorhandenen `trigger` die ursprüngliche Fälligkeit `dueAt` in Swift-Sekunden und die Zahl weiterer nachgeholter Termine `missed` sowie den abgedeckten Zeitraum bis `coveredThrough` (Swift-Sekunden) enthalten. Tages- und Monatstermine werden bis 366 gezählt, darüber steht 366 für mindestens 366. Kein Umschreiben alter Datensätze.

Neue serverseitige SQLite-Tabelle `server_routine_pending` für noch nicht entschiedene Ereignisse während der Ruhezeit. Der Start legt sie mit `CREATE TABLE IF NOT EXISTS` an. Sie enthält je Auslöser Schlüssel, Typ, Routine, Ziel, Zeitpunkt und bei Zeilenänderungen den vorherigen Vergleichswert. Nach der Entscheidung und Speicherung des Laufs entfällt der Eintrag. Kein neuer Sync-Datensatz und kein Versionswechsel.

Seit dem 22.12.2026 hält auch die App solche Ereignisse, im `meta`-Wert `routines.pending` der lokalen Datei (JSON, Schlüssel und Felder wie in der Servertabelle, fehlt ohne Wartendes). Er gehört dem Gerät, geht nicht in den Sync, und ältere Versionen lesen ihn nicht.

Die ebenfalls automatisch angelegte Tabelle `server_routine_calendar` hält pro aktiver Server-Kalenderroutine die letzte Prüfung in Millisekunden fest. Nach einem Ausfall hat ein bereits begonnener Termin eine Ausfallmeldung mit `trigger.missedMeeting: true`. Diese Meldung startet keine nachträgliche Vorbereitung.

### 17.12.2026 · GitHub-Aufträge

`githubIssue.closeRequestedFor?: number` ist die bei Abschluss der Aufgabe bestätigte GitHub-Änderungszeit in Millisekunden. Das Feld dient zur Zuordnung einer ausstehenden Rückmeldung. Ein synchronisierter Wert allein erteilt keine Schreibberechtigung. `githubIssue.sequence?: number` unterscheidet Änderungen mit gleicher GitHub-Sekunde, ohne Angabe gilt 0. `githubIssue.deliveries?: string[]` enthält bis zu 32 Kennungen für Wiederholungen in derselben Sekunde. Alte Aufträge ohne dieses Feld bleiben lesbar. Der Lauf verweist über das bestehende `taskID` auf den Auftrag. Keine Dateimigration.

### 17.12.2026 · Ideenablage

Ein Hinweis der Art `capture` kann `captureIdea` mit `status` (waiting, running, failed oder filed), `reason?`, `runID?` und `pageID?` tragen. Die vorhandene Ziel-ID des Hinweises bezeichnet weiterhin das Original. `captureIdea.pageID` bezeichnet nur die Seite mit der Ausarbeitung. Am Lauf sind optional `captureIdea.receiptID`, `sourceID` und nach Erfolg `pageID` gespeichert. Die IDs für Original und Eingang bleiben unverändert, als weitere Quelle ist `mcp` möglich. Eine serverseitige Freigabe wird nie aus diesen Feldern abgeleitet. Keine Dateimigration.

### 17.12.2026 · Herkunft einer Erinnerung

Neue über `remember` gespeicherte Zeilen in Memories tragen optional `props.memoryAgentID` als Zeichenkette.
Die leere Zeichenkette bezeichnet einen gemeinsamen Eintrag. Fehlt die Eigenschaft, bleibt die bisherige
Zuordnung aus der Zeile „Saved by“ für die Anzeige erhalten. Der automatische Laufkontext übernimmt nur
Einträge mit gespeicherter Agentenkennung. Bestehende Zeilen werden nicht umgeschrieben.

Seit 26.12.2026 trägt eine Zeile, die eine verbundene KI-App über MCP speichert, optional `props.memoryApp`: der Name der
App aus ihrer Anmeldung am Server, nie aus dem Aufruf. Der Eintrag bleibt gemeinsam (`memoryAgentID` leer). Ohne das Feld
ist die App unbekannt; ältere Apps lassen es stehen. Nichts wird nachgetragen.

### 28.12.2026 · Ein Gedächtnis für Chat und Agenten

- Die Spalte „Type“ in Memories kennt zusätzlich `Decision`. In einer vorhandenen Datenbank entsteht die Option
  erst mit der ersten Entscheidung. Ältere Apps zeigen sie als gewöhnliche Auswahl.
- `props.memoryOrigin: "user"` (optional) an einer Zeile in Memories heißt: eigene Worte des Nutzers oder von ihm
  bestätigt. Nur solche Zeilen gelten in Chats und Läufen als Entscheidung. Hat ein Agent die Zeile angelegt oder
  geändert (`origin` „ai“ oder „mixed“), zählt sie nicht mehr dazu. Fehlt das Feld (Zeilen von vorher), gilt als eigen,
  was weder `memoryAgentID` noch eine Zeile „Learned from“ trägt. Nichts wird nachgetragen.
- Eine neue Entscheidung setzt die alte auf den vorhandenen Status „Superseded“; Undo setzt ihn zurück auf „Active“.
- `run.decisions?: { id, title, tool }[]` (höchstens 12) nennt die Entscheidungen, auf die sich ein Lauf berufen hat.
- Im Transkript kennt `memorySuggestion.suggestion` zusätzlich `replaces`, `quote` und `clear`, `memoryDecision` die Felder
  `auto` und `replacedID` und den Wert `decision: "undone"`. Ältere Apps zeigen für „undone“ „Not saved“.
- Aus gewöhnlichen Seiten werden keine Tatsachen mehr gelernt. Früher Gelerntes („Learned from“) bleibt lesbar und lässt
  sich in den Einstellungen gesammelt entfernen. Das Feld `pages` im Lesestand des Geräts (localStorage) entfällt.

### 17.12.2026 · Herkunft gespeicherter Aufgabenaufträge

Ein durch `delegateTask` angelegter Lauf kann in `props.run.orderSource` die Kennungen unter `blocks` für Titel und Notizblöcke der neuen Aufgabenzeile enthalten. Bei einer bereits bestehenden Zeile bezeichnet `start` stattdessen den Anfang des vom Nutzer ergänzten Auftrags in `instructions` in UTF-16-Codeeinheiten ab null. Die Angaben sind optional. Ohne eindeutige Herkunft erzeugt der Index keine Verweise aus dem zusammengesetzten Agentenauftrag. Die Änderung schreibt keine Altbestände um. Verweise aus Kommentaren, Hauptagentenaufträgen und eigenen Chatbeiträgen bleiben abgeleitet.

Neue automatisch erzeugte Eingaben des `AgentRunner` enthalten im offenen Ereignis `userMessage` optional `agentPrompt: true`. So bleiben sie auch nach Entfernen des Laufs als automatisch erzeugt erkennbar. Ohne Markierung schließt der Index die über einen gespeicherten Agentenlauf identifizierbaren Protokolle aus.

### 17.12.2026 · Mailfaden als Quelle und Freigaben aus HTTP-MCP

`objectLink` erlaubt zusätzlich den Endpunkt `{type:"mail",id:"mail:…"}`. Nur der Server legt den Verweis
nach Prüfung von Konto und Faden an. Zwei Verbindungen zeigen auf Aufgabe und Lauf. Die Zuordnung zu den
Kennungen von Konto und Faden bleibt in der serverlokalen Tabelle `server_mail_sources`. Beim Nachschlagen
prüft der Server beide Verbindungen und den vorhandenen Faden. Der Verweis enthält keinen Nachrichtentext.

Seit 29.12.2026 sendet der Maildialog bei `POST /mail/v1/task` optional `?taskSet=` mit. Der Prüfwert
steht für die undurchsichtige Quellenkennung und die sortierten Kennungen der bereits verknüpften Aufgaben,
auch der erledigten. Bei abweichendem Stand meldet der Server 409, ohne eine Aufgabe anzulegen.
Ältere Server ignorieren den Parameter. Bei älteren Apps fehlt er und damit die Prüfung über Geräte hinweg.
Keine neuen Records, Felder oder Tabellen.

Bei `agentRun` der Art `request` aus HTTP-MCP kann das vorhandene optionale `approval.server` beziehungsweise
`resume.server` die Kennung des Laufs im Serverjournal tragen. Freigabe reiht die Entscheidung zur einmaligen
Ausführung am Server ein. Alte Datensätze bleiben unverändert.

### 18.12.2026 · Lokale Rechte und Wiederanlauf

Das optionale Serververzeichnis `mcp_commands` enthält pro MCP-Gerät eine Liste der zugelassenen Befehle. Ein fehlender Eintrag behält das bisherige Verhalten. Eine leere Liste sperrt alle Befehle. Es werden keine Token gespeichert.

Im lokalen Mailcache ergänzen `mail_routine_pending` und `mail_triage` die Zustellung. Ein Lauf kann `trigger.mailAccountID`, `trigger.mailTriage` und `mailTaskID` tragen. Seit dem 25.12.2026 enthält `mail_routine_pending.fire` zusätzlich `mail` (Betreff, Absender, Anfang), damit die Zuordnung vor dem Start erneut geprüft wird; Einträge ohne das Feld prüfen nur die Art des Auslösers. Die Kennung neuer Mailereignisse bezieht sich auf Konto und Message-ID. Bestehende Läufe, Seiten und Importkennungen bleiben unverändert.

Seit dem 26.12.2026 gibt es dort drei weitere Tabellen: `mail_moving` (laufendes Verschieben), `mail_arrivals` (neue Mail vor dem Einordnen) und `mail_sent_copies` (verschlüsselte Kopien, die noch nach „Gesendet“ müssen). Sie sind im Normalfall leer; ältere Server lassen sie unbeachtet.

### 18.12.2026 · Sprachideen

Das optionale Feld `notification.captureIdea.stage` unterscheidet `synced` und `transcribed`. Vor der Serverbestätigung fehlt es. Das Transkript verwendet die vorhandenen Segmente der ursprünglichen Aufnahme. Die Zielseite verlinkt das Original. Die neue lokale Tabelle `server_capture_voice` speichert das optionale Sprachziel der Ideenregel. Ohne Eintrag wird keine Audiodatei automatisch transkribiert.

Der Zeitstempel `server_capture_voice.since` erlaubt Änderungen der Sprachregel, während wartende Textideen ihre Freigabe behalten. Das lokale IndexedDB-Verzeichnis `based-idea-outbox` hält bereits abgeschickte Ideen bis zur Bestätigung des dauerhaften Arbeitsbereichs, gebunden an den lokalen Geräteknoten. Wiederholungen verwenden dieselbe Erfassungskennung. Es werden keine Änderungen an bestehenden Workspace-Dateien benötigt.

### Schutz vor doppelten Aufträgen und Eingangsbelege (18.12.2026)

`agentRun.props.run` kann `writeTracking: true` und `writeAttempt: string` enthalten. Der Name des zuletzt begonnenen Schreibwerkzeugs bleibt nach fehlender Empfangsbestätigung erhalten. Keine Argumente im Marker. Ältere Läufe mit Chat und ohne Nachweis nicht automatisch wiederholen. `notification.props.notification.runID` verweist optional auf den ursprünglichen Lauf. Bei einem neuen Versuch kommt der Zähler zur Herleitung der Meldungskennung hinzu. Unveränderte Kennungen für den ersten Versuch. Keine Migration.

`agentRun.props.run` kann außerdem `retryAt: number` (Swift-Sekunden, frühester Beginn des nächsten Versuchs, nur solange `status` „queued“ ist) und `autoRetries: number` (automatische Versuche seit dem letzten Start von Hand) enthalten. Ältere Versionen kennen `retryAt` nicht und beginnen den Lauf sofort, das ist unschädlich. Keine Migration.

`agentRun.props.run` und `agentPlan.props.plan` können `foreign: true` tragen (26. 12. 2026): der Lauf hat Text gelesen, den andere geschrieben haben, oder stammt von so einem Lauf. Agenten fragen dann vor Webabrufen und neuen Routinen. Das Feld wird nur gesetzt, nie zurückgenommen. Fehlt es, gilt wie bisher, was der Lauf selbst liest. Ältere Versionen lassen es stehen. Keine Migration.

`agentRun.props.run.via` (28. 12. 2026, optional, offene Aufzählung, heute nur `"mail"`): eine Nachricht im Gespräch mit dem Hauptagenten kam nicht aus der App. Nur für die Anzeige. Ältere Versionen lassen das Feld stehen. Die Adresse selbst und welche Mail schon übergeben wurde, stehen im Mail-Zwischenspeicher des Servers (`mail_meta`, `mail_to_agent`), nicht im Workspace. Keine Migration.

### Schreibziele von Agenten (18.12.2026)

`agentProfile.props.agent.writeScope` ist optional. Form `{pages: string[], databases: {id: string, resultPropertyID?: string}[]}`. Kennungen sind exakt und vererben sich nicht auf Unterseiten. Ohne Eintrag bleibt die Ergebnisrückgabe für zugewiesene Tracker-Aufgaben bestehen. Zwei leere Listen erteilen keine Schreibziele. Nur ein leeres Textfeld der zugewiesenen Zeile darf die Antwort aufnehmen. Der Ergebnisblock verwendet die vorhandene Autorentabelle aus BSD-522. Keine Umschreibung alter Einträge.

### Seitenkommentare · 18.12.2026

Optionaler Blocktyp `pageComment` unter `w` mit `props.pageComment = {v:1,pageID,author:"owner"|"user"|"link",name,body}`. Neue Kennung pro Kommentar. Kein Umschreiben bestehender Seiten oder Aufgabenkommentare. Gäste lesen und schreiben nur über die authentifizierte Freigaberoute nach aktueller Seitenberechtigung. Keine Erwähnungsauswertung. Das optionale Feld `threadID` verweist bei Antworten auf den Startkommentar derselben Seite. Bestehende Kommentare ohne dieses Feld sind eigenständige Gesprächsanfänge. Seit 22. 12. 2026 entsteht für Kommentare anderer Menschen eine Benachrichtigung der Art `comment` (offene Aufzählung, `actor.kind` `person`); ältere Apps zeigen sie als „Update“. Weitere optionale Felder seit 22. 12. 2026: `authorID` (Mitglied, das geschrieben hat; fehlt es, darf nur der Besitzer löschen), `editedAt` (Swift-Sekunden) und am Startkommentar `resolvedAt`/`resolvedBy` für ein erledigtes Gespräch. Löschen entfernt den Record, beim Startkommentar samt Antworten. Ältere Apps zeigen den neuen Text und erledigte Gespräche als offen. Das Feld `editedAt` gibt es ebenso an `taskComment`. Ebenfalls optional und nur am Startkommentar: `anchor = {blockID, quote, start}` für einen Kommentar an einer Textstelle (Block, Wortlaut bis 1.000 UTF-16-Einheiten, Anfang im Blocktext beim Schreiben). Der Seitentext trägt keine Marke. Der Editor sucht beim Anzeigen das Vorkommen, das `start` am nächsten ist, ab 12 Zeichen auch in anderen Blöcken der Seite (geteilt oder zusammengeführt). Ist der Wortlaut weg, bleibt das Gespräch mit seinem Zitat stehen. Ältere Apps zeigen es als Kommentar zur ganzen Seite.

Seit 01.01.2027 optional: `source = {from:"notion", id, discussionID}` an Kommentaren aus dem Notion-Import (`from` ist eine offene Aufzählung). Die Kennung des Records ist `derivedID("notion-comment", <Notion-Kommentar>)`, `author` ist `"link"`, `name` und Zeitpunkt sind die aus Notion. Apps, die `source` kennen, melden solche Kommentare nicht. Ältere Apps kennen das Feld nicht: Sie lassen es stehen, zeigen den Kommentar als gewöhnlichen Gastkommentar und können dafür eine Benachrichtigung anlegen. Keine Migration.

### Hybridimport · ursprüngliche Formelwerte

Das optionale Zusatzfeld `notionFormulaValues` am importierten Zeilenblock ordnet der stabilen Based-Eigenschaftskennung das damalige Ergebnisobjekt von Notion zu. Es ist eine Momentaufnahme für den Vergleich. Die Auswertung einer lebenden Formel bleibt unverändert. Nur neu importierte und ohnehin aktualisierte Zeilen erhalten das Feld. Bestehende Kennungen und Fingerabdrücke bleiben kompatibel.

### Hybridimport · Herkunftsseite der Blöcke

Optionales Zusatzfeld `notionPage`: die Kennung der Seite, auf der der Import einen Block eingesetzt hat. Zuerst nur am Block
einer verknüpften Datenbank, seit 26.12.2026 an jedem Block, den der Hybridimport aus dem Inhalt einer Seite schreibt. Es
ändert sich nicht, wenn jemand den Block verschiebt, und zählt nicht zum Fingerabdruck. Der nächste Import erkennt daran, ob
Based oder Notion einen Block auf eine andere Seite verschoben hat; in Based verschobene bleiben stehen. Blöcke ohne das Feld
(frühere Importe) bleiben gültig, nichts wird nachgetragen. Die Zeiten importierter Blöcke (`createdAt`, `updatedAt`) sind wie
bisher die aus Notion, bei Blöcken aus dem HTML-Export die der Seite; für die Synchronisierung zählt allein der Stempel.

### Erneuter Import · Merkfelder an Datenbanken und Ansichten (26.12.2026)

Vier optionale Zusatzfelder, geschrieben von `commitImport` (HTML, Markdown mit Notion-Kennungen, API, Hybrid) nur an Records,
die der Import ohnehin schreibt. Keine Migration, keine geänderten Kennungen, kein vorhandenes Feld ändert seine Bedeutung.
Code: `packages/core/src/interop/reimport-merge.ts`, Tests: `packages/core/test/reimport-local-changes.test.ts`,
`packages/core/test/notion-templates.test.ts`.

| Feld | an | Inhalt |
|---|---|---|
| `importedSchema` | Datenbank (bei Spalten als Records: am Kern) | Titel, Beschreibung, Sperre und `properties`, wie die Quelle sie beim letzten Import nannte; in Based gelöschte Spalten bleiben darin stehen, auch wenn die Quelle sie gerade nicht nennt. Ebenso bleiben Spalten gemerkt, die der Export ausblendet; als Typ steht der, den der Import gewählt hat |
| `importFingerprint` | Ansicht | Hash ihres Inhalts nach dem Import, ohne Zeiten, Stempel und `sortKey` (gleicher Name wie am Block, eigene Berechnung) |
| `importViews` | Block der Datenbank | `ids`: `viewIDs` der Quelle; `sortKeys`: Ansicht → Sortierschlüssel der Quelle, auch für Widgets und für in Based gelöschte Ansichten |
| `importSource` | Zeile mit abgeleiteter Kennung | Notion-ID ihrer Seite, wenn erst ein späterer Export die Seite mitbrachte. Die Zeile behält ihre Kennung; der nächste Import findet sie über dieses Feld auch nach einer Umbenennung (GitHub #622) |
| `importSource` | Datenbank (bei Spalten als Records: am Kern) | Kennung, unter der der Export sie führt, wenn sie in Based unter einer früheren steht. Der nächste Import erkennt sie daran, auch wenn sich Name, Platz und Zeilen geändert haben (GitHub #622) |
| `importSourceGuess` (seit 02.01.2027) | Datenbank (bei Spalten als Records: am Kern) | Statt `importSource`, wenn nur Titel, Spalten und Zeilen für die Zuordnung sprachen. Der nächste Import erkennt sie daran wieder, legt dort aber nie eine Zeile in den Papierkorb. Ältere Apps lassen das Feld unangetastet (GitHub #622) |
| `importedTemplates` (seit 01.01.2027) | Datenbank (bei Spalten als Records: am Kern) | `ids`: je importierte Vorlagen, auch in Based gelöschte; `default`: Standardvorlage der Quelle, `null` = keine, fehlt = nicht festzustellen |

- **Geänderte Zeile, anderer Spaltentyp:** Rät der Import den Typ einer CSV-Spalte neu (aus einer Auswahl wird Text), bekommt auch
  eine in Based geänderte Zeile einen neuen `importFingerprint`: den ihrer Quellzeile im neuen Typ. Ihre Werte bleiben, sie gilt
  weiter als geändert, und der nächste Import erkennt sie (GitHub #622).
- **Aus der Quelle verschwundene Seite oder Datenbank:** Sie bleibt stehen, auch unverändert, und der Bericht nennt sie. Bis
  01.01.2027 kam eine Seite in den Papierkorb; eine Tabelle in einer Seite wurde gelöscht, und ihre Zeilen blieben ohne Ort
  zurück (GitHub #622). Eine Zeile kommt nur in den Papierkorb, wenn die Datenbank über ihre Notion-ID feststeht, der Export
  deren vollständige Liste beweist und sie dort fehlt ([Regeln](notion-import.md#erneuter-export-import-zip-markdown-und-html)).
- **Based gewinnt:** Weicht ein Feld einer Spalte vom gemerkten Stand ab, bleibt es (Name, Typ, Formel, Relation, Optionen
  einzeln); die übrigen Felder folgen der Quelle. Eine geänderte Ansicht bleibt als Ganzes, ein Dashboard auch dann, wenn eines
  seiner Widgets geändert ist. Eigene Spalten, Optionen und Ansichten bleiben, gelöschte kommen nicht zurück, die eigene
  Reihenfolge bleibt. `nextUniqueID` sinkt nie.
- **Vorlagen** sind Zeilen mit `props.isTemplate`, ihre Kennung ist die Seite in Notion. `defaultTemplateID` folgt der Quelle nur,
  solange sie dem gemerkten `default` entspricht. Nennt die Quelle keine Vorlagen (nicht lesbar, HTML, Markdown), bleiben Vorlagen,
  Standard und Merkfeld. Eine fehlende Vorlage wird nie entfernt. Kopien (Zeile aus Vorlage, Duplikat) tragen keine Import-Merkfelder.
- **Verschwundenes geht nur unverändert** und nur, wenn keine in Based geänderte Zeile und keine eigene Ansicht es braucht.
- **Records ohne die Felder** (frühere Importe, oder eine App hat sie fallen lassen): Spalten und Ansichten, die nur Based
  kennt, bleiben, bei Unterschieden gilt die Fassung in Based. Einzige Ausnahme ist der Typ einer Spalte: er folgt der Quelle,
  solange in der Datenbank keine Zeile geändert ist und keine eigene Zeile dort einen Wert hat. Beide Zahlen stehen in
  `keptLocalChanges` und `keptLocalAdditions` und als Warnung im Bericht.
- Der Fingerabdruck des Datenbank-Blocks rechnet mit `importViews.ids` statt mit der gemischten `viewIDs`. Ältere Apps rechnen
  mit der gemischten Liste, halten einen Block mit eigenen Ansichten also wie bisher für geändert.
- Ältere Apps lassen die Felder stehen. Importiert eine ältere App erneut, gilt dort das alte Verhalten (Eigenes geht verloren).
- `importedSchema` enthält auch Namen von Spalten, die jemand in Based inzwischen gelöscht hat. Gäste
  bekommen es deshalb nicht: Der Server nimmt es zusammen mit den übrigen Merkfeldern des Imports (`IMPORT_MARK_KEYS` in
  `packages/core/src/interop/import-marks.ts`) aus Pull, Snapshot und Push-Antwort heraus. Ändert ein Gast den Record, setzt der
  Server seine eigenen Merkfelder wieder ein. `importPending` geht weiter mit, danach sperrt die Oberfläche die Seite. Was ein
  Gerät schon früher bekam, bleibt dort, bis sich der Record wieder ändert.

### Hybridimport · `notionEdited` kann fehlen

`notionEdited` (Bearbeitungsstand der Seite in Notion beim letzten Einlesen) war schon immer optional. Konnte der Import einen
Teil der Seite nicht lesen, lässt er das Feld weg: Der nächste volle Lauf vergleicht dann nicht, sondern liest die Seite neu.
Bedeutung und Form ändern sich nicht, bestehende Seiten werden nicht angefasst.

### Feldabgleich in der Library · 21.12.2026

Optionales Zusatzfeld `relation.rowMatch` an einer einseitigen Relation. `{v: 1, sourceID, targetID, mode: "exact" | "domain"}` verbindet zwei stabile Eigenschaftskennungen. Die Zieldatenbank bleibt `relation.databaseID`. Treffer und Index werden beim Lesen berechnet. Es gibt keinen neuen Zellwert, keinen zusätzlichen Dateityp und keine Änderung bestehender Zeilen. Eine gespeicherte manuelle Verknüpfung hat Vorrang. Clients ohne die Funktion zeigen nur die manuellen Verknüpfungen. Bei fehlenden Feldern oder unbekannter Regelversion entfällt der berechnete Treffer.

### Agentengeräte und Peer-Sync · 21.12.2026

Ein konfigurierter Server mit Modell meldet seine frei gewählte Gerätekennung und die letzte Meldung in einem optionalen Record `agentDevice` unter `w`, Feld `props.device` mit `v: 1`, `deviceID` und `seenAt` in Unix-Millisekunden. Das ist eine Anzeige für den Besitzer. Anmeldedaten und Berechtigungen gehören nicht in diesen Record.

Bei expliziter Gerätewahl liegen die Daten von `agentRun` in `props.deviceRun` und von `agentSchedule` in `props.deviceSchedule`. Beide tragen die Gerätekennung als `deviceID`. Ältere Runner sehen deshalb keinen gewöhnlichen Auftrag, den sie ohne Bindung starten könnten. Ohne Gerätewahl bleiben die bisherigen Felder `props.run` und `props.schedule` unverändert. Ein Wechsel ändert nur die bearbeitete Routine. Angelegte Läufe behalten ihre Gerätekennung. Zuweisungen aus dem Dialog schreiben den Zuständigen bei Gerätebindung nur an den Lauf, damit ein älterer Runner den Auftrag nicht nochmals aus dem Personenfeld erzeugt.

Für eine optionale Projektgruppe enthält `agentProject` in `deviceGroup` eine Liste `devices` und optional die Kennung `tool` eines lokalen Coding-Agenten. Neue Gruppenaufträge benutzen ebenfalls `props.deviceRun`. Bis zur Zuteilung fehlt `deviceID`, sodass ältere Runner diesen Auftrag ignorieren. `placement` hält die gewählte Gruppe und den Grund der Entscheidung fest. Das Zielgerät meldet über `placement.waiting` optional ein aktuelles Hindernis und entfernt den Hinweis, sobald die Prüfung gelingt. Nur der Koordinator ergänzt die Gerätekennung. `agentDevice.checks` enthält vorübergehend für wartende Aufträge die Kennungen von Lauf und Projekt, den Prüfzeitpunkt in Unix-Millisekunden, die Bestätigungen für Projekt, Ordner und Werkzeug sowie die Zahl freier Plätze. Lokale Pfade und Werkzeuglisten werden in diesen Meldungen nicht übertragen. Bestehende Records brauchen keine Migration.

Der verschlüsselte Peer-Sync speichert seine lokalen Fortschrittsmarken in bestehenden Metaeinträgen mit dem Präfix `peer.v1.`. Keine Änderung am Dateiformat oder an vorhandenen Workspace-Daten.

Die optionale Python-Bibliothek liegt lokal unter `<db>.python/programs.sqlite` oder im gewählten privaten Verzeichnis. Sie enthält Namen, Quelltext und Revisionskennung. Die verschlüsselten Replay-Dateien und ihr Schlüssel liegen außerhalb der Workspace-Datei. Die normalen Aufträge und Chatverläufe können weiterhin Werkzeugargumente und Antworten enthalten. Siehe [Agentenausführung](architecture/device-runtime.md).

### 22.12.2026 · Kennungen früherer Server-Starts

Neue serverseitige SQLite-Tabelle `server_run_owners` (`id`, `started`), angelegt mit `CREATE TABLE IF NOT EXISTS`. Sie hält die Lease-Kennungen der Starts dieses Servers aus den letzten 24 Stunden, damit ein Neustart die Läufe eines abgestürzten Vorgängers sofort übernimmt (`apps/server/src/run-owners.ts`). Sie gehört dem Server, geht nicht in den Sync und kann jederzeit gelöscht werden; dann warten solche Läufe wie früher auf den Ablauf ihrer Lease. Kein neuer Record, kein neues Feld, kein Versionswechsel.

### Verlauf des Servers und Mail-Entwürfe · 22.12.2026

Die Server-Datenbank hat eine zusätzliche Tabelle `server_boots(n, id, start_seq)`, eine Zeile je Start. Auf Geräten kommen die Metaeinträge `sync.v2.history` (`{boot, seq}`) und `sync.v2.pushAll` (Änderungsnummer) dazu. Fehlen sie, gilt das bisherige Verhalten. Records und Dateiversion bleiben unverändert.

Seit 28.12.2026 kommt auf Geräten `sync.v2.goneOnServer` dazu (`{roots, keys, open?}`, Listen von Schlüsseln): eigene Änderungen in etwas, das der Server vor über 90 Tagen gelöscht hat, bis der Nutzer sich entscheidet (docs/sync-protocol.md, „Deleted while a device was away“). Der Eintrag fehlt sonst. Ältere Versionen lesen ihn nicht; die Einträge bleiben dann auf dem Gerät und gehen erst hinaus, wenn sie wieder geändert werden. Records und Dateiversion bleiben unverändert.

Seit 26.12.2026 kommen ebenso `sync.v2.pushAllLate` (Änderungsnummer) und `sync.v2.filesOwed` (`1`) dazu, beide nur nach einem bestätigten Serverwechsel und nur, bis alles beim neuen Server ist (docs/sync-protocol.md). Ältere Versionen lesen sie nicht.

Angefangene Mails liegen nur auf dem Gerät in der IndexedDB `based-mail-drafts` (Tabellen `drafts` und `files`), getrennt nach Serveradresse. Sie gehören nicht zum Workspace und werden nicht synchronisiert.

### GitHub an der Aufgabe · 22.12.2026 (Abnahme Runde 2)

Nur additiv, keine Migration, bestehende Records bleiben, wie sie sind.

- `agentTask.githubIssue.labels?: string[]` (höchstens 20 Namen) und `githubIssue.pulls?: {number, title, state, checks?, updatedAt}[]` (höchstens 10). `state` ist eine offene Aufzählung (`open`, `draft`, `merged`, `closed`), `checks` ebenso (`passing`, `failing`, `running`); Unbekanntes wird als Text gezeigt. `updatedAt` in Unix-Millisekunden. Fehlen die Felder, gibt es keine Labels bzw. Pull Requests.
- Im Aufgaben-Tracker entstehen bei Bedarf zwei gewöhnliche Eigenschaften: „Labels“ (`multiSelect`, Optionen nach Label-Namen) und „Pull request“ (`text`, Rich-Text mit Link). Sie werden über Typ und Namen gefunden, nicht über eine feste Kennung; wer sie umbenennt, bekommt beim nächsten Wert eine neue. Geschrieben wird nur an Zeilen, deren Wert sich geändert hat.
- Ein Kommentar von GitHub ist ein gewöhnlicher `taskComment` mit `author: "github:<login>"` (offene Schreibweise des bestehenden Feldes) und der Kennung `derivedID("github-comment", rowID, String(commentID))`; die Erstellzeit des Records ist die Zeit bei GitHub, der Text ist auf 4.000 Zeichen gekürzt. Ältere Apps zeigen ihn als Kommentar mit unbekanntem Verfasser. Er wird nie als Erwähnung ausgewertet.
- Zugangsdaten stehen nicht im Workspace: Token, Webhook-Geheimnis und Zuordnung liegen in `<db>.github.json` (Token und Geheimnis verschlüsselt) und `<db>.github.key` neben der Server-Datenbank. Beide Dateien gehören dem Server, gehen nicht in den Sync und können gelöscht werden; dann gelten wieder die Umgebungsvariablen.

### Sprachnotizen: fester Ort, Server-Transkript, Zwischenstand der Aufnahme · 22.12.2026

Neue Sprachnotizen (Eingang, Handy, Uhr) werden Unterseiten der Seite „Voice notes“. Ihre Kennung ist abgeleitet
(`derivedID("voice-notes-home-v1")`), damit zwei Geräte ohne Absprache dieselbe Seite anlegen; sie entsteht mit der
ersten Sprachnotiz. Ist die Seite gelöscht, landen neue Notizen wie bisher oben in der Seitenleiste. Bestehende Notizen
werden nicht verschoben, kein Record ändert seine Form, Kennungen der Erfassung (`capture-page-v1`, `capture-inbox-v1`)
bleiben.

Der Server transkribiert Sprachnotizen jetzt auch ohne Ideenregel (berichtigt den Satz vom 18.12. „Ohne Eintrag wird
keine Audiodatei automatisch transkribiert“): jede Notiz mit `meeting.voiceNote`, genau einer Spur `upload` und ohne
Transkript, deren Datei am Server liegt. Geschrieben werden die vorhandenen Transkript-Segmente; ein vorhandenes
Transkript bleibt immer stehen. Die neue lokale Tabelle `server_voice_transcripts` (asset, tries, state) merkt sich
Versuche, höchstens drei je Datei. Beim Start bekommen schon transkribierte Notizen, die noch den von Based vergebenen
Titel tragen („Watch recording.m4a“, „Voice note — …“), ihren Titel aus dem Transkript; nur diese Blöcke werden
geschrieben.

Das lokale IndexedDB-Verzeichnis `based-recording-journal-v1` hält die Stücke einer laufenden Aufnahme, gebunden an den
Geräteknoten, bis die Notiz im Workspace steht oder verworfen wurde. Es gehört nicht zum Workspace und nicht zum Sync.
Seit dem Abend des 22.12. gilt das auch für Meetings: je Spur ein Eintrag mit optionalem `meeting` (Seite, Block, Spur,
Beginn). Der nächste Start legt sie als gewöhnliche Spuren in `meeting.tracks`; `meeting.error` trägt dann den Hinweis, bis
wohin die Aufnahme reicht. Kein Record ändert seine Form. Den Eintrag löscht erst die gespeicherte Spur.
Systemton der Mac-App über 15 Minuten besteht aus mehreren Spuren `system` mit fortlaufendem `offset` neben einer Spur
`microphone`. Mehrere Spuren gab es schon (weiter aufnehmen); ältere Versionen spielen an der Naht nur das Mikrofon weiter.

### 22.12.2026 · Papierkorb eines Gastes

Neue serverseitige SQLite-Tabelle `share_trashed` (`id`, `who`, `at`), angelegt mit `CREATE TABLE IF NOT EXISTS` neben `share_moves` und `share_deleted`. Sie hält fest, welcher Gast (`link:<Link-ID>` oder `user:<Nutzer-ID>`) eine Seite in den Papierkorb gelegt hat und mit welchem `trashedAt`; der Eintrag gilt nur, solange der Record genau dieses `trashedAt` trägt. Sie gehört dem Server und geht nicht in den Sync. Ohne Eintrag (ältere Datei, gelöschte Tabelle) gilt das bisherige Verhalten: Gelöschtes verschwindet beim Gast. `GET /share/v1/me` nennt zusätzlich `ownTrash: true`; fehlt das Feld (älterer Server, Swift-Server), zeigt die Gast-Ansicht keinen Papierkorb. Kein neuer Record, kein neues Feld an Records, kein Versionswechsel.

### 27.12.2026 · Beitritt eines Gastes wiederholen

Neue serverseitige SQLite-Tabelle `share_joins` (`user`, `link`, `attempt`, `at`), angelegt mit `CREATE TABLE IF NOT EXISTS` neben `share_trashed`. Eine Zeile steht dort höchstens, bis der Gast seinen Link zum ersten Mal benutzt, und gilt fünf Minuten; `attempt` ist der SHA-256 einer Zufallskennung. Sie gehört dem Server und geht nicht in den Sync. Ohne Zeile (ältere Datei, gelöschte Tabelle) gilt das bisherige Verhalten: eine angenommene Einladung ist benutzt. Ältere Server beachten die Tabelle nicht. `share.v1` bleibt unverändert, kein neues Feld an Records.

### Regeln für alle Agenten · 24.12.2026

Neuer Record `agentPolicy` mit fester ID `00000000-0000-4000-8000-0000000c0a17` unter `w`, Feld `props.policy`:
`{ v: 1, askBeforeChanges?, groups?, rules?, updatedAt }` (`docs/server.md`, „Regeln für alle Agenten“). Er entsteht erst,
wenn der Besitzer Regeln setzt. Verbindlich ist die Tabelle `agent_policy` des Servers, der Record ist ihr Abbild. Ältere
Apps und Server behalten ihn, wenden ihn aber nicht an. Keine Migration.

Seit 01.01.2027 kann `policy.execution` die optionalen Listen `providers` (Anbieterkennungen) und `models`
(exakte Referenzen einschließlich Anbieter und gegebenenfalls Denkstufe) sowie `monthlyBudgetEUR` für die
gemeinsame Reservierung aller Agentenläufe enthalten. Beide Listen gelten zugleich. Eine leere Liste sperrt alle,
eine fehlende schränkt nicht ein. Beim Speichern über die Serverroute bewahrt ein fehlendes `execution` die bisherigen
Grenzen, `execution: {}` hebt sie auf. Ältere Ausführungsgeräte setzen diese Grenzen nicht durch.

### 24.12.2026 · Datenbank zählt nicht auf Home

`props.format.hideOnHome` (optional, `true`) am Block einer Datenbank: ihre Zeilen stehen nicht unter „Overdue“,
„Today“ und „No date“ auf Home und nicht im Überblick der Agenten (`dueItems`, `openTasks`). Fehlt das Feld, zählt die
Datenbank wie bisher. Geschrieben wird es nur, wenn jemand „Show on Home“ im Menü der Datenbank abschaltet; beim
Einschalten wird es wieder entfernt. Ältere Versionen lassen das Feld stehen und zeigen die Zeilen weiter.

### 24.12.2026 · Läufe als Datenbank

Die Läufe der Agenten stehen zusätzlich als gewöhnliche Datenbank „Runs“ im Workspace (`ensureWorkspaceRuns`, feste Kennungen
`00000000-0000-4000-8000-0000A6E5xxxx` für Block, Datenbank, Eigenschaften, Optionen und Ansichten, damit zwei Geräte dieselben
Records anlegen; `props.tracker: "runs"` am Block). Sie entsteht erst, wenn jemand Agents → Runs öffnet oder ein Lauf sich auf
diesem Gerät ändert; kein Update legt sie für einen bestehenden Workspace von selbst an oder schreibt ihn um. Der Record
`agentRun` bleibt unverändert und bleibt die Quelle: die Zeile ist ein Abbild (Status, Agent, Summary, Started, Minutes, Cost,
Source, Follows, bei Aufgabenläufen die später angelegte Relation „Task“), geschrieben nur dort, wo sich der Lauf lokal ändert
(Herkunft „local“), und nur die Werte, die sich geändert haben. Zeile eines Laufs: `derivedID("run-row", runID)`, neues
optionales Feld `props.runID` an der Zeile. Das Ergebnis eines fertigen Laufs wird einmal je Versuch als Blöcke in die Zeilenseite
geschrieben (erster Block `derivedID("run-row-result", runID, retryCount)`, jeder weitere mit seiner Stelle dahinter, z. B. „2.1“,
damit zwei Geräte ohne Verbindung dieselben Blöcke anlegen; genannte Seiten sind Erwähnungen ohne Titel); was jemand danach auf der Seite ändert, bleibt.
Der zuletzt geschriebene Versuch steht als neues optionales Feld `props.runResult` (Zahl) an der Zeile, damit ein gekürztes
Ergebnis nicht noch einmal angehängt wird. Eine endgültig gelöschte Zeile (Tombstone) entsteht nicht neu, die endgültig
gelöschte Datenbank erst wieder beim Öffnen des Reiters „Runs“. Zeilen der Datenbank „Runs“ lösen keine Routine aus. Ein älterer Server wüsste
das nicht: die App legt Zeilen erst an, wenn der verbundene Server `sync.runs` meldet (docs/sync-protocol.md).
Seit 26.12.2026: hat ein Lauf eine Seite angelegt und sonst nur etwas angekündigt, steht in der Zeile nur die Erwähnung dieser Seite (keine neuen
Felder; ältere Zeilen bleiben, wie sie sind, und die Oberfläche liest die Seite aus dem Verlauf des Laufs).
Beim ersten Öffnen werden höchstens die 300 neuesten Läufe nachgetragen. Eine Zeile im Papierkorb wird nicht wieder angelegt,
eine Datenbank im Papierkorb nicht gefüllt. Ältere Versionen sehen eine normale Datenbank mit normalen Zeilen; `tracker: "runs"`
und `runID` kennen sie nicht und lassen sie stehen. Die Notizen am Ergebnis (nie gespeichert, nur im Fenster) entfallen. Kein
Feld ändert seine Bedeutung, kein Versionswechsel, keine Migration.

### 26.12.2026 · Notion-Verknüpfungen

An explicit Notion link uses the existing object mention format with type `notion` and the canonical Notion UUID. No content cache or Notion credentials are added to the record. The local object with the same ID and type `page` is a different target. Explicit Connected relations use the existing `objectLink` record with type `notion` and ID `notion:<canonical UUID>` so a local and an external target never share a link key. The preview, title and access state of a relation are not stored.

### 26.12.2026 · Ausgangsstände für das Zusammenführen

Ändert ein Gerät einen Block, den der Server schon hat, steht der Stand von vorher im `meta`-Wert `sync.base.<Block-ID>`
der lokalen Datei: eine Liste `[{ at, data, open? }]`, zuerst der gemeinsame Stand vor der eigenen Änderung (`at: 0`),
dann bis zu sieben hinausgeschickte mit dem Zeitpunkt (ms), vor dem kein anderes Gerät sie haben konnte. `open: true`
steht an einem Push, auf den noch keine Antwort kam: Ob der Server diesen Stand hat, ist offen. Daraus führt der
Abgleich zwei gleichzeitige Änderungen zusammen (`docs/sync-protocol.md`); danach ist der Stand des Servers der einzige
Eintrag. Ein hier neu angelegter Block hat keinen Stand vorher; bis zum ersten Push steht dort nur die leere Liste `[]`.
Texte, die bei Echtzeit-Text über Yjs hinausgingen, kommen ebenso dazu: bestätigt als gemeinsamer Stand, sonst mit
`open: true`. `data` hat dann keinen `stamp`, ebenso wenn der Stand vorher aus dem
Y.Doc abgeleitet war: Er benennt keine Fassung des Servers. Kommt der Block von außen neu, entfällt der Eintrag; ohne
Server entsteht keiner. Ab 200 Einträgen vergisst das Gerät, was seit 24 Stunden hinausgeschickt und seither unberührt
ist. Er gehört dem Gerät und geht nicht in den Sync; nur die Stempel daraus nennt der Push in `seen`. Er darf verloren
gehen: Fehlt er (Datei einer älteren Version, noch nicht hinausgeschickte Änderung von vor dem Update), gilt wie bisher
der spätere Stand. Ältere Versionen lesen ihn nicht. Hat danach eine ältere Version in dieselbe Datei geschrieben, kann
ein Eintrag veraltet sein: Es wird dann gegen einen älteren gemeinsamen Stand zusammengeführt. Kein Record und keine
Tabelle ändert sich, keine Migration.

### 27.12.2026 · Tags, Teamspaces und Favoriten von zwei Geräten bleiben beide

Dieselben Ausgangsstände entstehen jetzt auch für Spalten, Datenbanken und den Workspace-Record, unter
`sync.base.property:<ID>`, `sync.base.database:<ID>` und `sync.base.workspace:workspace` (Blöcke bleiben unter ihrer
bloßen ID). Damit führt der Abgleich `options`, die Spalten einer Datenbank, `teamspaces` und `favorites` nach Kennung
zusammen, statt den ganzen Record zu ersetzen (Regeln: `docs/sync-protocol.md`). Kein Record, kein Feld und keine
Tabelle ändert sich, in keinem der beiden Datenformate; vorhandene Dateien werden nicht umgeschrieben. Eine ältere
Version lässt die neuen Einträge ungelesen stehen, und bei ihr gilt weiter der spätere Stand. Eine Änderung von vor dem
Update hat keinen Ausgangsstand: Auch für sie gilt der spätere Stand.

### 27.12.2026 · Zellen mit mehreren Einträgen und Terminserien von zwei Geräten

Tags, Personen, Dateien und Relationen in einer Zelle führt der Abgleich jetzt je Eintrag zusammen, einen `calendarEvent`
je Feld und `exceptions` je Tag (Regeln: `docs/sync-protocol.md`). Kein Record, kein Feld und keine Tabelle ändert sich,
in keinem der beiden Datenformate. Ein zusammengeführter Termin bekommt eine `revision`, die aus den beiden Revisionen
abgeleitet ist (`derivedID("calendarEvent", …)`), damit alle Geräte dieselbe schreiben. Neu ist nur der `meta`-Wert
`sync.v2.relationsWaiting` der lokalen Datei (Zeile → [Zeitpunkt ms, Zahl der Angleichungen], höchstens 500): Zeilen,
deren zweite Relationsseite noch verglichen wird. Er gehört dem Gerät, geht nicht in den Sync und darf verloren gehen;
ältere Versionen lesen ihn nicht. Vorhandene Zellen werden nicht umgeschrieben, auch keine, deren beide Seiten schon
vorher nicht übereinstimmten; erst wenn zwei Geräte eine davon zugleich ändern.

### 27.12.2026 · Ausgangsstände nach dem Zurückspielen des Servers

Ein Eintrag in `sync.base.*` der lokalen Datei kann zusätzlich `before: true` tragen: Er stammt aus der Zeit, bevor
derselbe Server aus einer Sicherung zurückkam. Bisher wurden alle Ausgangsstände dabei vergessen. Das Feld gehört dem
Gerät und geht nicht in den Sync. Eine ältere Version liest es nicht und behandelt den Eintrag wie einen gewöhnlichen
Ausgangsstand. Kein Record und keine Tabelle ändert sich, keine Migration.

### 28.12.2026 · Seiten, deren Text noch unterwegs ist

Kommt auf einem neuen Gerät die Gliederung vor dem Rest, steht bis zum Ende dieses Abgleichs `sync.v2.arriving` im `meta`
der lokalen Datei: `{ seq, at }`, der Stand des Change-Logs und die Uhrzeit (ms) zu Beginn. Daran erkennt das Gerät auch
nach einem Neustart, welche leere Seite nur noch keinen Text hat. Der Wert gehört dem Gerät und geht nicht in den Sync;
ältere Versionen lesen ihn nicht. Kein Record und keine Tabelle ändert sich, keine Migration.

Seit dem 01.01.2027 steht er auch ohne vorgezogene Gliederung da, sobald ein Abgleich in mehreren Teilen kommt. Neu ist
daneben `sync.v2.arrived.<Nummer>`: `{ of, wait?, done? }`. `of` ist der Wert von `sync.v2.arriving`, `wait` nennt Seiten und
Zeilen, die in diesem Abgleich neu und ohne Text ankamen, `done` solche, deren Text da ist oder die gelöscht wurden. Jede
Änderung an der Liste ist ein eigener Wert, geschrieben in derselben Transaktion wie die Records. Nur diese Seiten warten auf
Text. Am Ende des Abgleichs entfallen alle Werte, auch solche, die eine ältere Version liegen ließ. Ältere Versionen lesen
sie nicht. Was eine ältere Version angewendet hat, steht nicht darin: Diese Seiten sehen leer aus, bis ihr Text kommt.

### 02.01.2027 · Neuester Stempel aller Löschungen

Der `meta`-Wert `clock.deletions` der lokalen Datei hält fest, bis wohin das Change-Log nach Löschungen durchgesehen ist
und welcher Stempel dort der neueste war: `{ seq, stamp? }`. Der Start liest dann nur neuere Einträge. Der Wert ist aus
`changes` abgeleitet, gehört der Datei und geht nicht in den Sync. Fehlt er, ist er unlesbar oder passt er nicht zum Log,
sucht der Start von vorn. Ältere Versionen lesen ihn nicht. Kein Record und keine Tabelle ändert sich, keine Migration.

### Benannte Abo-Konten · 26.12.2026

Die optionale Kennung `account` in der Coding-Sitzung bezeichnet ein lokales Konto. Ohne Kennung gelten die bisherigen Ordner. Namen und Verbindungszustand stehen nur in der privaten Datei `~/.based-agent-accounts/accounts.json` (v1), die erst bei Änderungen entsteht. Die Anmeldung bleibt im jeweiligen Programm. Weder Workspace-Datei noch Exportformat ändern sich.

Das von Elijá am 26.12. freigegebene optionale Feld `account` steht neben `model` in den lokalen Chat-Einstellungen und auf dem Agenten. Beim Zuweisen übernimmt der Lauf die Kennung. `model` und `modelRef` behalten das bisherige Format einschließlich Denkstufe. Ohne Feld gilt die bisherige Anmeldung. Ältere Apps lesen die Modellwahl unverändert und kennen nur das ursprüngliche Konto. Die Kennung ist eine servergebundene UUID ohne Namen, Pfad oder Anmeldedaten. Es werden keine Records umgeschrieben.

### Eigene Dienste · 28.12.2026

Verbindungen (`mcpConnection`) bekommen zwei optionale Felder: `service` (`mcp`, `api` oder `program`) und `computer` (Name
des Rechners, wenn der Dienst nur über ihn läuft). Sie stehen nur an Diensten, die unter „Your own service“ entstanden
sind; vorhandene Records ändern sich nicht. Ein Programm steht mit `transport: "stdio"`, `command` und `args` im Record.
Schlüssel, Passwörter und Variablen stehen nie darin. Ältere Apps erreichen Dienste mit Adresse weiter über den
Based-Server und zeigen Programme als „Not available here“.

`<db>.connections.json` bleibt bei `v: 1`: Einträge in `connections` haben zusätzlich `own` (Art, Zahl der Aktionen, Art
der Anmeldung, Freigabe für das eigene Netz, nur Lesen, Rechner) und am Mac `bridgeKey` (versiegelt); `auth` kennt neu
`own`, `program` und `bridge`. Ein älterer Server kann diese Einträge nicht bedienen, löscht sie aber nicht.

## Bildnachrichten in Agentenläufen

`agentRun.props.run.pictureCount` und `userMessage.pictureCount` sind optionale Zahlen. Die Bilder liegen bis zum Start des zugehörigen Laufs nur im Arbeitsspeicher des ausführenden Servers. Nach einem Neustart ohne Bilder schlägt die Anfrage fehl. Ein neuer Versuch erfordert erneutes Senden mit den Bildern. Alte Einträge bleiben unverändert. Die Bildroute setzt einen aktualisierten Server voraus.

### Fristentscheidungen und Nachfassen · 31.12.2026

Erst nach einer bestätigten Aktion entsteht für die Aufgabe ein eigener Block vom Typ `agentCommitment` unter `w`
mit der Kennung `derivedID("agentCommitment", taskRowID)`. In `props.commitment` stehen `v: 1`, die `taskRowID`
und `decisions`. Eine Entscheidung hält den vorherigen und den gewählten Kalendertag (`before`, `after` als
`YYYY-MM-DD`), Zeitpunkt, Auswahl und abgeleitete Kennungen der Frage und Belege fest. Das optionale `follow`
enthält Beginn und Fälligkeit in Unix-Millisekunden, Zustand und abgeleitete Kennungen der Antwortkanäle und,
soweit bekannt, von Kontakt oder Mailverlauf, Projekt und Zeitraum. Beide können mit `runID` auf die Bestätigung verweisen.
Absender, Kontonamen und Nachrichtentexte werden hier nicht gespeichert. Ältere Clients können die Aufgabe
weiter nutzen. Unbekannte Versionen oder Zustände werden nicht überschrieben. Das Lesen verändert keine
bestehenden Aufgaben, Erinnerungen oder Dateien. Es gibt keine neue Tabelle und keine Migration.

Seit 01.01.2027 kann `follow.confirmations` frühere Wartefristen enthalten. Jeder Eintrag hält
Beginn und Fälligkeit der bisherigen Frist (`sinceMs`, `dueMs`), den manuell bestätigten Versandzeitpunkt
(`sentMs`, jeweils Unix-Millisekunden) und optional die `runID` der Bestätigung fest. Erst die Bestätigung
schreibt den Eintrag und setzt die nächste Frist auf derselben Aufgabe. Ohne Feld gibt es keine erfasste
Versandbestätigung. Entwürfe und Nachrichtentexte werden hier nicht gespeichert.

Das optionale Feld `follow.discardedAtDueMs` merkt die Fälligkeit der Erinnerung, deren Entwurf ausdrücklich
verworfen wurde. Ein Zeitwert in Unix-Millisekunden unterdrückt nur den Vorschlag dieser Frist. Die Erinnerung
bleibt aktiv. Verschieben oder bestätigter Versand entfernt die Markierung. Ohne Feld gilt der bisherige
Ablauf. Ältere Clients können den Entwurf erneut vorschlagen, aber keinen Versand dadurch bestätigen.

### Lesestand des Tagesbriefings · 31.12.2026

Ein erfolgreicher Hauptgesprächs- oder Check-in-Lauf kann im vorhandenen Run-Record ein optionales
`briefing` tragen. `atMs` ist der Lesezeitpunkt in Unix-Millisekunden. `cursors` enthält je `source`
und `account` den letzten Abruf (`fetchedMs`), den letzten sichtbaren Stand (`shownMs`) und bei Lücken
den frühesten offenen Zeitpunkt (`gapFromMs`). `seen` und optional `unshown` sind abgeleitete Kennungen
von gelesenen beziehungsweise noch nicht gezeigten Versionen. `attention` und optional `answered`
speichern abgeleitete Kennungen für offene Entscheidungen und erkannte Antworten. Die optionalen
`choices` ordnen Aufgaben-IDs und Entscheidungsschlüssel für die nächste Antwort einander zu.
Sie erteilen keine Freigabe. Die Quelltexte der Nachrichten und Kontonamen werden nicht in den
Lesestand kopiert. Ein stiller Lauf ändert den letzten gezeigten Stand nicht. Fehlt der Lesestand,
kann der nächste Abruf mit einem überlappenden Tagesfenster beginnen. Es gibt keine Migration.
Der kontrollierte Ablauf steht in `apps/server/test/main-agent-days.test.ts`.

## Warteschlange und Wiederaufnahme

Am `agentRun` sind `paused` (Boolean), `priority` (`high`, `normal`, `low`) und `queueRevision` (ganze Zahl) optional.
Fehlende Angaben bedeuten aktiv, normale Priorität und Revision `0`. Jede Änderung von Pause oder Priorität erhöht
die Revision. Der ausführende Server übernimmt Einstellungen nur für den passenden Versuch mit neuerer Revision.
Freigaben, Transkript, Modell, Kosten und Lease bleiben dabei erhalten. Eine sichere Fortsetzung nutzt die bestehende
`chatID` und ergänzt den Verlauf ab dem letzten gespeicherten Stand. Das optionale Feld `incomplete: true` eines
`notice`-Ereignisses markiert den Abbruch am Antwort- oder Schrittlimit. Vorhandene Hinweise bleiben lesbar.

`agentTask.props.task.planRetry` ist optional. `until` bezeichnet den nächsten Planversuch in Swift-Sekunden,
`tries` zählt die bisherigen Wartezeiten wegen Überlast oder Kontingent. Ohne Feld gilt keine Wartezeit.

Der Server legt bei der ersten Geräteübernahme lokal `server_run_claims` an (`CREATE TABLE IF NOT EXISTS`).
`step` (Primärschlüssel) und `holder` sind Hashwerte, `until` ist der Ablauf in Unix-Millisekunden.
`approved` markiert Schritte mit Freigabe. Beim nächsten Zugriff entfallen abgelaufene gewöhnliche Zusagen.
Der Nachweis einer vergebenen Freigabe bleibt über deren Ablauf hinaus erhalten. Die Tabelle nimmt nicht am
Abgleich teil. Bestehende Records und die Version der Workspace-Datei bleiben unverändert.

## Workspace-Identität am 01.01.2027

Im bestehenden Metadatenspeicher hält die Serverdatenbank unter `server.workspace.id` ihre einmal erzeugte UUID.
Der TypeScript-Client speichert unter `sync.v2.scope` ein JSON-Paar aus Workspace- und Mitgliedskennung für die
gebundene Serveradresse. Fehlt bei der ersten Verbindung die optionale Angabe `scope` in `/sync/v2/info`, bleibt der
bisherige Weg erhalten. Meldet eine bereits gebundene Adresse später eine andere oder keine Identität, stoppt die
Übertragung. Ein bestätigter Adresswechsel setzt die Bindung mit den bisherigen Cursorn zurück. Keine Änderungen
am SQLite-Schema, keine Umschreibung von Records. [Modell und Grenzen](architecture/workspace-scope.md)

### Lokale Bereiche und CRM im Web

Der erste Speicherplatz verwendet die bisherigen Dateinamen und Schlüssel. Die Plätze zwei und drei verwenden
getrennte Dateien und die Präfixe `w2-` und `w3-` für bereichsgebundene Einstellungen und Entwürfe. Der Parameter
`workspace` wählt beim Laden einen Platz und verleiht keine Rechte. Vorhandene Dateien werden weder verschoben
noch umgeschrieben. [Wechseltest](../apps/web/e2e/workspace-slots.spec.ts)

Der CSV-Import kann die Textspalte `crmExternalID` bei Bedarf ergänzen. Sie hilft beim erneuten Zuordnen und
ersetzt keine Record-ID. Bestehende Kontakte ohne diese Spalte bleiben lesbar. Das Serverprotokoll unterscheidet
den neuen Ereigniswert `access_locked` von `sign_in_failed`. Frühere Fehlversuche werden nicht umgedeutet.

### Serverseitige Zuordnung von Agentenaufträgen · 01.01.2027

Der Server ergänzt beim Öffnen die lokale Tabelle `server_run_access` mit `CREATE TABLE IF NOT EXISTS`.
Der Schlüssel besteht aus der Kennung des Laufs oder Zeitplans (`id`) und dem auslösenden Mitgliedskonto
(`account`). Ein Widerruf (`revoked = 1`) bleibt über einen Neustart und eine erneute Beförderung hinweg erhalten.
Neue Unteraufträge übernehmen die Zuordnungen ihrer Eltern und Zeitpläne in derselben SQLite-Transaktion wie die
Records. Die Tabelle gehört zur Serversicherung. Sie wird weder an Geräte synchronisiert noch aus übertragenen
Autorennamen rekonstruiert. Für alte Aufträge ohne Zuordnung gelten die bisherigen Prüfungen. Die Records und die
Version der Workspace-Datei bleiben unverändert.

### Ausgangsstand ohne Bestätigung · 01.01.2027

Wird ein Block geändert, dessen voriger Stand hier entstand und noch nicht bestätigt ist, entsteht dafür
`sync.base.<Block-ID>` mit diesem Stand, `at: 0` und `open: true`. Bisher fehlte er, wenn der erste Push mehr als 200
Records hatte: Die Änderung ging ohne `seen` hinaus und konnte die eines anderen Geräts überschreiben.

Ob ein solcher Stand je beim Server ankam, ist offen. Zusammengeführt wird darauf nur, wenn der Server ihn in `had` nennt.
Sonst gilt wie bisher der spätere Stand ganz. Solange ein Block nur solche Stände hat, geht er auch weiter ohne `seen`
hinaus: Was der Server hat, ist hier vielleicht nicht enthalten und gälte sonst als absichtlich zurückgenommen.
Bestätigter Echtzeit-Text wird wie sonst der gemeinsame Stand.

Für so einen Block sieht das Gerät vor dem Push nach, was neu ist. Fällt nur das Holen aus, wartet der ganze Push, nicht nur
der Block, wie bisher schon bei jedem Block mit Ausgangsstand.

Hat der allererste Push höchstens 200 Records, zählt ab ihm der hinausgeschickte Stand, auch ohne dass der Server ihn nennt,
und ersetzt dabei Stände ohne Bestätigung. So war es schon bisher; es hilft nach einem Neustart des Servers und bei älteren
Servern. Kam der Push nie an, kann dafür eine Änderung von davor verloren gehen, ebenfalls wie bisher.

Der lokale `meta`-Wert `sync.v2.firstPush` (`"1"`) steht, sobald etwas hinausging, bevor die Datei an eine Adresse gebunden
war. Ein Serverwechsel entfernt ihn mit den übrigen Cursorn. Fehlt er, gilt das bisherige Verhalten; ältere Versionen
lesen ihn nicht. Keine Migration, kein Record ändert sich. Wer mit unbestätigten Änderungen auf eine ältere Version
zurückgeht, führt dort auch auf unbelegte Stände zusammen.

### Quellen eines Auftrags · 02.01.2027

Ein neuer Lauf kann in `props.run.textOrigins` zu `instructions` und `system` nennen, aus welchen Records der Text stammt:
`{ refs: ["b:<Block>", "d:<Datenbank>", "said", "outside", "unknown"], parts: [[Länge, Stelle in refs, …], …] }`. Die
Abschnitte decken den Text lückenlos ab; einer ohne Stelle ist fester Text von Based. Das Feld ist optional. Fehlt es oder
passt es nicht mehr zum Text, gilt die Herkunft als nicht angegeben. Die Felder `instructions` und `system` bleiben
gewöhnlicher Text, und ältere Apps lassen `textOrigins` unangetastet. Vorhandene Läufe werden nicht ergänzt.

### Verfasser eines GitHub-Issues · 02.01.2027

`agentTask.githubIssue.author?: string` ist der GitHub-Login, der das Issue verfasst hat. Das Feld ist optional und kommt mit
dem nächsten Abgleich eines Issues dazu, das sich bei GitHub geändert hat. Fehlt es, ist der Verfasser nicht bekannt; ein Update
ergänzt nichts nachträglich. Der Server legt daneben die lokale Tabelle `server_ever_shared` an. Sie hält fest, ob hier je ein
anderes Konto, ein Gast oder ein Bearbeitungslink Zugang hatte, und wird nicht synchronisiert.
