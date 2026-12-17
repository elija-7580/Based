# Arbeitsprotokoll Agenten, 17. Dezember 2026

Start in der Cloud im Worktree Based-astra-agents auf origin/main 69bfd231. PR 229 war bereits enthalten. Branch `astra/agents-ready`, noch kein PR. Auftrag bytegleich gespeichert.

| Fluss | Stand |
| --- | --- |
| G1 Modell | offen, #231 geschlossen, lokaler Schnellcheck rot |
| G2 Aufgaben | lokal geprüft, #233 auf main |
| G3 Routinen | in Arbeit |
| G4 Mail | offen |
| G5 GitHub | offen |
| G6 Ideen | offen |
| G7 MCP | offen |
| G8 Gedächtnis | offen |
| G9 Last und Neustart | offen |

Nächster Schritt ist die Prüfung von AGENTS.md, Graph, Übergabe und Automatisierung.

## G1 Prüfliste

- Server entscheidet in der Reihenfolge Abo, Serverschlüssel, lokale Modelle. Ohne Modell genau ein konkreter Schritt.
- Neues Gerät, späte Antwort und früher abgewähltes Abo funktionieren ohne Einrichtung. Offlinebetrieb und lokale Konfiguration bleiben erhalten.
- Ein Clientmodul mit Hook, Chat prüft und nutzt dasselbe Modell. Übergabe an Task 2 für alle sieben Oberflächen.
- Echter lokaler Server mit kontrollierter Uhr und Modellfixture, Regressionstests, lokaler schneller Typcheck, unabhängiges Review und CI ts-fast vor Merge.

## Prüfung und Entscheidungen

- AGENTS.md, Datenformat und Automatisierungsbericht gelesen. Kein Owner-Handover auf dem Startstand. Graph erfolgreich nach schreibbarem Cache und Proxy. pnpm 11 scheiterte vor Installation. Mit der festgelegten 10.28.0 und unverändertem Lockfile sind Abhängigkeiten und Chromium installiert.
- Graph und Code bestätigen die lokale Abfrage und die einmalige Übernahme. Der Server bevorzugt derzeit einen Schlüssel, seine Statusmeldung kann eine unbenutzbare Modellwahl als bereit melden. Für Server-Schlüssel fehlt im Client der Aufrufpfad. Entscheidung für eine abgeleitete Antwort am bestehenden Statusendpunkt und einen authentifizierten Modellaufruf. Keine Schlüssel auf Geräten, kein automatisches Schreiben von Einstellungen.
- Sechs Commits aus codex/automation-reliability geprüft. e97b3942 und f430baf3 betreffen feste Modellwahl und getrennte Abositzungen (G1/G2). 132226d8 ist in Scheduler und Worker teilweise vorhanden, Transaktion und Lease in G2/G3 prüfen. e5f1d22b gehört zum Dialog von Task 2. 6905c2ae für Zeitlimit und Lease in G2. 17af46c0 für Zuständigkeit bei Ausfall und Freigaben in G2/G4 mit dem inzwischen vorhandenen Serverjournal abgleichen. Keine alte Freigabe über das neue Journal legen.
- Nächster Schritt ist der G1-Server-Test mit parallelem Abo und Schlüssel, danach Client und Laufzeit.

- Übergabe in 19058d77 auf origin/astra/agents-ready. G1 zuerst rot (beide neuen HTTP-Tests erhielten kein Modellfeld), dann sieben Anbietertests und Server-Typcheck grün. Abo vor Schlüssel, ein Schritt ohne Login, keine API-Zugangsdaten in Abo-Sitzungen (aus f430baf3). Authentifizierter Stream für Serverschlüssel ergänzt. Noch kein PR.
- Nachtrag in 2026-12-17-astra-agents-addendum.md. Wechsel vom zuvor angelegten Worktree in den Cloud-Klon /workspace/Based auf demselben Branch. Kein Live-Zugriff und kein Update. In jeder Prüfliste gelten zusätzlich Betrieb ohne Board, Ansicht und App, Ereignisse statt Polling, Regeln vor Modell, keine Workspace-Vollabfrage pro Ereignis, Budget je Routine und MCP-Zugang. Bericht ergänzt je Fluss den nötigen Test am echten System und nennt Variablen, Migrationen und Einrichtung. Nächster Schritt G1-Client und Integrationstest.

- Typcheck Server meldete nach Einbindung des Web-Clients ein optionales Signal mit undefined. Feld nur bei vorhandenem Signal senden. Erster Durchgang aller Paket-Typchecks und Lint grün. Der volle lokale Schnellcheck läuft noch.
- Erste unabhängige Diff-Prüfung bemängelte doppelte Statusabfragen, falsche Kennzeichnung externer Gerätemodelle, Routing während des Ladens, fehlenden lokalen CLI-Ersatz, zu schwache Fehler- und Chatnachweise. Gemeinsame Anfragefolge, ausdrückliche lokale Wahl, keine externe Geräte-API als automatischer Ersatz, erneute Prüfung bei CLI-Rückkehr und präzisere Hinweise umgesetzt. Reale Serverprobe führt jetzt den Web-Controller mit Hook, Gerätezugang und Fake-ACP bis zur Antwort aus. Alle 9 Server- und 19 Web-Tests der Auswahl grün. Die sieben Bildschirme bleiben bei Task 2.
- Owner-Handover auf origin/astra/owner-ready gelesen. Rückgabetyp samt Einstellungsseite, aktuelle Belege für Sprachnotizen und Kopplungsablauf in der Übergabe ergänzt. Nächster Schritt PR, abschließende Checks und Review.

- PR [#231](https://github.com/elija-7580/Based/pull/231) auf astra/agents-ready offen, CI gestartet. Lokaler Schnellcheck zeigt einen Fehler im IMAP-Test. Ursache prüfen und alle G1-Punkte erneut abgleichen.

- Erster vollständiger Schnellcheck abgebrochen mit vier Fehlern in drei Serverdateien. Cloud-CLI im PATH verfälschte den Test ohne installierte CLI, CODEX_HOME leitete Anmelde-Fixtures um, DNS für .invalid brauchte länger als das IMAP-Limit. Mit Node 22 wie CI, isoliertem PATH ohne globale Codex-CLI, ohne CODEX_HOME und mit kürzerem DNS-Versuch laufen die 27 Tests der betroffenen Dateien und G1 grün. Keine Teständerung dafür. Voller zweiter Durchgang auf 4cfa446f läuft. Docker-Prüfung mit sauberem Git-Archiv gestartet.

- main enthält inzwischen cd130a18, lokal eingemischt. Owner-Übergabe erneut geprüft. Zweites unabhängiges Review fand Kollisionen bei gleichnamigem Ollama, eine mögliche Überschreibung durch die externe Geräte-API, vertauschte lokale Serverantworten und den unklaren Schritt bei Schlüssel ohne Modell. Lokale Wahl bleibt lokal, im Ersatzpfad gilt das gespeicherte Loopback-Modell. Nur eine ausdrückliche lokale Wahl überstimmt ein Abo. Veraltete CLI-Antworten werden verworfen. Bei fehlender Modellangabe steht die konkrete Einstellung im Status. Der Server-Test nutzt nun die produktive Kopplungsbenachrichtigung über syncConfig und aiConfig, rendert den Hook vor und nach der Antwort und sendet über den normalen Chat-Controller. Hook-Montage im Bildschirm gehört zu Task 2. Erneut 10 Server- und 20 Clienttests grün.
- Der Docker-Build benötigt hier den Cloud-Proxy und dessen CA als temporären BuildKit-Mount. Mit diesen ausschließlich lokalen Einstellungen ist der Registry-Abruf möglich. Keine Änderung an deploy/ oder den Anforderungen für die Installation. Nächster Schritt sind die Ergebnisse von Schnellcheck, CI und Docker.

- Aktueller PR-Kopf a839bb41, Basis cd130a18. Zweiter Schnellcheck scheiterte unter gleichzeitiger Docker-Last an den unveränderten CPU-Grenzen für 100.000 Zeilen und 20.000 Löschungen. 10 Einzeltests mit zwei Vitest-Workern auf Node 24 und ohne Buildlast grün, auch 28 Serverprüfungen der zuvor auffälligen Gruppen grün. Dritter vollständiger Schnellcheck mit demselben isolierten PATH, DNS und Node 24, zwei Vitest-Workern, ohne CI-Absenkung, läuft. Erster Core-Durchgang darin grün.
- Docker-Image mit allen Standard-CLIs gebaut, 2,70 GB (1,91 GB vorhandene CLI-Schicht), keine neue Abhängigkeit. Beim Start hat die Cloud-umask 0077 nach dem Auspacken den Zugriff des Nutzers node verhindert. Fehler des Testkontexts. Nur die sechs von mir erzeugten betroffenen Cache-Schichten und das Testimage freigegeben, Archiv mit Git-Dateirechten neu ausgepackt. Erneuter Build für den aktuellen PR-Stand.

- Docker vom aktuellen PR-Stand mit Git-Dateirechten und allen Standard-CLIs gebaut (2.695.036.062 Bytes). Lokaler Start als node mit schreibgeschütztem Root, temporären Daten, ohne Netzwerk und ohne zusätzliche Linux-Rechte. Health 200, Anbieterabfrage ohne Berechtigung 401 und mit Berechtigung 200 samt ready=false und fix. Keine echten Konten verwendet.

- G1 **offen** nach drei fehlgeschlagenen vollständigen lokalen Prüfungen. Der dritte Versuch bestand Typcheck, Lint und den ersten Formatdurchgang (393 Server-, 927 Web-Tests), dann in BASED_PROPERTY_RECORDS=1 das bestehende Zeitbudget beim Löschen von 20.000 Zeilen überschritten, 746 ms statt unter 700 ms. Kein Eingriff in den Test. PR #231 geschlossen, Code auf astra/agents-ready erhalten. Keine Übernahme auf main. Weiter auf cd130a18 mit G2. Owner-Übergabe auf 7d3e3384 erneut gelesen.

## G2 Prüfliste

Aktiv auf astra/agents-tasks, Basis origin/main cd130a18. Kein PR. Nächster Schritt ist die Prüfung der Zuweisungs- und Ausführungspfade.

- Agent oder Squad erhält genau einen Lauf je Zuweisung, auch bei zwei Geräten. Serverseitiges Abo führt bei geschlossenen Apps ohne Board oder Ansicht aus.
- Ergebnis an Aufgabe und über MCP erreichbar, Modell, Auslöser, Dauer und Ausgabe bleiben am Lauf.
- Neustart, abgelaufene Anmeldung mit Behebung, Rate Limit, Zeitlimit, verspätete Antworten, manuelle Wiederholung und bestehende Freigaben prüfen.
- Zuständigkeit, Budget und Rollen wahren. Keine Vollabfrage pro Ereignis, regelbasierte Entscheidung vor Modellaufruf.
- Lokaler Server mit kontrollierter Zeit, Modellfixture und Regressionen, unabhängige Prüfung und beide Merge-Checks.

- Drei neue Szenarien in task-background.test.ts reproduzieren vor dem Einbau den fehlenden Start, die fehlende Übernahme nach SQLite-Neustart und das fehlende Zeitlimit. Die 15 bestehenden Scheduler- und Provider-Tests bleiben dabei grün. Entscheidung für Ereignisse des Stores, festen Schlüssel je Feldzuweisung, getrennte Erfolgs- und Fehlerblöcke sowie Abbruch mit manueller Wiederholung nach verwaistem Lauf. Ein automatischer zweiter Werkzeugaufruf könnte externe Aktionen wiederholen. Nächster Schritt ist der Einbau in die bestehenden Pfade.

- Erster Einbau grün in den 18 Server- und 43 Brain-Prüfungen. Fehler und Erfolg haben eigene Ausgabeblöcke. Der erste Typcheck beanstandete Promise.withResolvers im Test, durch normale Promise ersetzt. Die CLI-Fixture antwortet bei einer Aufgabe mit Kontext per Echo. Der Test prüft deshalb die konkrete Zeilenkennung statt des Kurzdialogs „Hi there“. Stabile Modellwahl und isolierte Sitzungen nach e97b3942 und f430baf3, Lease und Zeitlimit nach 6905c2ae. 17af46c0 in die Ausführungsentscheidung übernommen. Das aktuelle einmalige Freigabejournal bleibt erhalten. Nachzügler über Sync dürfen einen abgeschlossenen Lauf nicht wieder in die Warteschlange setzen. Der optionale Wiederholungszähler trennt das vom bewussten Neuversuch. Noch kein PR, nächster Schritt sind beide Geräte und alle vier Paketprüfungen.

- Die ersten 21 Servertests einschließlich echter HTTP-Synchronisation (später zweiter Zeitstempel) und beider CLI-Fixtures sind grün. Ein Typkonflikt bei zusammengesetzten Record-Schlüsseln im neuen Test ist durch typisierte Vorlagen behoben. Server- und Webtypcheck danach grün. Owner-Übergabe unverändert.
- Das erste unabhängige Review meldete fehlenden Schutz der Warteschlange und abgelaufener eigener Leases, ungenaue Ergebnisorte, wiederholte Fehler, Abo-Hinweise und fehlende Gegenproben. Die erste Nachbesserung bei Leases brach den Altfall mit unterschiedlichen Uhren. Jetzt wird das genaue Paar aus Eigentümer und Ablaufzeit verglichen. Späte Ausgaben, zwei Scheduler, Erneuerung, Budgetfreigabe, Liste und Zeit über MCP sowie Index bei Rücknahme sind abgedeckt. 23 Server-, 47 Brain- und 12 Core-Tests grün. 20.000 Zeichen bleiben die Grenze für den Aufgabentext, bei Überschreitung steht der Chat mit der langen Antwort dabei. Zweite unabhängige Prüfung und erster lokaler Schnellcheck laufen. Nächster Schritt PR und CI.

- PR [#233](https://github.com/elija-7580/Based/pull/233) auf astra/agents-tasks offen. Zweite Diff-Prüfung fand Altbestände mit Fehler auf der Erfolgskennung, veraltete Abbrüche und Ablehnungen sowie Überschreiben des Laufs durch Typwechsel und Löschung. Nächster Schritt ist die Übernahme genau des Benutzerbefehls aus der Gerätekopie unter Beibehaltung der Serverdaten und die Prüfung alter Fehlerblöcke.

- Erster lokaler vollständiger --fast scheiterte im ersten Brain-Durchgang. Ich hatte beim Einarbeiten des laufenden Reviews nach Typcheck und Lint eine überzählige Klammer in taskRows.ts eingesetzt. Entfernt, nächste Gesamtprüfung auf einem festen Code-Stand. Übergabe nach Fetch von origin erneut geprüft, auch Task 2 meldet Zeitüberschreitungen der bestehenden Core-Tests. Keine Änderung der Zeitgrenzen.
- Abbruch und Freigabe sind nun Entscheidungen zum Serverstand. Bei einer Ablehnung zählt die genaue Serverfrage. Späte Datensätze, Löschungen und Typwechsel ersetzen den maßgeblichen Lauf nicht. Bei getrennter Lieferung von Auftrag und Zeile wartet der Start auf die Zeile. Bestehende Fehlerüberschriften und Kommentare bleiben erhalten und verhindern kein neues Ergebnis. 25 Server-, 48 Brain-, 12 Core- und 11 Web-Tests grün, Lint der berührten Dateien grün. Erneutes unabhängiges Review läuft. Nächster Schritt ist der abgeschlossene Stand für CI und lokalen Schnellcheck.

- Dritte unabhängige Prüfung fand die Reihenfolge bei vorhandener, aber noch nicht zugewiesener Zeile, abweichende Laufkennungen älterer Geräte und die vom Budget abweichende Uhr. Zuweisungen über das Feld warten jetzt auf Zeile, Feld und Profil bzw. Leitung. Der explizite Befehl task.assign setzt laut Vertrag das Feld nicht und bleibt unabhängig davon. Überzählige alte Aufträge werden beim Sync ausgesondert. Budget und Lease nutzen dieselbe Uhr, geprüft mit zwei Aufträgen für ein gemeinsames Limit und vorgezogener Zeit. Bei fest gewähltem Abo kein Ausweichen auf Bezahlschlüssel. Ohne ausdrückliche Auswahl bleibt die im Auftrag vorgegebene Reihenfolge angemeldetes Abo, Serverschlüssel. Keine Übernahme der weitergehenden Forderung aus dem Review, im zweiten Fall auch beim fehlenden Abo jeden vorhandenen Schlüssel zu sperren. Das bestehende Journal ist durch die Scheduler-Tests mit echten Werkzeugaufrufen und die neue Sync-Prüfung abgedeckt. Fristen nutzen einen echten Timer.
- Alle 106 gezielten Prüfungen aus Server, Brain, Core und Web sowie Server-Typcheck und Lint grün. Zwei frühere Durchläufe mit je 25 Serverprüfungen auch mit nachgeladenem Store und Property-Records grün. PR #233 bleibt offen. Zweiter vollständiger --fast und CI auf dem korrigierten Stand als Nächstes.

- PR #233 auf d6129b09 lokal mit unverändertem ci/typecheck/run-ts.sh --fast und CI-Job 153905726901 grün. Beide Formate, Lazy Store, 36 Smoke- und 10 Betatests bestanden. Nur vom Test erzeugte Bildänderungen zurückgesetzt. Squash auf main ce94d40b, danach origin/main eingemischt. Kein neuer Dienst, keine Umgebungsvariable oder Migration. Echte Abo-Anmeldung und Geräte noch nicht geprüft. Owner-Übergabe erneut gelesen.

## G3 Prüfliste

Jetzt astra/agents-routines von ce94d40b, kein offener PR. Nächster Schritt ist der Soll-Ist-Abgleich zur Architektur.

- Zeit, Mail, Kalender, Datenbankänderung und Capture lösen genau einmal ohne App, Ansicht oder Board aus. Ausgefallene Termine nachholen oder sichtbar melden.
- Gemeinsame atomare Ausführung in Worker und Server, Zeitzonen in Dialog, MCP und Datenformat prüfen. Alte Routinen, Rechte, verlorene Ereignisse in der Ruhezeit und gelöschte feste IDs prüfen.
- Ereignisse steuern Arbeit, Regeln vor Modell, kein Vollscan je Ereignis, Budget je Routine und bestehende Freigaben schützen.
- Fehler und überfällige Läufe mit Grund und Wiederholung in MCP, Inbox und Home, Änderungen außerhalb des Bereichs an Task 2 übergeben.
- Reale lokale Serverprobe mit kontrollierter Uhr und Fixtures inklusive Neustart, Regression, unabhängige Prüfung und beide Merge-Checks.

- Server und Worker rufen bereits fireDueSchedule auf. Termin und Lauf sind zwei Commits, eine reine Textänderung verschiebt nextAt. timeZone existiert im Record, fehlt in MCP, Datenformat und Anzeige. In der Web-App gibt es bereits eine Detailkarte mit retryRun, in der Inbox routineFailed. Fehlende Hilfe für Task 2 in die Übergabe. Der MCP-Clientname ist keine verifizierte Agentenkennung. Anlegen und Ändern brauchen deshalb die explizite Werkzeugregel oder eine Freigabe des Besitzers. Keine vom Client frei gesetzte agentID. Das Budget pro Lauf übernimmt ohne Angabe das vorhandene perTaskEUR. Der Server speichert während der Ruhezeit nur die anstehenden Auslöser, die Arbeit selbst bleibt am Run.

- Neue Erstproben scheiterten an unbekanntem capture.received und unbekanntem timeZone in MCP. 132226d8 angepasst, Uhrzeit und Run in einem Commit, vorhandene Aufgabe nicht umgeschrieben. Geklärte Termine zählen überfällige Intervalle. Nichtzeitliche Änderungen erhalten den bestehenden Termin. Neue serverinterne Tabelle server_routine_pending schützt Auslöser bei Neustart während der Ruhezeit. Nach dem ersten Einbau 12 Server- und 105 Brain-Tests sowie drei Paket-Typchecks grün. Danach Ereignisschema in create_schedule und Nullbudget ergänzt. Nächster Schritt ist die unabhängige Prüfung.

- Erste unabhängige Prüfung fand wiederholte alte Capture-Belege, fehlenden Abstand bei leeren Seiten, zusammenhängende Wiederholungen, Reste beim Abschalten, fehlenden Schutz fremder Routinen, ignorierte Uhrzeiten und übersprungene Folgetermine bei veralteter Replik. Neue Gegenproben erst rot. Der Store kennzeichnet neu hinzugefügte Blöcke, der Server bestätigt jedes ausgelöste Ereignis getrennt und verwirft pausierte Kandidaten. Auch die Schleifenwarnung erhält die feste ID. Bei fremder Routine immer Freigabe, Ablehnung geht schon vor dem Aufruf durch mcpRuleRefusal und zusätzlich durch die Prüfung nach Schema. Kalenderstand in der automatisch angelegten Tabelle server_routine_calendar. Ein abgelaufener Termin erhält einen Hinweis ohne verspätete Modellarbeit.
- Home hatte im ersten Test keine Karten, weil die kontrollierte Uhr außerhalb des sechsstündigen Zeitfensters der Store-Uhr lag. Beide Uhren in der Fixture gleichgestellt. 14 Server- und 106 Brain-Tests grün, einschließlich Empfang aus dem Sync, Neustart, getrennter Fehler, Ablehnung, abgelaufener Lease, Home, Inbox und Worker-Wiederholung über die gemeinsame AgentStore-Methode. Der AgentRunner-Test für den Worker und die feste ID auf zwei Geräten existieren schon. Echter IMAP-Eingang folgt in G4. Nächster Schritt sind Abschlussprüfung und PR.

- Zusätzlicher Rechtefall am laufenden Server mit echtem Werkzeug. Ein delegierter Agent bittet selbst bei allow based.* um eine einmalige Freigabe für eine Routine des Hauptagenten. Änderungen durch laufende Agenten ebenfalls nur nach Freigabe. 121 gezielte Prüfungen grün, zweites unabhängiges Review läuft.

- PR [#236](https://github.com/elija-7580/Based/pull/236) offen auf astra/agents-routines. Übergabe nach Fetch gelesen. Für G6 merken, dass die Aufnahme aus Task 2 als inbox mit Audio und Dauer kommt und eine Dateikopie keine Ablagebestätigung ist.

- Zweite unabhängige Prüfung hat die Reihenfolge Lauf vor Fortschreibung, den Ausfall vor dem ersten Kalenderdurchgang, den ersten Sync mit historischen Daten, die Kosten der Suche in Wartenden sowie Dauerfehler im Journal und Kalender beanstandet. Die drei neuen Gegenproben schlugen vor der Änderung fehl. Den gerade gestarteten --fast auf 13e4ce71 während der Typprüfung beendet, da dieser Stand mit den neuen Befunden nicht mehr zum Merge vorgesehen war. Kein Prüfschritt des neuen Stands wird ausgelassen.
- Der Zeitlauf meldet jetzt auch coveredThrough, die Kalenderprüfung startet ab Anlage der Routine und ein Fehler sperrt keine andere Regel. Alte Belege und Zeilen aus dem ersten Sync bleiben außen vor, die Suche verwendet den Schlüssel aus Routine und Ziel. Nach drei gescheiterten Zustellungen eines gespeicherten Ereignisses entsteht eine Fehlerkarte, solange das Speichermedium schreibbar bleibt. Journalfehler beim Quittieren verlassen die Timer-Funktion nicht mehr. 17 Server- und 107 Brain-Prüfungen grün, danach noch einmal grün mit alternativer Serverkonfiguration (Lazy und Property-Records) samt Altbeleg. Typprüfung und Lint grün. Drittes Review und vollständiger Schnellcheck als Nächstes.

- Die dritte Prüfung zeigte eine verspätete Capture-Seite, eine nachgehende Geräteuhr, eine Änderung des Auftragstexts nach dem Termin, dauernde Fehler bei einer Kalenderroutine und eine mögliche Umbenennung während einer Freigabe. Der Beleg wartet jetzt ereignisgesteuert auf die Seite. Kalender führen eine eigene Prüfzeit ab Aktivierung und speichern wiederholte Fehler als Lauf. Der abgedeckte Zeitraum gilt auch bei langsamer Uhr. Projektauflösung für Freigaben bindet die ID. Der letzte Autor einer Zeile zählt bei der Filterung. Der Produktivpfad ist in tasks/runtime.ts:71 an fireDueSchedule und im Worker an AgentStore.fireDueSchedule gebunden. claimSchedule bleibt nur der alte Ersatzweg. 126 Tests einschließlich Nichtnull-Budget, getrennter Lieferung nach 31 Minuten und abweichender Uhren grün.
- Grenze aus der Prüfung bleibt für den Sonderfall, dass ein Gerät ausschließlich einen Löschvermerk und einen veralteten Zeitplan besitzt. Der Löschvermerk enthält keine Daten über weitere zusammengefasste Intervalle. Die gelöschte ID wird nicht wiederhergestellt. Der Server schützt seit G3 seine Ausführungsdaten bei eingehenden Geräteänderungen. Das Format eines Löschvermerks bleibt unverändert.
