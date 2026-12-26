# Based Next · Arbeitsplan und Abnahme

Dieser Plan ergänzt [Bedienung und Systemgrenzen](workspace-operations.md). Die Abnahme folgt den Arbeitsabläufen. Tests mit Beispieldaten, Tests mit einem lokalen Server und der Betrieb mit persönlichen Konten werden getrennt ausgewiesen.

## P0 · Vom Eingang zum Ergebnis

| Bereich | Abnahmekriterium |
| --- | --- |
| Hintergrundbetrieb | Eine neue Mail führt bei aktivierter Routine zu einer verknüpften Aufgabe, einer Antwortvorlage und gegebenenfalls einem Terminvorschlag. Vor externen Aktionen werden Befugnisse geprüft. Wiederanlauf, Wiederholung, Terminkonflikt, Ablehnung und Verlust der Verbindung sind berücksichtigt. |
| Aufgaben | Aufträge in Agents, Squads, Seiten, Tasks, Datenbanken und Whiteboards inline erteilen. Automatisch zuweisen, Empfänger vor dem Senden wechseln, Auftrag und Ergebnis wiederfinden. Bestehende Zeile behalten. Fragen an den Hauptagenten bleiben möglich. |
| Datenmodell | Seiten und Datenbankzeilen bleiben die Quelle. Freie Typen, eigene Eigenschaften und Ansichten, Farbe, Stern, Einbettung und Agentenwerkzeuge. Kontakt- und Firmendaten weiterhin nutzbar, Zuordnung auch für eigene Datenbanken mit Vorschau, mehrdeutigen und manuellen Werten. |
| Zugänge | Anbieter gruppiert, Zahl der Anmeldungen und getrennte Rechte erkennbar. Google Mail, Kontakte und Workspace-Werkzeuge. Apple Mail, Kalender, Kontakte und freigegebene Ordner. Agentenzugriff, Widerruf und erneutes Verbinden prüfen. |
| Betrieb | Modellwahl in Home und Chat, Einrichtung lokaler Modelle, Lauf ohne Modell, Serverstart und Geräteverbindung prüfen. Getrennte Nachweise für Testserver, produktive Konten, signierte Desktop-App und physisches Zweitgerät. |

## P1 · Nutzung im Alltag

- Home mit persönlichem Startziel und eigener Übersicht. Liste neben dem Hauptagenten, Freigaben, Tagesplan, Fortschritt, Briefing und konfigurierbare Bereiche. Keine doppelten Fußleisten. Tagesdemo und Livebetrieb getrennt halten.
- Sidebar ohne Logo, Einstellungen im ganzen Fenster, anklickbarer Pfad, dezente Mehrfachauswahl. Erstellen und Suche abgesetzt und anpassbar. ⌘N mit direkter Aktion und Sortieren. ⌘K, kurze Trefferliste, bei gehaltenem Modifier Hinweise am Ziel. Schrägstrich in der Seitenansicht und Seitenaktionen im Kontext.
- Kalender mit Tages- und Wochenansicht, Navigation und Bearbeitung per Tastatur, überlappenden und ganztägigen Einträgen, Calls und Notizen. Kleine Displays mit Touch und Tastatur prüfen.
- Memory mit lokaler semantischer Suche, Wiederanlauf, Sichtbarkeit und Widerruf. Suche über mehrere Quellen mit verspäteten Ergebnissen prüfen. Dichte Graphen auf Auffindbarkeit und Navigation testen.
- CRM in Library. Eine Beschränkung der Lead-Ansicht auf das Web bleibt zur Entscheidung offen.

## P2 · Freigabe

Abhängigkeiten, Laufzeit und Verhalten bei großen Beständen prüfen. Geänderte Oberflächen in beiden Farbschemata auf Desktop und Telefon aufnehmen, Abweichungen mit Regressionstest beheben. Vor dem Merge den geprüften Commit mit main abgleichen. CI, Veröffentlichung, Notion und verbleibende Betriebsgrenzen mit Nachweisen festhalten.

## Prüfstand vom 21. Dezember 2026

Die zugehörigen Aufnahmen tragen das Präfix `web-p0-` in [screens/archive](screens/archive/). Es sind isolierte Testprofile. Die Daten zu Partnern, Terminen, Pflanzen und Konten sind Beispiele.

| Prüfung | Ergebnis |
| --- | --- |
| Lokaler Server | 72 Tests in 11 Dateien. Darunter IMAP und SMTP mit lokalen TLS-Testservern, Konto- und Kontaktabgleich, Neustart, Widerruf, doppelte Zustellung, Terminfreigabe und Konflikte. Kalenderprüfung und Eintrag betreffen den Based-Kalender. Antworten bleiben Entwürfe. |
| Datenbanken | Über Agentenwerkzeuge zwei Datenbanken mit eigenen Eigenschaften erstellt, abgeglichen und eingebettet. Drei eindeutige Zuordnungen. Nach Änderung der Bodenart und Reload zeigte der Link auf den neuen Datensatz. Mehrdeutigkeit und manuelle Verknüpfungen separat getestet. |
| Lokale Suche | E5 fand mit einer deutschen Anfrage die englische Erinnerung außerhalb der ersten 40 Einträge. Nach erneutem Öffnen bleibt die Freigabe aus. Die Indexdatei wurde wiederverwendet und bei Widerruf gelöscht. Dies betrifft recall_memories im Chat. |
| Aufträge | Die Vorschau wählte für Research den Agenten Ada und für Editorial das Team. In Mail schloss Escape zuerst den Lesebereich. Die Eingabe verarbeitet die Taste jetzt selbst. Die mobile Zeile für die Teamleitung und der Einstieg zum Lauf sind ohne Hover lesbar. |
| Home | Der Fortschritt bezieht sich auf die aktuelle Liste. Ein Klick öffnet die erste passende Zeile in der Vorschau. Nach dem Wechsel zu Agents verschwindet der unzutreffende Zähler. |
| Kalender | In einer schmalen Monatsansicht blieb der markierte Tag außerhalb des Ausschnitts. In WebKit blieb beim Zurückkehren aus den Notizen der alte Dialog offen. Beide korrigiert. Der Kalender erhält die Pfeiltasten vor der allgemeinen Navigation. |
| Verbindungen | Die Darstellung im Einstellungsfenster lud die Mailstile zunächst erst nach Besuch des Postfachs. Styles und Feldränder bei 900 × 600 korrigiert. Der Test des gemeinsamen Google-Zugangs nutzt simulierte Antworten. |

**Checkliste** · Geprüft in Chromium und WebKit, zusätzlich Aufnahmen in Hell und Dunkel bei 1280 × 820, 900 × 600, 1728 × 1000 und 390 × 844. Behoben wurden die oben aufgeführten Bedienfehler. Offen bleiben persönliche Anbieterfreigaben, Systemdialoge auf einem Mac, physisches Pairing und der Betrieb eines dauerhaft erreichbaren Servers. Die Freigabe für diese Runde umfasst den lokalen Server mit Testkonten.

### Zusätzlicher Modelltest mit einer Testmail

Ein lokaler Qwen-3-Server mit 1,7 Milliarden Parametern erhielt über den Ollama-kompatiblen Anschluss eine englische Anfrage für den 10. März 2027 von 10.00 bis 10.30 Uhr mit UTC+01. Die erste Modellantwort enthielt eine Zusage, aber keinen strukturierten Vorschlag. Es wurde nichts versendet. Die Routine fordert bei eingeschalteter Kalenderprüfung nun eine explizite Entscheidung. Bei fehlender Zeitangabe ist der Wert null zulässig. Ein ganz fehlendes Feld wird bei neuen Antworten als Fehler behandelt. Zeitangaben mit expliziter Zone dürfen ohne Sekunden vorliegen. Bei einem Vorschlag ersetzt der Server den freien Text durch einen neutralen Entwurf auf Deutsch oder Englisch.

Die Wiederholung im isolierten Serverprofil ergab eine Aufgabe, einen neutralen Entwurf und eine Freigabe mit beiden korrekten Zeitstempeln. Vor Freigabe gab es keinen Termin, nach der Testfreigabe einen. Die Testmailbox registrierte keinen Versand. Das Ergebnis gilt für diesen Prüffall. Gerade bei kleinen Modellen weiterhin Zeit, Zeitzone und Entwurf prüfen. Die Tests für fehlende Entscheidungen, einen ausdrücklichen Nullwert und unerwünschte Zusagen liegen in `apps/server/test/mail-routines.test.ts`.

### Nachprüfung der Auswahl und der Agentenwerkzeuge

Beim Ziehen über eine Seite mit 300 Blöcken führte die Rundung der Markierung über benachbarte Zeilen zu wiederholten Stilberechnungen. Die Markierung hat nun gerade Enden. Die letzte Messung der Scrollposition erfolgt vor dem Zeichnen. Im Chromium-Test sank das 95. Perzentil von 115,8 auf 21,2 ms. Am unteren Fensterrand scrollte die Auswahl in Chromium und WebKit weiter und ließ sich mit Escape abbrechen. Die Aufnahmen in Hell und Dunkel heißen `web-p0-marquee-*`.

Der abschließende Lauf mit dem lokalen Server umfasst 74 Fälle in elf Dateien und separat 36 MCP-Tests. Die kompakte Werkzeugliste bleibt einschließlich der Abgleichvorschau unter der bisherigen Grenze. Der Test für den Textfilter setzt jetzt zwei Erinnerungen voraus und prüft nach einem fehlgeschlagenen Modelldownload den tatsächlichen Treffer. Der Test der Bereichskürzel unterscheidet das globale Ziel Agents vom gleichnamigen Reiter.

### Zuweisung mit Gerätewahl

Nach der Zusammenführung mit der Gerätewahl am lokalen Testserver geprüft. Die Auswahl des Empfängers und die optionale Bindung an einen Rechner sind unabhängig. Der Test weist die Aufgabe dem Bürorechner und eine Routine dem MacBook zu. Die Routine bleibt auch bei ausbleibendem Gerätesignal gebunden, bis sie auf Automatic zurückgestellt wird. Bei 390 Pixeln war der Name des Hauptagenten abgeschnitten. Die Aktionen stehen nun auf einer separaten Zeile. Der Hinweis bei fehlendem Servermodell führt aus der Zuweisung direkt in die Modelleinstellungen. Aufnahmen unter `web-p0-assignment-*`.

### Seitenleiste mit 5.000 Seiten

Beim schnellen Scrollen in WebKit lagen drei lokale Messungen des 95. Perzentils bei 35, 37 und 29 ms. Die Seitenleiste hält jetzt drei zusätzliche Zeilen je Richtung im DOM. Andere Listen bleiben unverändert. In derselben Ansicht sank die größte Zahl gleichzeitig gerenderter Zeilen von 25 auf 15, die Werte lagen im Vergleichslauf bei 28, 32 und 31 ms. Das Zeitbudget von 34 ms und der Test für die letzte Seite bleiben bestehen.

### Nachprüfung des persönlichen Betriebs

- **Agents → Memory → Allow this session** erlaubt die lokale Suche auch für Schreibkontext und automatische Agentenläufe. Die Auswahl kann an das gewählte KI-Modell gehen. Nach Sitzungsende ist die Freigabe wieder aus. Revoke entfernt den lokalen Index.
- Der Server verwendet für automatische Läufe nur mit `BASED_AGENT_MEMORY_VECTORS=1` den bereits eingerichteten lokalen Suchindex. Er lädt dafür kein Modell herunter. Favoriten bleiben vorne. Ein Lauf sieht nur aktive, ihm zugeordnete und im Projekt erlaubte Fakten. Nach 1,5 Sekunden ohne Ergebnis gilt die bisherige Sortierung. Die Obergrenzen bleiben bei zwölf Fakten und 2.400 Zeichen.
- [Google einrichten](../mail-google.md) beschreibt die gemeinsame Anmeldung. Im Test wurden die Google-Antworten simuliert. Ohne aktives Konto, bei fehlender Zustimmung oder nach Entzug erhält das Werkzeug keinen Zugang.
- Der Wiedergabetest wartet auf die Registrierung der konkreten Zielseite. Die Prüfung von Text und Schreibmarke bleibt bestehen.
- Checkliste: Freigabe und Google-Einrichtung in Hell und Dunkel bei 390, 900, 1280 und 1728 Pixeln geprüft. Lokale Testaufnahmen unter `web-google-joint-*` und `web-memory-context-*`. Die Tests mit Linux-Browsern bestätigen keine physischen Geräte oder Anbieteranmeldungen.

### Agenten im Alltag prüfen

- Unter **Agents → Edit agent → Write targets** begrenzt „Allow only selected targets“ die zulässigen Ziele. Eine leere Auswahl sperrt alle Ziele. Die Option auszuschalten stellt das Standardverhalten wieder her. Beim Hauptagenten gilt dieselbe Auswahl in den Einstellungen. Für eine Datenbank kann ein leeres Ergebnisfeld ausgewählt werden.
- Vor einer Wiederholung prüfen die Oberfläche und der Worker den Lauf. Bei einem begonnenen Schreibversuch zeigt Based den Grund für die Sperre. Ein gestoppter Unteragent oder Zeitplan ohne solche Sperre kann manuell neu gestartet werden. Alte Ansichten können keinen zweiten Start derselben Version auslösen.
- Eine verknüpfte GitHub-Aufgabe zeigt Repository, Nummer und Titel. Erst „Close issue on GitHub“ bestätigt den Abschluss. Der Browser-Test verwendet ein lokales Test-Repository mit simulierter GitHub-Antwort und prüft Abbrechen sowie einmaliges Bestätigen.
- Die Liste der Routinen zeigt die konfigurierte Zeitzone, verpasste Ausführungen und den nächsten passenden Servertermin im bekannten Kalenderfenster.
- Checkliste: Geprüft wurden Schreibziele und die GitHub-Vorschau in Hell und Dunkel bei 390, 900, 1280 und 1728 Pixeln. Behoben wurde der fehlende Neustart nach einem manuellen Stopp. Offen bleiben die Abnahme mit eigenen Konten und auf physischen Geräten.
