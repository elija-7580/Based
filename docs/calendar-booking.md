# Freie Zeiten teilen und Termine buchen

Unter **Calendar → Share availability** zeigt Based die freie Zeit der geöffneten Woche. Dauer, Arbeitszeiten und Wochenenden sind einstellbar. Klappe einen Tag auf, um einzelne Uhrzeiten auszuwählen. Ausgeblendete Kalender bleiben bei der Berechnung berücksichtigt.

**Copy times** kopiert nur die ausgewählten Zeitfenster mit Dauer und Zeitzone. Das funktioniert auch ohne Server. Falls Kalender fehlen, prüfe die kopierten Zeiten vor dem Teilen.

## Einen Buchungslink anlegen

1. Den Arbeitsbereich mit dem Based-Server synchronisieren. Der Hauptzugang und gekoppelte Geräte dürfen Links erstellen und widerrufen. Gäste haben keinen Verwaltungszugriff.
2. Einen öffentlichen Titel eingeben. Standardmäßig schließt der Link nach der ersten Buchung. Für mehrere Gäste diese Option ausschalten.
3. **Create link** wählen, danach **Copy link**. Der vollständige Link ist nur in diesem Dialog sichtbar. Teile ihn gezielt mit den gewünschten Personen. Jede Person mit dem Link kann einen angezeigten Termin buchen.
4. Unter **Manage links → Revoke** den Zugang bei Bedarf sperren. Eine Sperre lässt bestätigte Termine bestehen. Der Link endet spätestens zum Beginn des letzten angebotenen Zeitfensters.

Gäste sehen den Titel und die verfügbaren Zeiten in der Zeitzone ihres Geräts. Nach der Bestätigung können sie eine Kalenderdatei herunterladen. Based speichert den Namen und die E-Mail-Adresse im Termintitel des gemeinsamen Based-Kalenders. Es gibt keine automatische E-Mail, keine Prüfung der E-Mail-Adresse und keinen Schreibzugriff auf externe Kalender.

## Server und Datenschutz

Für die Buchungsseite muss `BASED_SHARE_URL` auf die erreichbare HTTPS-Adresse des Based-Freigabezugangs zeigen. Beim separaten Freigabeport mit `BASED_SHARE_PORT` nur den eingeschränkten Zugang hinter HTTPS bereitstellen. Die Inbetriebnahme des Servers allein veröffentlicht keine Adresse. Ein privater Zugang funktioniert für Personen im selben erreichbaren Netz.

Der Link trägt ein zufälliges Geheimnis im URL-Fragment. Die Seite entfernt es aus der Adresszeile und überträgt es nur im Anfragekörper an denselben Server. Die Linktabelle enthält ausschließlich den Hash des Geheimnisses, Zeitfenster, Titel, Zeitzone, CalDAV-Kontokennungen und Buchungseinstellungen. Verwaltung und Kalenderdaten sind über das öffentliche Tor nicht abrufbar.

Der Server prüft den Based-Kalender und eingerichtete CalDAV-Konten beim Erstellen und erneut unmittelbar vor der Buchung. Bei fehlgeschlagener CalDAV-Prüfung stoppt die Buchung. Lokale iCalendar-Abos sind eine Momentaufnahme beim Erstellen. Noch nicht synchronisierte Änderungen und gleichzeitige Änderungen bei externen Anbietern kann der Server nicht ausschließen. Bei Änderungen an einem lokalen Abo den Link sperren und nach einer Aktualisierung neu erstellen.
