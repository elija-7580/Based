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
