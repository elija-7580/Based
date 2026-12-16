# Transkripte in Based

Die Web-App, das Web-Frontend auf dem Mac und die iOS-App verwenden dieselben Meeting-Blöcke. Die zugehörige Aufnahme, Notizen, Zusammenfassung und das Transkript bleiben getrennt.

## Von der Aufnahme zum Text

- Öffne eine Sprachnotiz der Apple Watch im Eingang und wähle **Transcribe**. Die App fragt für diese Aufnahme nach. Beim Öffnen der Vorschau wird kein Audio zur Transkription gesendet.
- Öffne eine vorhandene Aufnahme unter **Meetings** und wähle **Transcribe recording**. Ist kein Dienst eingerichtet, führt **Turn on transcription** zu den Meeting-Einstellungen.
- Die App wählt den verfügbaren Based-Transkriptionsdienst. Auf dem Mac hat der lokale Dienst Vorrang. Ein verbundener Based-Server kann die Aufnahme mit whisper.cpp verarbeiten. Auf dem iPhone ist dazu ein erreichbarer Dienst nötig. Die Watch kann unabhängig davon über **Dictate or type** bereits erkannten Text übertragen.
- Eine Mikrofonaufnahme benötigt die entsprechende Systemfreigabe. Eine laufende automatische Transkription, eine eingestellte Warteschlange und eigene Meeting-Routinen behalten ihre jeweilige Konfiguration. Für die neu hinzugefügte Aktion im Eingang ist eine explizite Bestätigung erforderlich.
- Sprecherangaben aus einer Datei bleiben erhalten. Die Qualität der Spracherkennung und eine automatische Unterscheidung der Sprecher hängen vom verfügbaren Dienst ab.

## Import und Export

Wähle im geöffneten Meeting **More → Import transcript…**. Das funktioniert auch in einem Meeting ohne Aufnahme. Die Datei wird lokal gelesen. Prüfe Dateiname, Anfang des Texts und Anzahl der Segmente vor dem Import. Ein vorhandenes Transkript wird erst nach **Replace transcript** ersetzt. Dieser Schritt ist nicht rückgängig zu machen. Eine frühere Zusammenfassung und Links zu bestimmten Passagen können danach veraltet sein. Mit **Export transcript…** kannst du vorher eine Kopie sichern.

| Format | Inhalt und Grenzen |
| --- | --- |
| TXT | UTF-8, eine Äußerung pro Zeile. Optional stehen am Anfang Zeitmarken wie `[00:01:04.000 --> 00:01:06.500]` und ein Sprechername mit Doppelpunkt. Unmarkierte Zeilen haben keine ermittelte Abspielposition. |
| SRT | Zeitangaben mit Millisekunden, fortlaufende Nummern und optionaler Sprechername als Text. |
| WebVTT | Zeitmarken und Sprecher über Voice-Tags. Layout, Styles und Kommentare werden beim Import verworfen. |
| JSON | Version 1 mit Segmenten, Sekunden ab Aufnahmebeginn, Text und optionalem Sprecher. Empfohlen für einen erneuten Import mit Zeitmarken. |
| Markdown | **More → Export as Markdown** exportiert den Bericht mit Zusammenfassung und Transkript. |

Beispiel für eine JSON-Datei

```json
{
  "version": 1,
  "segments": [
    { "start": 1.2, "end": 3.5, "speaker": "Alex", "text": "Die Entwürfe sind fertig." }
  ]
}
```

Der Import unterstützt UTF-8-Dateien bis 4 MB und bis zu 30.000 Segmente. SRT und WebVTT brauchen Anfangs- und Endzeiten. Vorläufige Erkennungsfragmente werden beim Export ausgelassen. Ein Export enthält keine Audiodatei. Die Aufnahme gibt es separat unter **Download recording**. Auf dem iPhone öffnet sich für den Export der Systemdialog zum Teilen und Sichern.

## Arbeit mit dem Agenten

**Ask Based** bittet den Agenten, die Notizen zu lesen, über `read_meeting` alle verfügbaren Transkriptseiten abzurufen und Entscheidungen, offene Fragen und die nächsten Schritte mit Quellen zu nennen. Der Auftrag fordert keine Änderungen oder Nachrichten an. Die tatsächlich gelesene Textmenge hängt von den verfügbaren Werkzeugen und Modellgrenzen ab. Über **Add task** kannst du eine belegte Passage gezielt in eine Aufgabe übernehmen.

Automatische Vorschläge für neue Einträge lassen sich gesondert unter **Settings → Notifications → Inbox captures** einschalten. Der Server benötigt ein Projektmodell über `BASED_PROJECT_MODEL`. Die Zustimmung gilt für den Workspace und das ausgewählte Modell. Der Dienst verwendet Dateinamen und bis zu 6.000 Zeichen Text, vorhandenen OCR-Text oder das fertige Transkript. Er lädt keine Bilder oder Audiodateien ins Projektmodell. Das Verschieben oder Speichern einer Datei bleibt eine eigene Aktion mit Bestätigung. Beim Ausschalten werden laufende Anfragen abgebrochen. Bereits an ein Modell übergebener Text lässt sich dadurch nicht zurückholen.
