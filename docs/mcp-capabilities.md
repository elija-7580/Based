# Based als gemeinsamer Arbeitsbereich für KI-Clients

## Verbinden

Alle Clients müssen denselben Based-Server und denselben Arbeitsbereich verwenden. Auf dem Mac kann ein lokaler MCP-Client den Befehl `based mcp` über stdio starten. Die CLI übernimmt die Verbindung zum laufenden Server der Mac-App. Bei eigenem Server lassen sich `BASED_URL` und `BASED_TOKEN` für die CLI setzen. Alternativ liest `based login --url https://based.example` den Token über die Standardeingabe. Den Token in einem Geheimnisspeicher halten und pro Client einen eigenen, widerrufbaren Zugang verwenden.

Für Streamable HTTP die Serveradresse mit `/mcp` und dem Header `Authorization: Bearer <Token>` eintragen. `/mcp?tools=all` oder `BASED_MCP_TOOLS=all` bei stdio zeigen alle verfügbaren Werkzeuge. Die kurze Standardliste bietet dieselben Aufrufe über `more_tools` und `run_tool`. Ein Client muss den jeweiligen Transport und die Anmeldung unterstützen. Eine rein lokale Adresse erreicht ein externer Cloud-Client nicht.

## Fähigkeiten und Grenzen

| Bereich | Aufrufe | Was dabei wichtig ist |
|---|---|---|
| Erinnerung | `recall`, `about_me`, `remember`, `related`, `add_log` | `about_me` mit `view="memories"` liefert aktive Erinnerungen mit IDs, optional nach `type` oder verknüpfter Seite `about` gefiltert. Längere Inhalte über `read_page` lesen. Eine Korrektur referenziert die aktive ID mit `replaces` und behält ohne neue Angaben den Typ und die gültigen Seitenverknüpfungen. Sensible neue Einträge warten auf Prüfung. Ein anderer Client muss den Kontext aktiv abrufen. |
| Seiten und Gestaltung | `get_workspace`, `list_pages`, `move_page`, `update_page`, `read_blocks`, `edit_blocks`, `draw_board` | `get_workspace` mit `view="tree"` zeigt Struktur, Reihenfolge, Favoriten, Schrift, Breite, Sperren und Titelbilder. `root` grenzt die Teilstruktur ein. `depth` zählt die Ebenen ab der Wurzel, standardmäßig 8, maximal 32. Externe Bild-URLs fehlen bewusst. Für Inhalte und Spalten die Blockwerkzeuge verwenden. Kein beliebiges CSS oder Zugriff auf die Geräteoberfläche. |
| Datenbanken | `list_databases`, `database_schema`, `query_database`, `create_database`, `update_database`, `add_rows`, `update_rows`, `list_views`, `create_view`, `update_view` | Die Baumansicht enthält die Datenbank-ID in `database_id`. Zeilen separat abfragen. Eigenschaften, Relationen, Formeln, Rollups, Filter und Ansichten folgen dem Based-Schema. |
| Kontakte | `crm_search`, `crm_get`, `person_context`, `crm_save`, `crm_link`, `crm_deal`, `crm_pipeline`, `crm_bulk`, `crm_note`, `crm_merge` | `crm_search` mit `kind="person"` und `format="json"` liefert bis zu 25 aktive Kontakte pro Abruf. `not_contacted_days`, `company` und `archived` grenzen ein. `crm_bulk` ändert bis zu 200 Kontakte in einem Schritt (archivieren, zurückholen, in eine Pipeline, Kontakt vermerken). `crm_note` schreibt einen datierten Satz in den Verlauf einer Person oder Firma, je Quelle und Tag nur einmal. Für eine vCard `crm_get` mit `format="vcard"` verwenden. `crm_save` mit `id` und `contacted_today=true` protokolliert eine tatsächliche Interaktion bei einer CRM-Person. Private Notizen erscheinen in `person_context` nur mit Freigabe. Anbieterkonten separat in Based einrichten. |
| Eigene Apps | `apps_list`, `app_get`, `app_create`, `app_edit`, `app_delete` | Eine App setzt Ansichten zusammen und besitzt keine Daten. Vor `app_edit` mit `app_get` die Kennungen von Seiten und Bausteinen lesen. Filter und Spalten eines Datenbank-Bausteins über `update_view` mit seiner Ansichts-ID ändern. Löschen braucht eine Bestätigung, Zurückholen mit `restore` nicht. |
| Aufgaben | `task_get`, `task_list`, `task_complete`, `task_reopen`, `task_change_status`, `task_add_comment`, `task_assign` | Für eine bestehende Aufgabe die `taskID` verwenden. `task_assign` liefert bei einer Wiederholung dieselbe Laufkennung. |
| Projektzuordnung | `project_list`, `project_propose_links`, `project_link`, `project_unlink` | Änderungen an der Zuordnung brauchen eine Bestätigung. |
| Projekte und Agenten | `overview`, `list_projects`, `get_project`, `ask_main_agent`, `assign_task`, `create_plan`, `start_plan`, `read_plan`, `inbox` | Ein Arbeitsauftrag ist noch kein Ergebnis. Für Hintergrundläufe müssen Agent, Modell und Runner verfügbar sein. Projektregeln und Freigaben bleiben wirksam. |
| Mail und Kalender | `workspace_calendar_find`, `workspace_calendar_free`, `workspace_calendar_create_event`, `calendar_find`, `mail_list`, `mail_draft` | Die freie Zeit im Workspace deckt nur den Based-Kalender ab. Externe Mail- und CalDAV-Werkzeuge benötigen verbundene Serverkonten. Jede Änderung am externen Konto erfordert eine Bestätigung in Based, auch ein Entwurf. |
| Umzug und Dateien | `upload_file`, `import_files`, `notion_import`, `export_page`, `export_workspace` | Bei eingerichtetem Dateispeicher sind unter anderem Notion-Exporte, Markdown, HTML, DOCX, CSV und Based-Archive möglich. Für den Notion-API-Import muss der Server `BASED_NOTION_TOKEN` kennen. `action="start"` mit gezielten `links`, dann `action="status"`. Ohne Links wird alles für die Integration Freigegebene importiert. Ein Import ist kein laufender Abgleich. |

## Erster Aufruf ohne Änderungen

Mit `more_tools` und `{"names":["get_workspace","about_me","crm_search"]}` die tatsächlich verfügbaren Schemas prüfen. Die folgenden drei Argumente jeweils einzeln an `run_tool` übergeben.

```json
{"name":"get_workspace","args":{"view":"tree","depth":2,"limit":25}}
```

```json
{"name":"about_me","args":{"view":"memories","type":"Work","limit":20}}
```

```json
{"name":"crm_search","args":{"kind":"person","format":"json","limit":25}}
```

Für die nächste Seite den Wert von `nextOffset` als `offset` übergeben. Bei `null` ist die Liste vollständig. Nach Änderungen die betroffenen Seiten erneut lesen. Für Verschiebungen und Datenbankänderungen zuerst `dry_run: true` verwenden. Die Vorschau gilt für synchrone Änderungen im Workspace. Sie deckt externe Dienste und Dateiimporte nicht ab.

Für den Umzug zuerst einen kleinen Teilbestand importieren und Seitenstruktur, Zeilenzahlen, Beziehungen und Dateien mit dem Original vergleichen. Eine zweite MCP-Verbindung kann über `recall` und `about_me` prüfen, ob dieselben Erinnerungen bereitstehen. Die Quelldaten bis zur Kontrolle aufbewahren.

Weitere Angaben zu [MCP](mcp.md) und [Verbindungen](workspace-connect.md).

## Gedächtnis je Agent

`about_me` mit `{"view":"memories","agent_id":"<Kennung aus list_team>"}` liefert die aktiven Einträge
dieses Agenten mit ID und `agent_id`. Die Seitenzählung gilt für die gefilterte Liste. Ohne Filter bleiben
die gemeinsamen Einträge und alle Autoren sichtbar. `saved_by` ist der Based-Laufzeit vorbehalten.
Externe Clients speichern mit `remember` im gemeinsamen Gedächtnis. Eine Ersetzung braucht denselben Autor.
Die Anleitung des Servers sagt jeder App: zu Beginn jedes Gesprächs `recall`, Dauerhaftes nur mit `remember`, nicht
zusätzlich im eigenen Gedächtnis. Erzwingen kann Based das nicht. Abschalten geht in der App selbst (Stand 28.12.2026):
Claude „Settings → Your Claude → Generate memory from chats → Pause memory“, Claude Code `/memory`, ChatGPT
„Settings → Personalization → Memory“, Codex „Settings → Personalization“ (ab Werk aus).
Neue Apps dürfen am Server lesen und `remember` benutzen; alles Weitere erlaubt man unter „Edit access“.
Über Vergessen entscheidet der Besitzer in Based.
