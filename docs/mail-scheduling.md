# Mails planen und den Versand zurücknehmen

Öffne in **Mail** eine neue Nachricht, eine Antwort oder eine Weiterleitung. Unter **Delivery** wählst du den Zeitpunkt. Auf einem Server mit dauerhaft gespeichertem Postfach gilt zunächst eine Wartezeit von zehn Sekunden.

| Auswahl | Wirkung |
| --- | --- |
| 10 s to undo / 30 s to undo | Der Server wartet ab Annahme des Auftrags. **Undo** bricht den Versand ab und öffnet den Entwurf erneut, sofern das Schreibfenster frei ist. |
| Send later | Wähle **In one hour**, **Tomorrow at 09:00** oder gib Datum und Uhrzeit ein. Prüfe die angezeigte Zeitzone und bestätige mit **Schedule**. |
| Send now | Based übergibt die Nachricht sofort an den Mailanbieter. Danach ist kein Rückruf möglich. |

Unter **Scheduled** siehst du alle Konten dieses Servers. **Cancel send** ist möglich, solange der Auftrag wartet. Zum Verschieben erst abbrechen und über **Edit copy** eine Kopie mit neuem Termin planen. Abgebrochene und vor der Übergabe gescheiterte Nachrichten bleiben sieben Tage lang bearbeitbar. Die Kopie enthält den bestätigten Text einschließlich Signatur und Anhängen. Eine Änderung am Text verwirft die frühere HTML-Fassung. Prüfe vor dem Hinzufügen einer anderen Signatur den bisherigen Text.

**Der Based-Server muss zum Versand laufen.** Die Web-App darf geschlossen sein. Bei einem lokalen Server auf dem Mac muss der Mac wach sein. Nach einem Neustart holt Based höchstens 15 Minuten verspätete Nachrichten nach. Bei größerer Verspätung, einem pausierten Konto oder einer geänderten Absenderadresse oder SMTP-Verbindung bleibt die Nachricht zur Prüfung stehen. Bei „Check Sent“ kann der Anbieter die Nachricht bereits angenommen haben. Prüfe den Gesendet-Ordner und frage gegebenenfalls beim Empfänger nach. Based schickt solche Aufträge nie automatisch erneut ab.

Die App liest die lokale Zeitzone beim Planen, zeigt den UTC-Versatz bzw. die Zonenbezeichnung an und speichert den Zeitpunkt absolut. Reisen ändern den Auftrag nicht. Bei einer doppelt auftretenden Uhrzeit im Herbst gilt die erste der beiden Zeiten. Nicht existente lokale Uhrzeiten im Frühjahr werden abgewiesen. Der Server akzeptiert Termine zwischen fünf Sekunden und 365 Tagen im Voraus.

## Daten und Betrieb

Der Auftrag gehört zu genau einem Based-Server. Alle Geräte, die dasselbe Postfach auf diesem Server verwenden, sehen dieselbe Liste. Die App fragt die Fähigkeit über das Feld `delivery` je Konto ab. Ältere Server und Server mit flüchtigem Schlüssel unterstützen nur sofortiges Senden. Die an den Sofortversand gekoppelte Erledigung eines Anruf-Tasks setzt **Send now** voraus. Für Agenten und die gesonderte Freigabe vorbereiteter Antworten gibt es keinen zusätzlichen Versandweg.

Die Tabelle `mail_delivery` in `<db>.mail.sqlite` speichert die bestätigte Nachricht mit Empfängern, Signatur, Antwortbezug und ausgewählten Anhängen sowie eine getrennte Kurzfassung jeweils mit AES-256-GCM. Die Zuordnung sichert Kennung, Konto, Termin und Zeitzone ab. Der Schlüssel liegt in `<db>.mail.key`. Ohne diese beiden Dateien gehen geplante Nachrichten verloren. Das Entfernen eines Kontos löscht dessen Aufträge. Die Warteschlange ist kein Teil des Workspace-Syncs. Verwende eine einzige aktive Serverinstanz mit diesem Postfach und starte keine alte Datenbankkopie als zweiten aktiven Server.

Der Server behält höchstens 500 Aufträge mit Inhalt und insgesamt 512 MiB verschlüsselte Nutzdaten. Nach SMTP-Annahme löscht er den Inhalt des Auftrags. Der übliche IMAP-Abgleich und die Kopie in „Gesendet“ bleiben davon unabhängig. Hat der Mailserver nur einzelne Empfänger abgelehnt, gilt der Auftrag als gesendet und nennt sie im Grund. Die Übersicht zeigt erledigte Aufträge sieben Tage. Anschließend entfernt die Bereinigung Inhalt und Kurzfassung, nach 366 Tagen auch die technischen Kennungen zur Erkennung wiederholter Anfragen.

| Schnittstelle | Ergebnis |
| --- | --- |
| `POST /mail/v1/delivery` | Auftrag mit UUID, `input` und `timing` mit IANA-Zone und entweder `at` in Unix-Millisekunden oder `delay` von 10 oder 30 Sekunden |
| `GET /mail/v1/delivery` | Kurzfassungen aller aktiven und kürzlich abgeschlossenen Aufträge |
| `DELETE /mail/v1/delivery/:id` | Atomarer Abbruch eines wartenden Auftrags |
| `GET /mail/v1/delivery/:id/copy` | Vollständige Kopie nur für abgebrochene oder nachweislich ungesendete Nachrichten |

Alle vier Routen erfordern Besitzerzugriff. Wiederholte Anfragen mit derselben UUID und gleichem Inhalt liefern den vorhandenen Auftrag. Dieselbe UUID mit geändertem Inhalt ergibt HTTP 409. Vor SMTP beansprucht der Server den Auftrag atomar. Ein Absturz während der Übergabe führt beim nächsten Start zu „Check Sent“. SMTP bestätigt die Annahme durch einen Server. Ob die Nachricht das Zielpostfach erreicht, kann Based daraus nicht ableiten.
