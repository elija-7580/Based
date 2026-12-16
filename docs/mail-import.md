# Mail in Based importieren und exportieren

## Ein Archiv übernehmen

1. Unter **Mail → Actions → Import mail…** die gewünschten Dateien auswählen. Bei eingeblendeten Postfach-Reitern steht der Eintrag unter **More**.
2. In der Vorschau Absender, Betreff und Größe prüfen. Based liest die Dateien auf diesem Gerät. Der Nachrichtentext wird dabei weder als HTML gerendert noch an einen Agenten übergeben.
3. Zielkonto und Ordner wählen. Based schlägt **Based imports** vor und legt diesen Ordner bei Bedarf nach der Bestätigung an. Alternativ stehen das Archiv und vorhandene persönliche Ordner zur Auswahl.
4. Das Hochladen der Nachrichten einschließlich Anhängen mit dem Kontrollkästchen bestätigen und **Import** wählen. Ein Wechsel des Ziels oder der Dateien setzt die Bestätigung zurück.
5. Das Ergebnis zeigt die übernommenen und übersprungenen Nachrichten sowie die Anzahl noch unbestätigter Kopien an. **Open folder** öffnet den Zielordner ohne Such- oder Ungelesenfilter.

Based legt jede Nachricht als gelesen per IMAP ab. Es gibt dabei keinen SMTP-Versand. Posteingang, Entwürfe, Gesendet, Papierkorb, Spam und bekannte Postausgangsordner sind als Importziel gesperrt. Der Import löst damit in Based keine Automatik für neu eingegangene Nachrichten aus. Regeln des Mailanbieters bleiben wirksam.

## Eine Auswahl sichern

- Für eine einzelne Nachricht unter **Details → Download .eml** das Original mit allen MIME-Teilen laden.
- Für mehrere Nachrichten in der Liste den Auswahlknopf neben dem Absender verwenden. Auf dem Desktop geht auch **X**, **⌘/Strg-Klick** oder **Umschalt-Klick** für einen Bereich.
- **Select loaded conversations** wählt die aktuell geladenen Unterhaltungen aus. **Export MBOX** lädt die darin enthaltenen Nachrichten der aktuellen Liste mit Kopfzeilen und Anhängen als `based-mail.mbox` herunter. Wer ältere Nachrichten braucht, muss sie zuerst laden. Die Liste ist durch den [lokalen Mail-Cache](mail.md) begrenzt.
- Bei einem Gmail-Konto öffnet **Labels** die über IMAP sichtbaren eigenen Labels. Der Dialog unterscheidet, ob ein Label für alle, einige oder keine ausgewählten Nachrichten gesetzt ist. Änderungen werden direkt mit Gmail abgeglichen.

## Formate und Grenzen

- Pro Durchgang bis zu 200 Nachrichten und 20 MiB. Die Größe der normalisierten Nachrichten beziehungsweise der exportierten MBOX zählt ebenfalls. Für größere Archive vorab kleinere MBOX-Dateien oder Gruppen einzelner EML-Dateien erstellen.
- Unterstützt werden einzelne RFC-822-Nachrichten und übliche MBOX-Dateien mit datierter Trennzeile und mboxrd-Quoting. Bei einem Apple-Mail-Export das Paket öffnen und die Datei `mbox` darin wählen. ZIP-Dateien zuerst entpacken. PST, OST, EMLX und ganze Maildir-Ordner werden nicht gelesen.
- Based prüft vor dem ersten Schreibvorgang die Kopfzeilen aller Nachrichten. Ungültige oder doppelte Message-ID-Kopfzeilen, NUL-Bytes und Kopfbereiche ab 128 KiB können den Import verhindern. MIME-Teile werden nicht neu erzeugt. Einzelne LF-Zeilenenden werden für IMAP in CRLF umgewandelt. Die ursprünglichen IMAP-Flags, Ordnerhierarchien und Zustellzeiten werden nicht wiederhergestellt.
- Doppelte Message-IDs werden in der Auswahl und per IMAP-Suche im Zielordner erkannt. Fehlt die Message-ID, ergänzt der Server eine aus dem SHA-256-Wert der Nachricht abgeleitete Kennung. Die Prüfung gilt pro Zielordner. Ein anderer Ordner kann bereits eine Kopie enthalten.
- Bricht die Verbindung beim Schreiben ab, kann die letzte Nachricht bereits im Ziel sein. Den Ordner prüfen und bei Bedarf dieselben Dateien noch einmal importieren. Der Server überspringt bereits auffindbare Kopien. Es gibt keinen automatischen Wiederholungsversuch und kein automatisches Löschen.
- Beim Export prüft Based die Ordnerkennung des Providers (UIDVALIDITY) vor dem Abruf. Fehlt eine Nachricht, stimmt die Kennung nicht mehr oder ist die Ausgabe zu groß, wird kein unvollständiges Archiv angeboten.

## Implementierung und Prüfung

Die geschützten Endpunkte `POST /mail/v1/archive/import` und `POST /mail/v1/archive/export` benötigen Besitzerzugriff. Nur der erste schreibt in das Postfach und verlangt `confirmed: true`, Konto-ID, passende E-Mail-Adresse und den Zielpfad. Der Server nimmt weder ein SMTP-Ziel noch Empfänger entgegen. Der Export liefert `application/mbox` als Download mit `Cache-Control: private, no-store`.

Die isolierten Tests in `apps/server/test/mail-archive.test.ts` und `apps/web/src/mail/MailArchive.test.tsx` nutzen ein simuliertes Postfach und synthetische Nachrichten. Das Verhalten mit produktiven Mailanbietern und großen Bestandsarchiven ist separat zu prüfen.
