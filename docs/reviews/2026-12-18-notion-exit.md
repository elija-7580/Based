<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

**Ja, nach der Einrichtung laufen Aufträge, Routinen, Mailentwürfe und die Ideenablage auf dem Server bei geschlossener App selbstständig, aber du musst noch dein Abo anmelden, Regeln und Rechte setzen, den echten Import prüfen und externe oder löschende Aktionen freigeben.**

# Von Notion zu Based auf Mac und Server

Stand [35d24495](https://github.com/elija-7580/Based/commit/35d24495c6db5a0ffa573c9063bad5952031722b) vom 18.12.2026. „Geprüft läuft“ bezieht sich auf die Testumgebung. Ich habe weder deine Geräte noch persönliche Konten angesprochen. **Behalte Notion vorerst als lesbare Kopie.** Entscheidend sind deine drei wichtigsten Datenbanken, die Probe mit geschlossener App und ein lesbares Backup.

| Ablauf | Stand | Beleg auf main | Schritte vorher → nachher | Nur an deinem Mac/Server prüfbar |
|---|---|---|---|---|
| A1 · Modellwahl | geprüft läuft | [#262](https://github.com/elija-7580/Based/pull/262), #267, #270 · `agent-providers.test.ts`, `server-model.spec.ts`, `claude-plan.spec.ts`, `chatgpt.spec.ts`, `area-work.spec.ts` | Verbinden, Anbieter wählen und aktivieren, schreiben → verbinden und schreiben | Echte Anmeldungen, früher fest gewählte Modelle und Offline-Hinweis in allen Ansichten |
| A2 · Mail | geprüft läuft | [#263](https://github.com/elija-7580/Based/pull/263) · `mail-delivery.test.ts`, `mail-routines.test.ts`, `mail-routine.spec.ts` | Mail öffnen, lesen, Aufgabe und Antwort schreiben → nach Einrichtung Entwurf prüfen | IMAP-Anbieter, echte Kontoordner und Wiederverbindung |
| A3 · MCP-Rechte | geprüft läuft | [#265](https://github.com/elija-7580/Based/pull/265), #270 · `mcp-inventory.test.ts`, `mcp-mail.test.ts`, `mcp-rights.spec.ts`, `beta-requests.spec.ts` | Direkt löschen → anfordern und einmal bestätigen | Bereits gekoppelte Clients und tatsächlich benötigte Rechte |
| A4 · Ideen | gebaut, nur lokal geprüft | [#266](https://github.com/elija-7580/Based/pull/266), #270 · `capture-ideas.test.ts`, `idea-window.spec.ts`, `area-work.spec.ts` | App öffnen, aufnehmen, übertragen, ablegen → ⌘⌥⇧I und Text mit Eingabe oder Aufnehmen und Stop | Globales Kürzel, Mikrofon, Beenden und Neustart der Mac-App, eigener Sprachtest |
| A5 · Agenten | offen | [#274](https://github.com/elija-7580/Based/pull/274) · `agent-activity.test.ts`, `agent-activity.spec.ts`, `github.test.ts`, `automation-day.ts` | Fehler suchen und Auftrag neu eingeben → auf Home Grund lesen und bei erlaubter Wiederholung R | Echte Abo-Grenzen, länger laufender Dienst, eigenes Test-Issue. Tagestest und Teile der Bedienung fehlen |
| B1 · Notion | geprüft läuft | [#277](https://github.com/elija-7580/Based/pull/277) · `notion-exit.test.ts`, `notion-exit.spec.ts`, [Abdeckung](../notion-import.md#abdeckung) | Einzeln übertragen → ZIP und API gemeinsam einlesen, Bericht prüfen, täglich aktualisieren | Deine echten Freigaben, Dateien, Formeln und Verknüpfungen |
| B2 · Datenbanken | geprüft läuft | [#264](https://github.com/elija-7580/Based/pull/264), [#275](https://github.com/elija-7580/Based/pull/275), [#276](https://github.com/elija-7580/Based/pull/276) · `database-speed.spec.ts`, `database-ops.test.ts`, `page-comments.spec.ts` | 20 Titel, drei Spalten, Filter und Gruppe mit 187 → 186 Eingaben. Neue „All tasks“ zeigen Assignee gleich nach Status | Trackpad, Tastatur und vertraute Ansichten mit deinen Daten |
| B3 · Update | gebaut, nur lokal geprüft | [#278](https://github.com/elija-7580/Based/pull/278) · `scripts/update.sh`, `deploy/update-server.sh`, [manuelle Docker-Probe](2026-12-18-notion-exit-ledger.md#b3--aktualisieren-und-zurückkehren) | Einzeln bauen, sichern, kopieren und starten → status, server, mac | SSH im Tailnet, Platz, echter Image-Bau, Tauri, Signatur, APFS, Start und Rückweg |

Die Browserbelege stammen aus Produktivbuilds in Chromium und WebKit. Für A1 bis A5 liefen lokale Based-Server mit nachgestellten Konten, Modellantworten und externen Diensten. Teile der Anzeige wurden mit Beispieldaten geprüft. Die tatsächliche Sprachumwandlung wurde zusätzlich mit whisper.cpp und einer WAV-Probe ohne Netzwerk geprüft. Der [Oberflächenbericht](2026-12-18-design.md) erläutert die Zählung bei B2. Die später ergänzte Schnittstelle für Seitenkommentare prüft Gastrechte auf dem Server. Auf gewöhnlichen Seiten fehlt noch das Eingabefeld.

## So steigst du um

### 1. Server und Mac-App aktualisieren

Im Terminal auf dem Mac in einer sauberen Based-Kopie auf `main` arbeiten. Prüfe mit `git status -sb` den Branch und sichere eigene Änderungen vor dem Wechsel. Für die bestehende Installation gelten die [Voraussetzungen für das Update](../../deploy/README.md). Den SSH-Zielnamen und gegebenenfalls den Installationsordner einmal **in der Datei** `~/.config/based/update.env` eintragen. Vorhandene Werte behalten. Ersetze `mein-server` durch deinen eigenen SSH-Alias. Der Nutzer braucht root oder passwortloses `sudo -n`.

```bash
BASED_UPDATE_HOST=mein-server
BASED_UPDATE_DIR=/opt/based-server
```

Dann im Based-Ordner jeden Befehl einzeln ausführen und nur bei Erfolg fortfahren.

```bash
git pull --ff-only origin main
scripts/update.sh status
scripts/update.sh server
scripts/update.sh mac
scripts/update.sh status
```

- Bei **status** müssen der Server im Abschnitt „Server“, `healthy`, `"ok":true` und mindestens 5 GB frei auf beiden Seiten erscheinen. Fehlt der Serverabschnitt, prüfe die Konfiguration. 5 GB sind die Untergrenze, der Build kann mehr brauchen. Das Skript kann bei Platzmangel den Docker-Build-Cache leeren.
- Bei **server** erwarte „Daten gesichert“, „Prüfung ok“ mit MCP 401 für den Aufruf ohne Token und „fertig“. Bei **mac** erwarte „App-Daten gesichert“ und „Based Next … läuft“. Bei gleichem Stand ist „ist schon auf …“ normal. Am Ende die Commit-Anfänge von main, Server und Mac vergleichen.
- Bei einem Fehler anhalten und `update.log` im Serverordner oder `~/Library/Caches/based-update/` auf dem Mac prüfen. Nach einem erfolgreichen, aber problematischen Wechsel gibt es `scripts/update.sh rollback-server` und `scripts/update.sh rollback-mac` für die jeweilige Seite. Nach einem automatischen Rückweg zuerst den Status prüfen. Der Rückweg wechselt die Software, die aktuellen Daten bleiben erhalten. Der Server sichert standardmäßig unter `/root/based-pre-update-*`, der Mac unter `~/Library/Application Support/based-update/backups`. Bewahre eine eigene Sicherung einschließlich Anhängen getrennt auf.
- In Based Next unter **Settings → Sync & server** den eigenen Server verbinden. Ohne erreichbaren Server bleiben neue lokale Ideen zunächst auf dem Mac.

### 2. Das Abo prüfen

Auf dem Mac in der Shell den konfigurierten Server öffnen. Die folgenden Docker-Befehle laufen dort im Ordner mit `docker-compose.yml`. Bei einem abweichenden Ordner den Wert aus deiner Konfiguration verwenden. Falls dein SSH-Nutzer Docker nur über sudo aufrufen darf, in den Schritten 2 und 7 jeweils `sudo -n docker compose` anstelle von `docker compose` verwenden.

```bash
. "$HOME/.config/based/update.env"
ssh "$BASED_UPDATE_HOST"
```

```bash
cd /opt/based-server
docker compose exec -T based node -e 'fetch("http://127.0.0.1:8787/agents/v1/providers",{headers:{Authorization:"Bearer "+process.env.BASED_TOKEN}}).then(async r=>{if(!r.ok)throw Error(String(r.status));const {model,providers}=await r.json();console.log(model,providers.filter(p=>["claude","chatgpt"].includes(p.id)))})'
```

Bei `claude` oder `chatgpt` muss `kind: 'plan'` und `ready: true` stehen. Kontrolliere auch `model.ref` und `model.source`. Für das automatisch gewählte Abo lautet die Quelle `plan`. Eine feste Modellwahl kann Vorrang haben. Ist das gewünschte Abo abgemeldet, nur den passenden Befehl ausführen und die Abfrage wiederholen.

- Claude mit `docker compose exec based claude` öffnen, `/login` eingeben, den Link öffnen, Anmeldung beenden und `/exit` eingeben.
- ChatGPT mit `docker compose exec based codex login --device-auth` anmelden und der angezeigten Anleitung folgen.

In **Settings → Connections** gegenprüfen. Bei einem Verbindungsfehler zuerst die Serververbindung prüfen. Teste eine kurze Aufgabe, schließe die App und öffne anschließend das Ergebnis im Agentenverlauf. Achte auf den Modellnamen. Echte Läufe zählen zum Abo.

### 3. Den vollständigen Notion-Import starten

In Notion unter **Settings → Export all workspace content** HTML mit Unterseiten, Unterordnern und Dateien wählen. Alle ZIP-Teile aufheben. Unter **Settings → Connections → Develop or manage integrations** eine interne Integration mit Lesezugriff anlegen. Über **••• → Connections** alle benötigten obersten Seiten und die Ziele verknüpfter Datenbanken freigeben.

In Based **⌘N → Import → Connect Notion directly** öffnen, den Token in **Integration token** einfügen und **Check** wählen. Mit **Choose ZIP…** alle Teile gemeinsam auswählen, **Copy images and files** prüfen und **Import with export** starten. Warten, bis keine Inhalte mehr ausstehen. Den Token nur im Dialog eingeben.

### 4. Den Import vor dem Wechsel abnehmen

**Differences and notes** durchgehen und mit **Copy report** den Bericht sichern. Der Dialog zeigt die ersten 50 Hinweise. Notiere die Namen deiner drei wichtigsten Datenbanken. Vergleiche in jeder die Zeilenzahl, eine bearbeitete Zeile samt Inhalt und einen Anhang. Öffne eine Beziehung in beiden Richtungen. Prüfe eine Rollup-Summe und eine Formel anhand der Ausgangswerte und nach erneutem Öffnen. Ändere in einer Testkopie einen Ausgangswert und beobachte, ob sich das Ergebnis neu berechnet.

Bei fehlender Zielquelle die Freigabe korrigieren und die betroffene Quelle vollständig einlesen. Prüfe statische Formelwerte, Zeitangaben, Filter, Vorlagen, Kommentare und Button-Aktionen anhand der [Liste pro Datentyp](../notion-import.md#abdeckung). Fehlende wichtige Daten vor dem Wechsel klären.

### 5. Eine Woche parallel arbeiten

Täglich **⌘N → Import → Connect Notion directly → Update from Notion** wählen. Bei Bedarf den Token nochmals einfügen. Die Aktualisierung läuft von Notion nach Based. In Based bearbeitete Inhalte bleiben erhalten. Bei beidseitigen Änderungen steht im Bericht „changed in both Notion and Based — kept the Based version“. Die betroffene Seite unter `conflict` nachsehen, beide Fassungen vergleichen und gewünschte Änderungen in Based nachtragen. In Notion entfernte Einträge bleiben in Based.

### 6. Am Wechseltag sichern

Die Bearbeitung in Notion beenden, ein letztes Mal **Update from Notion** ausführen und alle Konflikte prüfen. Notion anschließend auf Lesezugriff beschränken. In Based **Settings → Import & export → Export workspace… → Markdown → Export** wählen. ZIP öffnen und Stichproben von Markdown-Seiten, CSV-Tabellen und Anhängen lesen. Zusätzlich über denselben Dialog ein **Based archive** sichern. Das Markdown-ZIP erhält lesbare Tabellenwerte, aber keine vollständige Datenbanklogik. Beide Sicherungen und den ursprünglichen Notion-Export getrennt aufheben.

### 7. Ideen, Mail und Agenten einrichten

Voraussetzung ist das aktualisierte [Server-Image](../../deploy/Dockerfile) mit `BASED_WHISPER_BIN=/usr/local/bin/whisper-cli`. Bei HTTP 404 zuerst prüfen, ob der Dienst aus diesem Dockerfile gebaut wurde. Bei einem eigenen Image das Programm und die Variable ergänzen und den Dienst neu bauen. Ohne konfiguriertes Programm fehlt die Route.

Für Sprache einmal im Serverordner den Download des mehrsprachigen Whisper-base-Modells anfordern. Das sind rund 148 MB. Die zweite Zeile wiederholen, bis `ready: true` erscheint.

```bash
docker compose exec -T based node -e 'fetch("http://127.0.0.1:8787/local/transcribe/model",{method:"POST",headers:{Authorization:"Bearer "+process.env.BASED_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({action:"download",id:"whisper-base"})}).then(async r=>{if(!r.ok)throw Error(await r.text());console.log("Download angefordert")})'
docker compose exec -T based node -e 'fetch("http://127.0.0.1:8787/local/transcribe",{headers:{Authorization:"Bearer "+process.env.BASED_TOKEN}}).then(r=>r.json()).then(console.log)'
```

whisper.cpp und das Modell stehen unter MIT-Lizenz. Die CPU-Version läuft auf dem eigenen Server, auch ohne externen Audiodienst. Based prüft Größe und SHA-256. Das Audio bleibt auf deinen Geräten und dem Server. Das Transkript geht für die Ausarbeitung an dein Abo.

- **Idee** – In einer anderen Mac-App **⌘⌥⇧I → Ablage** drücken. Für **Text** und **Sprache** je eine synchronisierte Zielseite wählen und **Regel aktivieren**. Ohne Sprachziel erfolgt keine automatische WAV-Transkription. Später über **Ablage → Regel speichern** ändern. Dann **⌘⌥⇧I → Aufnehmen → Stop** testen und auf „Auf diesem Gerät gespeichert“ warten. Für Text genügt das Kürzel, tippen und Eingabe. Im Eingang die Übertragung, das Transkript und die Links zu Original und Ergebnis prüfen. Die Ausarbeitung liegt unter der gewählten Seite. Die Aufnahme endet spätestens nach fünf Minuten. Standardmäßig sind zehn Ausarbeitungen je UTC-Tag vorgesehen.
- **Agent** – Unter **Tasks → All tasks** eine Testzeile mit einer kurzen Frage anlegen, in **Assignee** den **Main agent** wählen und die App vollständig beenden. Nach dem Öffnen den Status „In review“, die Antwort in der Zeile und das Modell im Verlauf prüfen. Bei einem Anbieterfehler die Ursache beheben und den ausgewählten fehlgeschlagenen Lauf mit R wiederholen, sofern die Aktion angeboten wird. Bei gesperrter Wiederholung zuerst prüfen, ob der letzte Versuch schon etwas geändert hat.
- **Mail** – Bei einer neuen leeren Routine unter **Routines** **Prepare mail triage** wählen. Der Agent braucht `mail_read`, `mail_draft` und `add_row`. Zuerst auf einen Testabsender begrenzen. App schließen, eine Testmail empfangen und danach eine Aufgabe sowie genau einen Entwurf in **Mail → Review replies** prüfen. Die Routine sendet keine Antwort. Nur die erste passende Triage-Regel übernimmt den Antwortentwurf.
- **Rechte** – Bei **Connect AI apps** jeden Client einzeln prüfen. Neue Clients aus der Oberfläche starten mit Lesebefehlen. Ältere Clients ohne Liste können umfassendere Rechte besitzen. Löschanfragen unter **Inbox → AI requests** einzeln prüfen. Bei unklaren externen Wirkungen zuerst den Zielzustand kontrollieren. „Done“ auf Home schließt kein GitHub-Issue.

## Nicht geschafft

- **24 Stunden am Stück fehlen.** Das Skript `scripts/automation-day.sh` prüft stündlich Zeit, Kalendereintrag, Datenbankzeile, Seite, Mail, Idee und GitHub. Ein GitHub-Ereignis braucht eine eigene Zuweisung. Ziel sind 168 Eingaben mit je einem abgeschlossenen Lauf, einem Modellaufruf und einem MCP-Beleg. Der Cloud-Rechner stoppte. Der erste Stand `b82e8f2c` erreichte 63/63, der zweite `8cd698e2` 62/62, beide ohne Mailversand. Die Testreihen werden getrennt gewertet. Der neue Fünfminutenlauf auf `a304ec51` prüfte auch die GitHub-Zuweisung und erreichte 7/7 in 301,414 Sekunden. Das Skript verwendet feste Antworten ohne Netzwerk und verbraucht keine Abo-Tokens.
- **Agentenbedienung** – Die Schnittstellen liefern Auslöser, Modell, Dauer, Ergebnisziel, Fehlergrund und Wiederholbarkeit sowie nächste, letzte und verpasste Termine. Bei alten oder vor Modellstart gescheiterten Läufen kann das Modell fehlen. Detaillierte Sperrgründe, erneute Versuche direkt im Eingang, alle Termindetails, die Auswahl der Schreibziele und ein eigener GitHub-Bestätigungsknopf fehlen teilweise oder ganz. Ohne zusätzliche Freigabe bleibt die Rückgabe auf die zugewiesene Tracker-Aufgabe und ausdrücklich eingerichtete Spezialabläufe begrenzt. Mit Freigabe kann ein Agent die Zeilenseite und ein erlaubtes leeres Textfeld ergänzen. [Schnittstellen für die Oberfläche](2026-12-18-automation-handover.md).
- **GitHub** – Gegen Testdaten geprüft, einschließlich zweier gleichzeitiger Bestätigungen mit nur einer Änderung. Für die echte Probe ausschließlich ein entbehrliches Test-Repository verbinden, ein Test-Issue importieren, zuweisen und prüfen, dass es nach dem Lauf offen bleibt. Die spätere ausdrückliche Bestätigung muss es genau einmal schließen. Die Endprobe aus der Oberfläche bleibt bis zum Knopf offen.
- **Grenzen** – Eine vor Stop abgebrochene Aufnahme ist nicht gesichert. Bei IMAP werden beim ersten Abgleich und nach Wechsel der UID-Gültigkeit 500 Kopfzeilen geladen. Ohne Message-ID ist die Erkennung über wechselnde UIDs eingeschränkt. Die Entwurfsprüfung berücksichtigt die 24-Stunden-Frist der Mail. Die Grenzen von 20 Läufen je Routine und 60 Ereignissen pro Stunde bleiben bestehen.
- **Persönliche Daten und Geräte** – Der große Test umfasste 3.006 Seiten, 25 Datenbanken, 280 Zeilen, Neuladen, zwei Aktualisierungen und den Rückimport der exportierten Titel und ausgewählter Werte. Im kleineren Browserfall ergab der Rollup auf dem Server 17. Dein Export kann davon abweichen. Die vollständige Übernahme von Diskussionen, Vorlagen, Notion-Aktionen und externen Inhalten ist nicht belegt. Die manuelle Updateprobe ist im Protokoll dokumentiert. Das lokale Testgerüst ist nicht eingecheckt. Die Probe verwendete einen lokalen Docker-Dienst mit SQLite, einen schlanken Test-Build, simulierten SSH-Transport und simulierte Mac-Befehle. Die echte Mac-Hülle, die globale Taste, dein Server, die Abos und dein Postfach bleiben vor dem endgültigen Umstieg zu prüfen.
