# Übergabe Telefon

## Task 1
- P3 · Eingang. Die Transfer-ID aus saveCapture und captureFiling reichen für eine bestätigte Dateikopie. Für „inhaltlich abgelegt“ fehlt eine explizite Zielseiten-ID mit Abschlusszustand. Bitte im Scheduler und Worker bereitstellen. Ohne Beleg bleibt der Eintrag offen.
- P4 · Home. Bitte angeben, bis zu welchem Zeitpunkt eine Freigabe zurückgenommen werden kann. Eine schon ausgeführte Aktion lässt sich über die Ansicht allein nicht zurückholen.
- P8 · Sync. Die Abfolge start, claim, approve und redeem ist bekannt. Der sechsstellige Prüfcode setzt bereits ein Ticket voraus. Für Beitritt nur über einen Kurzcode fehlen Serverermittlung und Einlösung.

## Task 2
- P2/P4 · packages/database-ui/src/layouts/Table.tsx und apps/web/src/database/RowPeek.tsx. Bei variabler Touch-Zeilenhöhe müssen Virtualisierung und Trefferberechnung übereinstimmen. Gewünscht sind ein gemeinsamer Einstieg für Ansicht, Filter und Sortierung sowie ein Weg zum Öffnen ohne Titelfokus.
- P5 · packages/editor/src/blocks. Bitte eine Schnittstelle für Blockaktionen mit erhaltener Auswahl bereitstellen.
- P7 · apps/web/src/mail/MailScreen.tsx und die Detailansicht in apps/web/src/customers. Archivieren und Undo als Paar an die Telefonzeile geben, Rufnummer als Telefon- bzw. Nachrichtenlink anbieten.
- P2 · packages/database-ui/src/RowProperties.tsx. AccessLint meldet bei „Edit Genre“ eine Abweichung vom sichtbaren Wert. Bitte Feldname und Wert gemeinsam vorlesen lassen. In layouts/Table.tsx zudem aria-Attribute an den Größenreglern der Spalten prüfen. Der Auslöser der Telefonbreite bleibt html[data-phone].
- P2 · RowProperties.tsx und cells/CellView.tsx. Der Link in einer Relation ist ein Knopf innerhalb des Knopfs zum Bearbeiten. AccessLint meldet verschachtelte Ziele. Für getrennte VoiceOver-Aktionen das Bearbeiten auf den Namen links legen und verknüpfte Seiten rechts daneben anbieten. Der Telefonstil erweitert schon jetzt den Tippbereich zum Bearbeiten auf den Eigenschaftsnamen.

## P3 · Eingang und Aufnahme
- Task 1 · packages/brain/src/inbox/store.ts liefert höchstens 300 Benachrichtigungen. Für eine vollständige Warteschlange braucht es die offenen capture-Einträge unabhängig von der allgemeinen Obergrenze. „Done“ bricht laut apps/server/src/capture-filing.ts die Kopie ab. Ein inhaltliches Ablageziel fehlt weiterhin.
- Task 2 · apps/web/src/inbox/NotificationsScreen.tsx. AccessLint meldet beim eingebetteten „Mark done“ eine fokussierbare Aktion unter einer Rolle ohne zugängliche Kinder. Bitte als unabhängige Aktion anbieten und deutlich machen, dass das Abhaken auch eine ausstehende Kopie beendet. Die bestehende Meldung „Filed automatically“ bestätigt nur eine Kopie.
- Task 2 · apps/web/src/meeting/capture.ts. Bei Ausnahmen von MediaRecorder während der Einrichtung die Spuren freigeben und eine noch offene Berechtigungsanfrage abbrechen können. Beim direkten Telefoneinstieg übernimmt das voiceNote.ts. Für das reine Browser-Offline-Laden fehlen bei Kaltstart vorab verfügbare Module wie TasksScreen und NotificationsScreen. Die native Hülle liefert das gebaute Paket lokal aus.
- Stand 02:35 · #242 kündigt captureIdea an. Im Telefon werden „filed“ und eine vom Original verschiedene pageID gemeinsam ausgewertet. Die obige Anforderung an das inhaltliche Ziel ist damit abgedeckt, sobald der Server diesen Stand hat. Ohne Transkript bleibt eine Aufnahme abspielbar und wartet.

## P4 · Heute
- Task 1 · In apps/web/src/worker/client.ts gibt es completeDue(rowID), aber keine gleichwertige Änderung der Fälligkeit unter Beibehaltung von Uhrzeit, Zeitzone und Zeitraum. In packages/brain/src/agents/agentRunner.ts löst approve die wartende Anfrage sofort auf. Für Undo vor Ausführung die einzelne Entscheidung mit runID und callID kurz zurückhalten und beim Wechsel der Anfrage verwerfen.
- Task 2 · apps/web/src/screens/Home.tsx und apps/web/src/home/HomePreview.tsx. Bitte den Freigabezustand samt Rücknahme in allen Einstiegspunkten abbilden und bei Fälligkeiten die Datumsaktion an die Vorschau geben. Für einen abgeschlossenen Lauf sind es zwei Tipps über die Vorschau. Die Detailansicht ist in Chromium bei 390 px um 96 px zu breit.
- Stand 04:18 · #242 ist auf main. Die oben beschriebenen Änderungen am Telefoneingang und an den Eigenschaften sind nur Entwürfe auf astra/phone-capture und astra/phone-databases.

## P5 · Blockeditor
- Die oben angefragte Schnittstelle für das Telefon ist vorerst entbehrlich. BlockEditor.tsx nimmt Einfügen und Undo über beforeinput sowie Einrücken, Ausrücken und Aufgabe über seine bestehenden Tastaturbefehle an. Die Namen der Feld- und Menüklassen sind in phone-writing.spec.ts abgesichert. Wenn sich der Editor ändert, diese Tests mitlaufen lassen.
- Feinschliff · Seitenkopf (UX/Polish, S). AccessLint meldet beim Öffner der Seitenleiste in der Shell aria-description. Die Aktionen „Add icon“ und „Add cover“ am Seitenanfang haben eine Höhe von 32 px. Die Checkbox im Aufgabenblock misst 16 px. Auf der Telefonleiste steht eine größere Alternative mit 44 px zur Verfügung, solange die Tastatur offen ist.

## P6 · Navigation
- Task 2 · apps/web/src/components/Sidebar.tsx liest die Höhe in rowHeight einmal aus space-6, gibt sie an VirtualList und setzt die Positionen einzeln. Die Baumzeile misst 32 px. Für eine gemeinsame mobile Zeilenhöhe muss die Berechnung bei Wechsel von TINY_WINDOW erneut laufen. Auch die Schaltflächen zum Aufklappen und für Seitenaktionen benötigen getrennte 44-px-Flächen. Der Desktopknopf zum Ausblenden setzt eine dauerhafte Präferenz, im Telefonbaum muss er nur die angeheftete Ebene schließen. In apps/web/src/App.tsx ist Sidebar auf dem Telefon nur bei der Route page eingebunden. Für Bereichslisten außerhalb des Editors den vorhandenen areaSlot erreichbar machen.
- Task 2 · packages/ui/src/astryx/index.tsx. BasedDialog, BasedMenu und BasedPopover brauchen einen gemeinsamen Modus mit der verfügbaren Höhe, Fokus im Blatt, Rückkehr zum Auslöser und gleichwertigem Schließen per Touch. apps/web/src/components/QuickFind.tsx, NewPalette.tsx und Sidebar.tsx erzeugen außerdem eigene Ebenen. Abgleich von Fokus, Position und Schließen dieser Ebenen ist größer als ein schmaler Einhängepunkt. Eine alleinige Änderung der Umrisse per CSS würde die Bedienung darunter offen lassen.
