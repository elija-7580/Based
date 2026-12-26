# Chat und geplante Aufgaben

Stand 21. Dezember 2026. Die Beispiele verwenden ein lokales Testprofil und simulierte Antworten.

## Vom Gespräch zum Auftrag

Im Chat öffnet **Schedule** den aktuellen Entwurf. Das Kalendersymbol an einer eigenen Nachricht übernimmt genau diesen Text. Mit `/schedule Aufgabe` und Enter öffnet sich dieselbe Vorschau. Abbrechen und Speichern lassen den Entwurf stehen. Im Projektchat übernimmt **Schedule** zusätzlich die Projektzuordnung.

Der erste Vorschlag ist morgen um 09:00 Uhr am aktuellen Ort, einmalig. Zur Wahl stehen auch täglich, werktags, wöchentlich und monatlich. Die Vorschau berechnet den nächsten Termin mit dem Scheduler von Based. Die Zeitzone wird gespeichert. Bei einem Monatstag wie dem 31. überspringt die Planung kürzere Monate. Einmalige Termine in einer Zeitumstellungslücke oder in der Vergangenheit werden abgewiesen.

Mit **Schedule** im Dialog oder ⌘/Strg+Enter wird ein Eintrag in Agents → Routines gespeichert. Dort stehen Bearbeiten, Pausieren, Fortsetzen, Sofortstart, Verlauf und Löschen bereit. **Manage schedule** zeigt direkt auf die neue Zeile. Die Ergebnisse stehen unter Agents → Runs. Weitere Auslöser wie Kalendereinträge und Änderungen an Tabellen bleiben in Routines.

Der Agent erhält die überprüfte Anweisung. Der Chatverlauf, ungesendete weitere Entwürfe, Anhänge und der aktuelle Seitenkontext werden dabei nicht kopiert. Der Agent arbeitet mit seinen eigenen Berechtigungen und seinem Aufgabenmodell. Die Anzeige von Modell und Ausführungsort ist eine Momentaufnahme. Bei erkennbaren API-Kosten verlangt der Dialog eine Bestätigung. Änderungen der späteren Serverkonfiguration oder der Konten können die Ausführung beeinflussen. Ohne ausführenden Server muss Based mit einem eingerichteten Modell geöffnet sein.

## Lesen und eingreifen

- Beim Schreiben bleiben Modell und Berechtigungen an der Eingabe. ⌘/Strg+Umschalt+M öffnet die Modellsuche. Die ChatGPT-Stufen sind auch über fast, balanced und deep auffindbar. Ein Modellwechsel wirkt ab der nächsten Antwort in den Chats auf diesem Gerät.
- Die Statuszeile zeigt den aktuellen Schritt und die seit der Anfrage vergangene Zeit, einschließlich Wartezeit. Sie verwendet nur gemeldete Ereignisse. Die Detailansicht zeigt die vorliegenden Modellangaben, den gemeldeten Verbrauch und die einzelnen Schritte. Bei einer reinen Textantwort öffnet das Modellsymbol diese Angaben.
- **Show agent details** in den Darstellungseinstellungen legt die Voreinstellung fest. Erfolgreiche, bekannte Lesevorgänge lassen sich ausblenden. Freigaben, Fehler, Schreibaktionen und Undo bleiben sichtbar.
- Beim Zurückscrollen bleibt die Leseposition erhalten. **Jump to latest** schaltet das Mitlesen wieder ein. Wartet eine Freigabe, heißt die Aktion **Review request**. Die Freigabe erfordert einen eigenen Schritt.

## Vergleich und Auswahl

| Vorbild | Konsequenz für Based |
| --- | --- |
| [ChatGPT Tasks](https://help.openai.com/en/articles/10291617-scheduled-tasks-in-chatgpt) und [Gemini Schedules](https://support.google.com/gemini/answer/17094710?hl=en) | Einmalige und regelmäßige Aufträge aus dem Gespräch heraus. Die bestehende Routinenliste bleibt die gemeinsame Verwaltung. |
| [Claude Cowork](https://support.claude.com/en/articles/13854387-schedule-recurring-tasks-in-claude-cowork) | Vor dem Speichern sind Anweisung, nächster Termin und Ausführungsort überprüfbar. |
| [Claude Modell und Aufwand](https://support.claude.com/en/articles/8664678-change-the-model-effort-and-thinking-settings) und [ChatGPT Release Notes](https://help.openai.com/en/articles/6825453-chatgpt-release-notes) | Geschwindigkeit und Denktiefe in der vorhandenen Modellauswahl erklären. Nur die vom Anbieter unterstützten Stufen anbieten. |
| [Claude Artifacts](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them) | Die am 21. Dezember integrierte Arbeitsfläche für Artefakte bleibt neben dem Chat. |

Die Suchfunktion, Favoriten und Kostenbestätigung vom 20. Dezember bleiben im gemeinsamen Modellwähler. Die am 21. Dezember ergänzten Geräteaktionen stehen neben der Planung. Umschalt+Tab aus dem Entwurf erreicht weiterhin die Modelleinrichtung.

## Position der Bedienelemente

| Ort | Ständig sichtbar | Bei Bedarf |
| --- | --- | --- |
| Kopf und Seitenleiste | Aktueller Chat und neuer Chat | Verlauf, Suche, Modellvergleich und Einstellungen |
| Nachricht | Eigener Text und Antwort | Am eigenen Text stehen Kopieren, Planen und Bearbeiten. Unter der Antwort liegen unter anderem Kopieren, Neu erstellen und weitere Aktionen. |
| Agent | Laufender Schritt und Dauer, Freigaben, Änderungen und Fehler | Erfolgreiche Lesevorgänge und Modellverbrauch hinter dem Pfeil. Quellen bleiben im Bericht. |
| Eingabe | Modell, Berechtigungen, Planen und Geräte, soweit verfügbar | Mit `/` zu Befehlen, mit `@` zum Kontext. Während einer Antwort lassen sich Nachrichten einreihen oder sofort senden. |
| Projektchat | Projekt und Planung direkt am Eingabefeld | Die Planung speichert den Projektbezug. Normale Nachrichten bleiben einzelne Projektaufträge. |

Die gelbe Linie kennzeichnet weiterhin die Antwort des Agenten. Lesetext und Eingabe nutzen die gemeinsamen Schriftgrößen. In der schmalen Ansicht brechen die Felder des Zeitplans um. Die Reihenfolge der Felder bleibt gleich.

[Antwort im Vollbild](screens/archive/web-chat-focus-answer-light-1280.png) · [Geöffnete Details](screens/archive/web-chat-focus-details-dark-1280.png) · [Planung im kleinen Fenster](screens/archive/web-chat-focus-schedule-light-900.png) · [Planung am Handy](screens/archive/web-chat-focus-schedule-dark-390.png)
