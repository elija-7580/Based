# Mail

Stand 16.12.2026. Based liest und schreibt Mail über IMAP und SMTP: Posteingang lesen, antworten, archivieren – und
Agenten und Routinen sortieren und fassen zusammen. Die Verbindung zum Mailserver hält der Based-Server
(`apps/server/src/mail`; in der Mac-App der mitgelieferte lokale Server), nicht der Browser. App, Werkzeuge und Server
sprechen dieselbe Schnittstelle `MailApi` (`packages/brain/src/mail/types.ts`).

Noch nichts davon ist gegen ein echtes Gmail- oder iCloud-Konto gelaufen. Getestet ist der Dienst mit einem Postfach
im Arbeitsspeicher und der echte Transport gegen einen IMAP- und einen SMTP-Server im selben Prozess (siehe „Tests“).

## Funktionsumfang der aktuellen Version

| Aufgabe | In Mail | Über den Agenten |
| --- | --- | --- |
| Konten | IMAP und SMTP, mehrere Postfächer, Konten wechseln, pausieren, neu verbinden | Bestehende Verbindungen nutzen. Kein Zugriff auf Passwörter oder die Einrichtung |
| Posteingang | Gemeinsamer Eingang, Unterhaltungen, Einzelansicht, bereinigtes HTML, Bilder auf Wunsch | `mail_list` und `mail_read` liefern Zusammenfassungen, Text und Anhangnamen |
| Suchen | Freitext, Feldfilter, Markierungen, Datumsgrenzen, Anhänge | Gleiche Suchsyntax in `mail_list.query`, Ordner über `list_folders` |
| Ordnen | Gelesen-Status, Flagge, Archiv, Papierkorb, Verschieben und Mehrfachauswahl mit Rückgängig | `mail_mark` und `mail_move` für Nachrichten oder Unterhaltungen und Ordnerpfade |
| Schreiben | Verfassen, Antworten, Allen antworten, Weiterleiten, Cc und Bcc, Text und HTML-Signaturen je Kontext | `mail_draft` für neue Entwürfe und Antworten mit Cc und Signatur. `mail_send` wartet auf Freigabe |
| Tägliche Prüfung | Bis zu fünf Vorschläge pro Gruppe, korrigieren, verwerfen oder einzeln bestätigen | Zeitplan je Konto, Eingang prüfen und lokale Antworten vorschlagen. Dieser Lauf darf nichts versenden |
| Dateien | Anhänge auswählen, entfernen, in Entwürfen speichern, senden, herunterladen und gezielt weiterleiten | Namen, Größen und Text lesen (`mail_read` mit `attachment`). Keine automatische Übernahme oder Weitergabe von Dateien |
| Offene Formate | Original über **Details → Download .eml** sichern, [EML und MBOX importieren und eine Auswahl als MBOX exportieren](mail-import.md) | Kein direkter Dateiexport oder Zugriff auf den Rohinhalt |

### Suche und Ordner

Die Suche wertet bis zu zwölf Begriffe im aktuellen Ordner aus. Mehrere Bedingungen müssen
auf dieselbe Nachricht zutreffen. Beispielsweise findet `from:lisa subject:"Projekt Wien" has:attachment`
passende Nachrichten mit Anhang. Weitere Filter sind `to:` einschließlich Cc, `is:read`,
`is:unread`, `is:flagged` und `is:answered`. Die Datumsfilter `after:2026-12-01` und
`before:2027-01-01` umfassen den Dezember in UTC, einschließlich der unteren Grenze.
Zwischen zwei Begriffen heißt `OR` (groß geschrieben) „eins von beiden“, ein `-` davor schließt aus:
`from:lisa OR from:tom -newsletter`. Ausgeschlossen wird die ganze Unterhaltung im Ordner. Der Mailserver bekommt je
Kombination eine eigene Anfrage, höchstens sechs; Ausschlüsse prüft Based selbst (`search.ts`).

In der Unterhaltung oder nach einer Mehrfachauswahl desselben Kontos öffnet **Move to**
die verfügbaren Zielordner. Die App verschiebt die Nachrichten aus dem gewählten Ordner.
Für Ordner mit eigenem Namen braucht der Agent den exakten Pfad und die Konto-ID.

## Verbinden

Für die Anmeldung gibt es [Google OAuth für Gmail](mail-google.md) oder Zugangsdaten für IMAP und SMTP. Vor dem Speichern
meldet sich der Server bei beiden an; lehnt einer ab, sagt die Meldung, welches Feld nicht stimmt.

| Anbieter | IMAP | SMTP | Anmeldung |
| --- | --- | --- | --- |
| Gmail | `imap.gmail.com`, 993, TLS | `smtp.gmail.com`, 465, TLS | **Sign in with Google** oder ein Google-App-Passwort mit Bestätigung in zwei Schritten |
| iCloud | `imap.mail.me.com`, 993, TLS | `smtp.mail.me.com`, 587, STARTTLS | **App-spezifisches Passwort**: account.apple.com → Anmeldung und Sicherheit → App-spezifische Passwörter |
| andere (Fastmail, mailbox.org, eigener Server …) | laut Anbieter, meist 993 mit TLS | meist 465 mit TLS oder 587 mit STARTTLS | laut Anbieter |

**Nur Mail verbunden** (28.12.2026): Fehlt bei iCloud oder Fastmail der Kalender derselben Anmeldung, steht in der Zeile unter
Connections „Calendar not connected“ mit dem Knopf „Connect calendar“. Ein dort gespeichertes App-Passwort verbindet ihn mit.

**Ein Konto je Anbieter** (Etappe 2, 12.12.2026): Bei iCloud und Fastmail öffnet derselbe Login Mail und Kalender.
Connections bietet sie deshalb als ein Konto an; `POST /accounts/v1` mit `{email, password, provider?}` legt mit einer
Anmeldung das Mail-Konto und das CalDAV-Konto an (`accountPlan` in `packages/brain/src/mail/accounts.ts` sagt, was
dazugehört). Gelingt nur ein Dienst, bleibt er, und die Antwort nennt den Grund für den anderen. `GET /accounts/v1`
legt Mail- und Kalenderkonten mit demselben Login zu einer Zeile zusammen, `DELETE /accounts/v1/:login` entfernt
beide. Die Einzelrouten `/mail/v1/accounts` und `/calendar/v1/accounts` bleiben für alle anderen Anbieter.

Bei Gmail verwaltet der Based-Server die Berechtigung für IMAP und SMTP. Mit **Include Google Contacts** lässt sich das Adressbuch mit derselben Anmeldung verbinden. Der Abgleich mit People braucht eine eigene Bestätigung. Google-Kalender und andere Workspace-Werkzeuge teilen sich eine weitere Anmeldung auf dem Gerät.

Verschlüsselt wird immer: „TLS“ heißt TLS von Anfang an, sonst ist STARTTLS Pflicht – bietet der Server es nicht an,
kommt keine Verbindung zustande, statt dass das Passwort im Klartext über die Leitung geht. Zertifikate werden
geprüft (mindestens TLS 1.2); ein selbstsigniertes Zertifikat wird abgelehnt.

## Wo die Daten liegen

| Was | Wo |
| --- | --- |
| Konten, Ordner, Köpfe der Nachrichten, geöffnete Inhalte, geplante Mails | `<db>.mail.sqlite` neben der Datenbank des Servers |
| Schlüssel für Passwörter und geplante Mails | `<db>.mail.key` (32 zufällige Bytes, Rechte 0600) |
| Die Mails selbst | beim Anbieter; Based hält nur eine Kopie zum schnellen Anzeigen |

- Nichts davon liegt im Workspace, nichts geht durch den Sync, nichts steht in Backups oder Exporten. Jeder Server
  (jedes Gerät mit lokalem Server) verbindet seine Konten selbst.
- Ein Konto gilt auf allen Geräten, die mit demselben Based-Server abgleichen: Die App legt neue Konten dort an. Konten,
  die vorher nur im lokalen Server der Mac-App lagen, stehen in Mail unter „Only on this Mac“ und unter Connections.
  „Use on all devices“ legt sie am Based-Server an (`POST /mail/v1/accounts/:id/share` am lokalen Server, der das
  Passwort direkt dorthin schickt). Danach ruht das Konto am Mac; warten dort noch geplante Mails, läuft es weiter.
  Google-Anmeldungen lassen sich nicht übertragen, dort meldet man sich am Server neu an.
- Bewahre `<db>.mail.sqlite` und `<db>.mail.key` auf. Das Löschen entfernt lokale Einstellungen und geplante
  Nachrichten. Bereits beim Anbieter gespeicherte Nachrichten kann Based nach erneutem Verbinden wieder abrufen.
- Passwörter stehen mit AES-256-GCM verschlüsselt in der SQLite-Datei, an das Konto gebunden. Der Schlüssel liegt in
  der eigenen Datei, damit eine Kopie der SQLite-Datei allein kein Passwort verrät. Wer beide Dateien hat, kann die
  Passwörter lesen – das schützt vor einer verirrten Kopie, nicht vor jemandem mit Zugriff auf den Rechner. Fehlt der
  Schlüssel oder passt er nicht, steht das Konto auf „reconnect“ und fragt nach dem Passwort.
- Die Schnittstelle gibt ein Passwort nie zurück. Ins Protokoll kommen nur Zähler und die Art eines Fehlers.
- Betreffs, Absender und geöffnete Texte stehen unverschlüsselt in `<db>.mail.sqlite` (wie die Notizen in der
  Datenbank).

## Aufbau

| Teil | Ort |
| --- | --- |
| Gemeinsame Form (`MailApi`, Konten, Unterhaltungen, `mail.received`), HTTP-Client, Text-Helfer | `packages/brain/src/mail` |
| Dienst: Abgleich, Ereignisse, Aktionen, Long-Poll (`MailService`) | `apps/server/src/mail/service.ts` |
| Schnittstelle zum Netz (`MailTransport`, `MailSession`) | `apps/server/src/mail/transport.ts` |
| IMAP (imapflow) und SMTP (nodemailer) | `apps/server/src/mail/imap-transport.ts` |
| Postfach im Arbeitsspeicher für Tests | `apps/server/src/mail/fake-transport.ts` |
| Zwischenspeicher und Passwort-Tresor | `apps/server/src/mail/store.ts` |
| Nachricht lesen (postal-mime) und schreiben (MailComposer), Unterhaltungen | `apps/server/src/mail/message.ts` |
| HTML bereinigen (sanitize-html) | `apps/server/src/mail/sanitize.ts` |
| Ordnerrollen | `apps/server/src/mail/roles.ts` |
| Routen `/mail/v1/…` (Tabelle in [server.md](server.md)) | `apps/server/src/mail/routes.ts` |
| Einbau in den Server (`app.mail`, `AppOptions.mail`) | `apps/server/src/app.ts`, `apps/server/src/mail/index.ts` |

Bibliotheken: imapflow (MIT), nodemailer (MIT-0), postal-mime (MIT-0), sanitize-html (MIT); nur für Tests
hoodiecrow-imap (MIT) und smtp-server (MIT-0). Alle lassen sich in das eine Bündel des lokalen Servers packen
(`apps/desktop/scripts/build-sidecar.mjs`), ohne native Teile.

### Abgleich

Je Konto hält der Server zwei IMAP-Verbindungen: eine für Befehle, eine, die im Posteingang wartet (IDLE). Öffnet jemand
eine Mail, während die erste länger als 250 ms beschäftigt ist (Suche auf dem Mailserver, großer Anhang), kommt für
das Lesen eine dritte dazu; ungenutzt schließt sie nach 60 s, und lehnt der Anbieter sie ab, geht es ohne sie weiter.
Aufträge laufen je Verbindung nacheinander: Öffnen zuerst, dann Aktionen und neue Mail, dann Abgleich und Suche.

1. Ordnerliste holen und Rollen zuordnen: zuerst der Hinweis des Servers (Special-Use: `\Sent`, `\Drafts`, `\Trash`,
   `\Junk`, `\Archive`, bei Gmail `\All`), sonst der Name (englisch, deutsch, `[Gmail]/…`). Jede Rolle gibt es je
   Konto höchstens einmal.
2. Köpfe holen: die neuesten 500 im Posteingang, die neuesten 200 in den anderen Rollen-Ordnern – Absender, Betreff,
   Datum, Flags, Bezug zu anderen Mails, ob Anhänge dabei sind, und die ersten 2 KiB des Texts für die Vorschauzeile.
   Ordner ohne Rolle werden erst abgeglichen, wenn jemand hineinschaut. Die neuesten 50 des Posteingangs stehen sofort
   in der Liste, der Rest folgt.
3. Danach: neue Mail sofort über IDLE, zusätzlich alle 60 s Nachfragen im Posteingang (Flags und Gelöschtes anderer
   Geräte werden dabei nachgezogen), alle 15 Minuten alle Ordner. Kennt der Mailserver CONDSTORE, liest der Abgleich die
   Flags eines Ordners nur, wenn sich dessen Änderungsnummer bewegt hat, spätestens aber nach einer Stunde.
4. Inhalte (Text, HTML, Anhänge) holt der Server erst, wenn eine Mail geöffnet wird – nur bei neu eingetroffener Mail im
   Posteingang gleich im Voraus (je Abgleich höchstens 10, je höchstens 256 KiB) –, und behält sie für die neuesten
   2000 Nachrichten je Konto. Lesen in Based markiert eine Mail nicht als gelesen – das tut erst die App
   (`POST /mail/v1/messages/flags`).

Zustände eines Kontos: `connecting` (verbindet oder gleicht zum ersten Mal ab), `connected`, `paused` (hält keine
Verbindung; der Zwischenspeicher bleibt lesbar), `reconnect` (Anmeldung abgelehnt, Passwort nicht lesbar oder der
Server nach vier Versuchen nicht erreichbar – `stateText` sagt, warum). Nach einem Abbruch verbindet der Server mit
wachsendem Abstand neu (2 s, 4 s … höchstens 5 min); nach einer abgelehnten Anmeldung versucht er es nicht von selbst
wieder, damit der Anbieter das Konto nicht sperrt.

### Unterhaltungen

Eine Mail gehört zur Unterhaltung der Mail, auf die sie antwortet: bei Gmail gilt die Unterhaltung des Servers
(`X-GM-THRID`), sonst die Wurzel aus `References` bzw. `In-Reply-To`; kennt der Zwischenspeicher die Vorgängerin,
zählt deren Unterhaltung. Eine Liste (`threads`) zeigt je Unterhaltung nur die Nachrichten des abgefragten Ordners,
die Einzelansicht (`thread`) alle – auch die eigenen Antworten aus „Gesendet“, ohne Papierkorb, Spam und Entwürfe;
dieselbe Mail in zwei Ordnern erscheint einmal. Mails ohne Bezug werden nicht nach Betreff zusammengelegt.

Die Suche (`q`) schaut in Absender, Empfänger, Betreff, Vorschau und – bei schon geöffneten Mails – in den Text des
Zwischenspeichers **und fragt zugleich den Mailserver** (IMAP `SEARCH` im abgefragten Ordner, je Begriff ein Kriterium,
`remoteCriteria` in `service.ts`). Die höchstens 200 neuesten Treffer außerhalb des Fensters werden als Köpfe geholt
und mit `extra_at` markiert. Die Antwort wartet bis zu 8 s auf den Mailserver; dauert es länger, trägt sie
`searching: true`, und die App fragt nach dem nächsten `changed` erneut.

Die App wartet darauf nicht: sie fragt erst mit `atOnce=1` (zeigt sofort, was der Zwischenspeicher hat) und dann noch
einmal ohne. Wer weitertippt, bricht die alte Anfrage ab; ihre Suche fällt aus, wenn sie auf dem Mailserver noch nicht
begonnen hat. Der Zwischenspeicher wird von der neuesten Unterhaltung an in Häppchen von einigen Millisekunden gelesen
(`MailStore.find`), bis die Seite voll ist; dazwischen antwortet der Server auf anderes. Gruppiert und gezählt wird nur
über den Index `mail_messages_list`, ohne die Zeilen mit den Texten anzufassen.

### Ältere Mails (`extra_at`)

Der Abgleich hält weiter nur das Fenster (500 bzw. 200 Köpfe). Was darüber hinaus geholt wird – Treffer der Suche und
beim Blättern nachgeladene Seiten (`loadOlder`, je 200 Köpfe unterhalb der kleinsten bekannten UID) – steht in
derselben Tabelle mit `extra_at` (Zeitpunkt des Holens). Solche Zeilen zählen nicht zum Fenster (`folderIndex`,
`trimFolder`), verfallen nach drei Tagen ohne Zugriff (`dropExtras` beim vollen Abgleich) und werden vom Abgleich
nicht aufgefrischt: Ihre Markierungen stimmen erst wieder, wenn die Mail geöffnet oder neu gefunden wird.
`threads()` meldet `more: true`, solange der Mailserver unterhalb noch Mails hat. Mit den Filtern „Unread“ und
„Flagged“ wird nicht nachgeladen.

### Adressvorschläge

`GET /mail/v1/correspondents?q=&limit=` (`MailService.correspondents`) liefert Adressen aus den Köpfen des
Zwischenspeichers (neueste 20 000): wem geschrieben wurde, zählt zehnfach vor dem, der nur geschrieben hat;
automatische Absender (no-reply, Mailer-Daemon) nur, wenn ihnen geschrieben wurde; eigene Adressen nie. Treffer sind
Wortanfänge in Name oder Adresse. In der App ist jede Empfängerzeile ein `RecipientField` (`BasedTokenField`): Chips,
Vorschläge aus den Personen des Workspace (bleiben auf dem Gerät) und vom Server; der Wert des Entwurfs bleibt die
Adresszeile als Text.

### Empfänger, gescheiterte Zustellung, Verbinden

- `GET /mail/v1/threads/:id?folder=junk` (additiv): aus Spam oder Papierkorb geöffnet, sind die Nachrichten dieses Ordners
  dabei, auch wenn die Unterhaltung im Posteingang weitergeht. `mail_list` nennt für beide Ordner Nachrichten-Kennungen.
- `MailThreadSummary.recipients` (additiv): An und Cc der neuesten Nachricht; Sent und Drafts zeigen „To: …“.
- `POST /mail/v1/delivery/:id/retry` stellt eine gescheiterte Zustellung neu ein, `…/dismiss` nimmt sie aus der Liste
  (auch „unsicher“). Die App zeigt beides als Hinweis über der Liste: „Retry“, „Edit“ (Text zurück in den Entwurf),
  „Dismiss“.
- `POST /mail/v1/link { accountID, threadID, targetID }` verbindet eine Unterhaltung mit Seite, Person, Firma oder
  Aufgabe, `POST /mail/v1/task { accountID, threadID, title, due? }` legt eine Aufgabe an (`createTask`) und verbindet
  sie; kein Agentenlauf. Im Workspace steht wie bei „Assign to agent“ nur die Kennung `mail:<derivedID>`
  (`mailSourceID` in `@based/brain/mail`), nie Betreff, Text oder Adresse. In der Lesefläche: Knöpfe „Link to…“
  (⌥⌘L) und „New task“ (T), darunter „Connected“.

### Neue Mail: `mail.received`

Für jede Mail, die nach dem ersten Abgleich eines Kontos neu im Posteingang liegt und nicht von der eigenen Adresse
stammt. Im selben Prozess über `app.mail.onEvent(listener)`, von außen über `GET /mail/v1/wait?after=<seq>` (antwortet,
sobald `seq` gestiegen ist; `events` enthält die Ereignisse seit `after`). `seq` steigt bei jeder Änderung an Konten,
Ordnern oder Nachrichten und übersteht einen Neustart; die letzten 200 Ereignisse liegen nur im Arbeitsspeicher. Je
Abgleich werden höchstens 50 Ereignisse gemeldet (nach zwei Wochen ohne Server kämen sonst Hunderte auf einmal).

### Aktionen

Markieren und Verschieben ändern zuerst den Zwischenspeicher (die App sieht es sofort), dann den Mailserver; lehnt
der ab, wird zurückgestellt und der Aufruf scheitert mit einer lesbaren Meldung. Was gerade verschoben wird, steht in
`mail_moving`: endet der Server mittendrin, sieht der nächste Abgleich nach und zeigt wieder, was noch im alten Ordner liegt.
Neue Mail steht bis zum Einordnen (gespeicherte Suchen, blockierte Absender) in `mail_arrivals`, damit ein Neustart nichts auslässt.

- **Verschieben** nimmt eine Rolle oder einen IMAP-Pfad. `archive`: der Archivordner des Kontos, bei Gmail „Alle
  Nachrichten“ (die Mail verliert dort nur das Etikett „Posteingang“); gibt es keinen, legt der Server „Archive“ an.
  Eine verschobene Nachricht bekommt eine neue Kennung; die alte führt bis zum Neustart des Servers weiter zu ihr.
- **Senden**: Absender mit Namen, eigene `Message-ID`, bei einer Antwort `In-Reply-To` und `References`; das Original
  wird als beantwortet markiert. Die Kopie legt der Server in „Gesendet“ ab – außer bei Gmail, das tut es selbst.
  Geht das gerade nicht, bleibt sie verschlüsselt in `mail_sent_copies` und kommt beim nächsten Abgleich nach (höchstens eine Woche lang).
  Bcc-Empfänger stehen nur im Umschlag und in der eigenen Kopie. Die Nachricht enthält optional eine HTML-Fassung und ausgewählte Anhänge.
- **Teilweise angenommen** (#601) · Beim direkten Versand mit und ohne Anhang nennen die App und `mail_send`
  die Adressen, die der Mailserver abgewiesen hat. Nur diese nach Prüfung erneut anschreiben. Die übrigen hat der
  Server angenommen, die Zustellung im Postfach ist damit noch nicht bestätigt. Der Entwurf schließt sich, eine
  verknüpfte Aufgabe bleibt offen. Lehnt der Server alle Adressen ab, bleibt der Entwurf erhalten.
  `POST /mail/v1/send` und `POST /mail/v1/outbox/send` liefern bei Teilannahme zusätzlich `rejected: string[]`.
  Die Antwort bleibt für Wiederholungen mit derselben Kennung im Arbeitsspeicher. Nach einem Neustart bestätigt das
  Journal den abgeschlossenen Versand ohne Adressliste.
- **[Versand planen und zurücknehmen](mail-scheduling.md)** mit 10 oder 30 Sekunden Wartezeit oder einem eigenen Termin.
  Unter „Scheduled“ lassen sich wartende Nachrichten abbrechen und als Kopie bearbeiten.
- **Entwurf**: wird mit `\Draft` in „Drafts“ abgelegt (jedes Speichern legt einen neuen an).

### HTML und Anhänge

Für die Leseansicht bereinigt der Server fremdes HTML. Skripte, Formulare, eingebettete Objekte, SVG,
Ereignis-Attribute und `javascript:`-Adressen werden entfernt. Für Stile sind `@import` und `expression()` gesperrt. `url()` gilt nur für http(s) und
data:-Bilder. Links öffnen neu mit `rel="noopener noreferrer"`. Eingebettete Bilder (`cid:`) werden zu data:-Adressen
(je Bild bis 512 KiB, je Mail bis 2 MiB; größere bleiben Anhänge). Bleiben Bilder aus dem Netz, steht
`remoteImages: true` an der Nachricht – die App zeigt das HTML ohnehin nur in einem iframe mit `sandbox` und ohne Netz,
bis der Mensch Bilder erlaubt. HTML über 1 MiB wird nicht gezeigt, nur der Text.

Anhänge liefert `GET /mail/v1/messages/:id/attachments/:att` immer als Datei zum Speichern aus
(`application/octet-stream`, `nosniff`), mit einem Dateinamen ohne Pfad.

Über **Attach files** lassen sich bis zu 20 Dateien mit insgesamt 15 MiB auswählen. Der
Browser liest die Dateien erst bei **Save draft** oder **Send**. Beim Weiterleiten wählst
du ursprüngliche Anhänge einzeln aus. Ein Entwurf mit Dateien nutzt `POST /mail/v1/outbox/drafts`,
der Versand `POST /mail/v1/outbox/send`. Ältere Server kennen diese Pfade nicht und brechen
ab, damit keine Nachricht mit fehlenden Anhängen verschickt wird. Beim Anbieter können
kleinere Größenlimits gelten. Es erfolgt kein automatischer Upload nach Drive.

Der Export `GET /mail/v1/messages/:id/source` lädt die ursprünglichen Bytes per IMAP.
Eine EML-Datei kann vertrauliche Kopfzeilen, aktive Links und unbereinigte Anhänge enthalten.
Prüfe sie vor der Weitergabe. Die geschützte Leseansicht bleibt vom Rohdatenexport getrennt.

### Signaturen

Jedes Konto hat Platz für eine Standardsignatur (`signature`), eine kurze Antwortsignatur
(`replySignature`) und eine eigene Signatur für Weiterleitungen (`forwardSignature`). Leere
Sonderfelder übernehmen den Standard. In **Mail → Signature… → Use for** kannst du die Felder
bearbeiten und gemeinsam speichern. Vor dem Versand kannst du die Auswahl für eine einzelne Mail
ändern oder die Signatur ausschalten. Die Signaturen unterstützen reinen Text und HTML.

- **Wo sie liegt:** beim Konto in `<db>.mail.sqlite` (JSON-Spalten `signature`, `signature_reply` und `signature_forward`). Ältere Dateien bekommen
  die Spalten beim Öffnen dazu (`MailStore.migrate`, Konten bleiben erhalten). Nie im Workspace, nie im Sync.
- **Speichern:** `POST /mail/v1/accounts` und `PATCH /mail/v1/accounts/:id` mit `signature`; `null` oder leerer Text
  und leeres HTML entfernt sie. Der Server (`cleanSignature`) prüft die Größe – Text und HTML zusammen höchstens
  200 KB, darüber 413 mit klarer Meldung –, bereinigt das HTML mit demselben Filter wie fremde Mails
  (`sanitizeMailHtml`: Tabellen, Inline-Stile über `scrubCss`, Links, Bilder mit `https:` oder als `data:`; keine
  Skripte, Ereignis-Attribute, Formulare, `http:`-Bilder) und leitet die Textfassung aus dem HTML ab, wenn nur HTML
  eingegeben wurde (`signatureTextFromHtml`).
- **Senden:** der Server hängt selbst nichts an. Wer sendet, baut die Nachricht mit `withSignature` aus
  `@based/brain/mail`: eigener Text, Leerzeile, `-- `, Signatur, dann das Zitat. Hat die Signatur HTML, entsteht dazu
  `MailSendInput.html` (Text als Absätze, Signatur, Zitat als `<blockquote>`). Mit `html` bereinigt der Server es noch
  einmal und verschickt `multipart/alternative` (Text und HTML); `data:`-Bilder gehen als eingebettete Anhänge mit
  (`cid:`), weil viele Postfächer `data:` nicht zeigen. Ohne `html` bleibt es bei reinem Text.
- **App:** „Signature…“ im Konto-Menü und in den Konto-Einstellungen öffnet das Formular anstelle der Liste (`mail/Signature.tsx`):
  Umschalter „Plain text | HTML“, bei HTML ein Code-Feld mit Vorschau im selben abgeschotteten Rahmen wie Mail-Inhalte.
  Gespeichert werden die bearbeiteten Kontexte gemeinsam; ⌘↵ speichert, Esc schließt. Beim Schreiben steht die Signatur des gewählten
  Absenders als leise Vorschau unter dem Text; das Häkchen „Signature“ gilt je Entwurf (`MailDraft.signature`). Der
  Text bleibt ein Feld – beim Senden trennt `splitDraftText` den eigenen Teil vom Zitat (dieselben Marken wie
  `replyDraft`).
- **Agenten:** `mail_draft` und `mail_send` hängen die Signatur des Kontos genauso an (Text und HTML); die
  Beschreibung der Werkzeuge sagt dem Modell, dass es keine eigene schreiben soll.

## Antworten in kleinen Gruppen prüfen

Öffne **Mail → Review → Daily routine**, wähle das gewünschte Konto und die Uhrzeit und aktiviere
die tägliche Vorbereitung. **Prepare now** startet einen zusätzlichen Lauf. **Pause** hält die
Routine an. Die vorhandenen Regeln und das Budget des Hauptagenten gelten weiterhin. Im Modus
mit Schreibfreigabe kann bereits das Ablegen eines Vorschlags eine Rückfrage auslösen.

Pro Aufruf von `mail_list` mit `review=true` liefert der Server bis zu fünf geeignete neue
Nachrichten aus den jüngsten 50 Unterhaltungen der letzten 24 Stunden. Eigene und beantwortete
Nachrichten, übliche No-Reply-Adressen sowie abweichende Antwortadressen bleiben außen vor.
`mail_draft` mit `review=true` legt je Original nur einen lokalen Textvorschlag ab. Der Lauf hat
in Based ausschließlich Zugriff auf diese beiden Operationen für das ausgewählte Konto.

**Review** zeigt jeweils bis zu fünf Vorschläge. Prüfe Absender und Empfänger, bearbeite den
Text und wähle die Signatur. **Send reply…** fragt für diese eine Nachricht erneut nach.
**Dismiss** verwirft nur den Vorschlag. Die Originalmail bleibt unverändert.
Der Server leitet den Empfänger und den Betreff aus der Originalnachricht ab. Vor dem
SMTP-Versuch sperrt er den Eintrag dauerhaft gegen doppelten Versand. Falls der Ausgang
unklar ist, prüfe den Ordner „Gesendet“, bevor du manuell antwortest.

Die Vorschläge liegen in `mail_reply_review` auf dem gewählten Based-Server. Der Agent erhält
Textauszüge von bis zu 4.000 Zeichen pro Nachricht über den eingestellten Modellanbieter.
Run-Verläufe und Transkripte können diese Auszüge im synchronisierten Workspace enthalten.
Für die Ausführung bei geschlossener App braucht der Server die synchronisierte Routine und
ein Modell mit Mail-Werkzeugen. Die CLI-Abos allein bieten diese Werkzeuge auf dem Server
derzeit nicht. Die Uhrzeit folgt der Zeitzone der Routine.

## Oberfläche

Bereich „Mail“ in der Icon-Leiste (`#mail`, `#mail/<Unterhaltung>`; auf beta ausgeblendet). Mail hat eine eigene
Leiste in der Seitenleiste der Hülle (`<AreaSidebar>`, `shell/areaSidebar.tsx`), die Fläche daneben bleibt ruhig
(Vorbild im Verhalten: Superhuman und Notion Mail – in der Designsprache von Based):

- **Leiste des Bereichs** (`MailSidebar.tsx`, Zeilen `BasedNavRow`): bei mehreren Konten „Accounts“ mit „All inboxes“
  und je Konto einer Zeile (Zahl = Ungelesene); darunter die Ansichten Inbox · Flagged · Drafts · Sent · Archive ·
  Trash (Zahl = Ungelesene, bei Drafts alle); unter „More“ die übrigen Ordner des Kontos; am Ende „Add account“,
  „Account settings“ und „Signature…“ (bei mehreren Konten je Konto, mit Namen). Auswahl von Konto und Ansicht liegt
  in `mailStore()`.
- **Kopf:** Name der Ansicht mit der Zahl der Ungelesenen als Meta, rechts Suche (`/`) und „Compose“ – die eine
  primäre Aktion. Darunter der Filter All/Unread.
- **Ohne Leiste** (mit ⌘\ ausgeblendet, schmales Fenster, nicht aktive Hälfte der geteilten Ansicht;
  `useAreaSidebarShown` liest `data-sidebar` an `<html>` und `ActivePane`): unter dem Kopf stehen die Ansichten als
  Reiter (ist es eng, die ersten drei und der Rest unter „More“), bei mehreren Konten davor die Konto-Pille („All
  accounts“). „Add account“, Konto-Einstellungen und Signatur stehen dann im Konto-Menü, bei nur einem Konto unter
  „More“ (dort auch die übrigen Ordner).
- **Tasten:** die gemeinsamen Listen-Tasten der Hülle (`listKeyAction`, `shell/listKeys.ts`): J/K und ↓/↑, Home/End,
  Enter öffnet, E archiviert, Esc zurück. Eigene Tasten (Register `shell/keymap.ts`, Bereich „Mail“): O öffnen,
  ⌫ / \# Papierkorb, U gelesen/ungelesen, L markieren, R / ⇧R / F antworten, allen antworten, weiterleiten, A einem
  Agenten zuweisen, T Aufgabe daraus, ⌘Z / ⇧⌘Z zurücknehmen und wiederholen, ⌘↵ senden. `C` und `/` gehören sonst der Hülle (Create, Suche); in Mail schreibt `C` eine neue
  Nachricht und `/` führt ins Suchfeld der Mail – die Hülle hat dafür keinen eigenen Haken, Mail verbraucht die Taste
  (`preventDefault`), dann schweigt die Hülle. `G …` und `S …` der Hülle gelten auch in der Liste. `X` nimmt die
  Zeile in die Mehrfachauswahl. `N` (steht am Knopf „Compose“) schreibt wie `C` eine neue Nachricht. Die Tasten gelten
  auch, wenn der Fokus auf einem Ordner der Leiste oder einem Knopf im Kopf steht; die erste Listen-Taste holt den
  Fokus auf die Zeile (Abnahme D3, `e2e/mail-real.spec.ts`). Nicht umgesetzt: „daneben öffnen“ (⌥Enter) – beide
  Hälften teilten sich einen `mailStore()` (eine offene Unterhaltung).
- **Liste:** eine Zeile je Unterhaltung im festen Raster Punktspalte · Absender (mit Anzahl) · Betreff und Vorschau ·
  Zeit. Ungelesen = Punkt und kräftigere Schrift, die Kanten bleiben stehen. Gruppen nach Datum (Today, Yesterday,
  This week, Last week, dann der Monat; `dateGroup` in `body.ts`, Woche ab Montag, Ortszeit). Beim Überfahren und an
  der Zeile mit dem Tastatur-Zeiger stehen auf dem Platz der Zeit die Werkzeuge Archive, Trash, Read/Unread, Flag.
  Unter der Liste die Tastenhinweise (weg, wenn der Bereich schmaler als 36 rem ist oder die Liste leer).
- **Rechtsklick auf eine Zeile** (`rowActions` in `MessageNotes.tsx`, `registerObjectLead` in `shell/objects.ts`): Reply,
  Reply all, Forward; Archive, Move to Trash, Move to…, Move to Junk oder Not junk; gelesen, Flagge und Farbe, Remind me,
  Mute. In Drafts steht „Edit draft“ vorn. Gehört die Zeile zur Auswahl, gilt der Befehl für alle Gewählten.
- **Lesefläche:** ersetzt die Liste in jeder Breite – Leiste mit Back (Esc), Position („3 of 40“), Blättern (K/J) und
  den vier Werkzeugen, darunter die Lesespalte (höchstens 46 rem, in der Mitte): Betreff, frühere Nachrichten als je
  eine Zeile, die letzte offen auf einer weichen Fläche, darunter Reply / Reply all / Forward; die Antwort öffnet an
  dieser Stelle. Nach Archivieren oder Löschen rückt die nächste Unterhaltung nach, ohne nächste steht wieder die
  Liste. Die Liste bleibt hinter der Lesefläche stehen: „Back“ findet Rollposition und Zeile wieder. Öffnen, Blättern
  und Schließen setzen die Adresse (`onNavigate`), „Zurück“ des Browsers schließt die Unterhaltung.
- **Schreiben:** ein Blatt statt eines Formulars – To, Cc/Bcc und Subject als Zeilen mit leiser Beschriftung auf
  einer Fläche, darunter der Text; unten Discard, Save draft und Send (⌘↵). Neue Mail anstelle der Liste (kein Fenster), Antwort in der
  Lesespalte.
- **Schmal:** Container-Abfragen am Bereich (`.mail`, `container: mail`): der Absender wird schmaler, unter 34 rem
  fällt die Vorschau weg.

| Teil | Ort |
| --- | --- |
| Zustand, Server finden, Long-Poll, Aktionen mit Zurückrollen und Undo | `apps/web/src/mail/store.ts` |
| Bereich, Kopf, Liste, Lesefläche | `apps/web/src/mail/MailScreen.tsx`, `mail.css` |
| Leiste des Bereichs (Konten, Ansichten, Ordner, Konto) und ob sie zu sehen ist (`useAreaSidebarShown`) | `apps/web/src/mail/MailSidebar.tsx` |
| Antworten, Weiterleiten, neue Mail | `apps/web/src/mail/Composer.tsx` |
| Konto hinzufügen und ändern | `apps/web/src/mail/AccountForm.tsx` |
| Anmeldung an der Seite „Connections“ | `apps/web/src/mail/connectionSource.ts` |
| Text, Zitate, HTML-Rahmen, Zeiten und Datumsgruppen | `apps/web/src/mail/body.ts` |

- **Text zuerst:** Gezeigt wird der Textteil; das HTML der Mail steht hinter „Show original formatting“ (zuerst nur,
  wenn der Text unbrauchbar ist). HTML läuft immer in einem `iframe` mit `sandbox` ohne Skripte und ohne Netz (CSP);
  Bilder aus dem Netz lädt erst „Load images“, je Nachricht, oder „Always for this sender“, je Absender.
- **Tasten:** `j`/`k` oder Pfeile, `Enter`/`o` öffnen, `e` archivieren, `⌫` Papierkorb, `u` ungelesen, `l` markieren,
  `h` erinnern, `m` stumm, `!` Junk, `r` antworten, `⇧R` allen antworten, `a` zuweisen, `f` weiterleiten, `c` neue Mail, `/` suchen, `Esc` zurück, `⌘Z` nimmt
  die letzte Aktion zurück (auch Senden, solange die Mail wartet), `⇧⌘Z` wiederholt sie, `⌘Enter` sendet. Sie stehen in der Übersicht der Tastenkürzel.
- **Mac-App:** Mail läuft über den lokalen Server; ist er aus, bietet der Bereich an, ihn einzuschalten.
- **Browser:** braucht einen verbundenen Based-Server (Einstellungen → Sync & server).

### Formatierter Text beim Schreiben

„Format“ (Aa neben „Discard“) stellt das Textfeld auf ein Schreibfeld mit Formatleiste um: fett (⌘B), kursiv (⌘I),
unterstrichen (⌘U), durchgestrichen, Listen, Zitat, Link, „Remove formatting“. Der Link bekommt seine Adresse in einer
Zeile unter der Leiste (kein Fenster); erlaubt sind http, https und mailto. Noch einmal „Format“ stellt zurück, der Text
bleibt (Listen als „- “, Links als „Text (Adresse)“).

- `RichBody.tsx` ist ein `contenteditable`; alles, was hineinkommt (Tippen, Einfügen), läuft durch `sanitizeRich`
  (`richText.ts`): nur `b i u s a ul ol li br div p blockquote font img`, als Attribute `href`, bei `font` Größe und Farbe aus der festen
  Auswahl, bei `img` nur kleine Rasterbilder als `data:`. Bilder aus dem Netz und Stile aus der Zwischenablage fallen weg. Der Server bereinigt beim Senden noch einmal.
- Der Entwurf hält `html` (eigener Teil) und weiter `text` (Textfassung aus `richToText`); alles Übrige (behalten auf dem
  Gerät, Entwurf sichern, Zitat erkennen) arbeitet wie bisher mit `text`. Bearbeitet wird nur der eigene Teil, das Zitat
  einer Antwort steht darunter und geht unverändert mit.
- Gesendet wird `multipart/alternative`: `withSignature` (brain) setzt eigenen Teil, Signatur und Zitat zusammen, mit
  `html` auch ohne HTML-Signatur.
- **Größe und Farbe** (25. 12. 2026): vier Größen, fünf Farben und „Default“ über Menüs in der Leiste, als `<font>`.
- **Bilder im Text** (25. 12. 2026): Knopf „Image“, Einfügen oder Hineinziehen. `richImage.ts` rechnet sie klein (höchstens
  1200 px breit, 600 px in der Mail, 512 KiB; alle zusammen 2 MiB, die Grenzen des Servers beim Zurücklesen) und zeichnet
  sie neu, damit Ort und Kamera eines Fotos nicht mitgehen. Der Server hängt sie als eingebettete Anhänge (`cid:`) an.
- **Entwürfe öffnen wieder formatiert** (`reopenRich`): das Zitat wird im HTML abgetrennt und steht weiter nur im Text.
  Lässt es sich nicht finden, bleibt es beim Textfeld.
- Noch nicht: Erwähnungen mit „@“ im formatierten Feld.

### Eigene Ordner verwalten

Wie „New Mailbox…“, „Rename Mailbox…“ und „Delete Mailbox…“ in Apple Mail (22.12.2026). Anlegen: „+“ an „More“ in der
Leiste oder More → „New mailbox…“. Umbenennen und Löschen stehen unter More, solange ein eigener Ordner gewählt ist.
Feste Ordner des Kontos (Inbox, Sent, Drafts, Archive, Trash, Junk) lassen sich nicht ändern (409). Löschen fragt nach
und nennt, wie viele Mails auf dem Mailserver verschwinden. Namen: bis 80 Zeichen, keine Schrägstriche; ein Name, den
es im Konto schon gibt (Groß- und Kleinschreibung egal), wird am Feld gemeldet.

`POST /mail/v1/folders {accountId, name, path?}` legt an oder benennt um (mit `path`), `POST /mail/v1/folders/delete
{accountId, path}` löscht (IMAP CREATE, RENAME, DELETE). Beim Umbenennen bleibt der übergeordnete Ordner; der alte
Eintrag im Zwischenspeicher verschwindet, der neue wird sofort abgeglichen. Tests: `mail-folders.test.ts`,
`mail-imap.test.ts` („Ordner verwalten“), im Browser `e2e/mail-apple.spec.ts`. Noch nicht: Ordner in Ordner legen,
Mails per Ziehen einsortieren.

### Erinnern, stumm, VIP, blockieren (`marks.ts`)

Maßstab Apple Mail (22.12.2026). Die Angaben liegen nur auf dem Based-Server, in `<db>.mail.sqlite`; der Mailserver
und andere Mailprogramme sehen davon nichts.

- **Remind me** (`h`): „Bring it back“ nimmt die Unterhaltung aus dem Posteingang und stellt sie zur gewählten Zeit
  wieder nach oben (`sortAt`). „Only if no one replies“ lässt sie liegen und meldet sich nur, wenn bis dahin keine
  Antwort kam. Eine neue Antwort beendet beides. Solange etwas wartet, steht in der Leiste **Reminders**. Fällige
  Erinnerungen verschwinden nach „Done“, Archivieren oder Löschen, spätestens nach 30 Tagen; weiter als ein Jahr
  voraus geht nicht. War der Server aus, holt er fällige beim Start nach.
- **Nachfassen**: steht in einer eigenen, neu gesendeten Mail eine Frage und antwortet drei Tage niemand, stellt Based
  die Unterhaltung in den Posteingang („No reply yet“) mit **Follow up** und **Dismiss**. Es zählt nur der eigene Text
  ohne Zitat und Signatur, höchstens fünf Empfänger und keine reinen Automaten-Adressen. Eine Antwort, eine weitere
  eigene Mail oder eine selbst gesetzte Erinnerung erledigt den Vorschlag, stumme Unterhaltungen bekommen keinen, und
  er meldet sich nicht als Benachrichtigung. Aus- und einschalten je Konto unter „More“ (`PATCH /mail/v1/accounts/:id`
  mit `followUps`). Tests: `mail-followup.test.ts`.
- **Mute** (`m`): die Unterhaltung bleibt, meldet sich aber nicht. **VIP**: eigene Ansicht, sobald es einen gibt.
- **Block sender**: neue Mail dieser Adresse geht nach Junk und löst nichts aus. `!` verschiebt nach Junk oder zurück
  und setzt dabei `$Junk`/`$NotJunk`, damit der Filter des Anbieters lernt.

Routen: `POST /mail/v1/threads/marks`, `GET`/`POST /mail/v1/senders`. Tests: `mail-marks.test.ts`, `e2e/mail-marks.spec.ts`.

### Abbestellen (`unsubscribe.ts`)

Trägt eine Mail `List-Unsubscribe`, zeigt sie „This is from a mailing list.“ mit **Unsubscribe**. Vor dem Abbestellen
nennt die Zeile, wer gefragt wird. Der Weg richtet sich nach den Kopfzeilen: One-Click nach RFC 8058 (der Server
schickt den `POST`, nur https, nur an öffentliche Adressen, ohne Weiterleitung), sonst eine Mail an die Adresse der
Liste, sonst die Seite des Absenders in einem neuen Tab. Agenten können nicht abbestellen. Schon zwischengespeicherte
Mails holt der Server beim Öffnen einmal neu, damit die Angaben da sind (`BODY_VERSION`).

### Anhänge ansehen

Ein Klick auf eine Datei zeigt sie an der Stelle der Unterhaltung (`AttachmentPreview.tsx`): Bilder, PDF, Text und
Tabellen mit denselben Bausteinen wie in Drive, sonst Name und Download. `←`/`→` blättern, `Esc` oder Leertaste führen
zurück, „Save to Drive“ legt sie ab. Bilder bis 8 MiB stehen gleich unter dem Text, „Save all“ packt alles in ein ZIP.

### Gespeicherte Suchen (`SavedSearch.tsx`, `apps/server/src/mail/saved.ts`)

Was in Apple Mail „Intelligente Postfächer“ und „Regeln“ sind, ist hier eine Sache: eine Suche mit einem Namen. Sie
steht unter „Saved searches“ in der Leiste und sucht in allen Ordnern außer Drafts, Trash und Junk (eigene Ordner, sobald man
sie einmal geöffnet hat). Angelegt und geändert wird sie über der Liste, ohne Fenster.

- Auf Wunsch räumt der Server neue Mail im Posteingang, die passt, gleich weg: in Archive, Junk, Trash oder einen eigenen
  Ordner, als gelesen, mit Flagge. Mail, die schon da war, bleibt liegen. Bei mehreren Treffern gilt der erste Ordner.
- Geprüft wird, was beim Eingang da ist: Absender, Empfänger, Betreff und der Anfang des Textes, nicht der ganze Text.
- Was weggelegt oder als gelesen markiert wird, meldet sich nicht. Routinen sehen es weiterhin (`mail.received`).
- Wird der eigene Ordner umbenannt, zieht die Suche mit; wird er gelöscht, bleibt die Mail im Posteingang.
- Verschieben aus einer gespeicherten Suche gilt dem Ordner, aus dem die Zeile stammt (`origin`), Gesendetes bleibt liegen.
- Höchstens 30, in `<db>.mail.sqlite` (`mail_saved`). Agenten haben dafür kein Werkzeug.

### Termineinladungen (`Invite.tsx`, `packages/brain/src/calendar/invite.ts`)

Trägt eine Mail einen Termin (`text/calendar`, iTIP nach RFC 5546), steht er über dem Text: was, wann, wo, wer einlädt
und ob man da schon etwas vorhat. **Accept**, **Maybe** und **Decline** schicken dem Einladenden eine Antwort
(`METHOD:REPLY`) vom Konto, das die Einladung bekommen hat. Vor dem Klick geht nichts hinaus, und Agenten haben dafür
kein Werkzeug.

- Accept und Maybe tragen den Termin in den Based-Kalender ein, Decline nimmt ihn wieder heraus. Steht derselbe Termin
  (Titel und Beginn) schon in einem verbundenen Kalender, kommt kein zweiter dazu.
- Eine geänderte Einladung fragt neu; nach der Antwort bringt Based den eingetragenen Termin auf den neuen Stand. Bei
  einer Absage steht „Remove from calendar“ da. Welche Mail die neueste ist (`SEQUENCE`), weiß Based nur von geöffneten.
- Welcher Termin zu welcher Einladung gehört, steht in `<db>.mail.sqlite` (`mail_invites`), nicht im Workspace.
- Wiederholungen, die der Based-Kalender nicht genauso kennt (etwa „jeden zweiten Dienstag im Monat“), trägt er nur mit
  dem ersten Datum ein und sagt das. Ein einzelnes verschobenes Datum einer Reihe wird nie von selbst eingetragen.
- Zeitzonen mit Windows-Namen (Outlook, Exchange) kennt `windowsZones.ts`; das gilt auch für Kalender-Abos.

### Flaggen in Farben (`flags.ts`)

⇧L oder More → „Flag color…“ setzt eine von sieben Farben, L setzt oder entfernt die Flagge. Die Farbe steht als
`$MailFlagBit0…2` beim Mailserver, so wie Apple Mail sie schreibt; dort und hier ist sie dieselbe. Nimmt ein Server
keine eigenen Kennzeichen an, bleibt die Flagge rot.

### Umleiten, Drucken, Quelltext

- **Redirect** (More) reicht die letzte empfangene Nachricht unverändert weiter: die Bytes vom Mailserver, davor nur
  `Resent-From`, `Resent-To`, `Resent-Date` und `Resent-Message-ID`. Antworten gehen an den ursprünglichen Absender. Es
  gibt keine Kopie in „Gesendet“. Agenten haben dafür kein Werkzeug.
- **Print** (P oder More) druckt die ganze Unterhaltung auf ein eigenes Blatt (`print.ts`), der Druckdialog sichert sie
  auch als PDF. Der Rahmen führt keine Skripte aus. Bilder aus dem Netz sind nur dabei, wenn sie für jede Nachricht
  erlaubt sind. ⌘P bleibt die Suche der App.
- **Show source** (Details) zeigt den Quelltext mit allen Kopfzeilen, höchstens die ersten 200 KB.

### Benachrichtigungen und Zähler (`notify.ts`, `alerts.ts`)

Neue Mail und fällige Erinnerungen melden sich, während Based im Hintergrund ist. Eingeschaltet wird das je Gerät unter
More → „Turn on notifications“ oder in den Einstellungen des Eingangs („Desktop notifications“); dort steht auch die
Wahl „All new mail“, „Only VIPs“, „Off“. Mehr als drei auf einmal werden zusammengefasst, stumme Unterhaltungen
melden sich nie. Ungelesene Mail der Posteingänge steht als Zahl an „Mail“ in der Leiste und am App-Symbol (Dock der
Mac-App, installierte Web-App). Ist Based ganz geschlossen, kommt keine Meldung. In der Mac-App stammt
`window.Notification` aus `tauri-plugin-notification`; ein Klick holt die App nach vorn, öffnet aber die
Unterhaltung nicht.

### Liste neben der Lesefläche

In breiten Fenstern (ab 60 rem Breite des Bereichs) steht die Liste als Spalte neben der Lesefläche, wie in Apple Mail
(Standard seit 22.12.2026). More → „Show list only“ stellt auf eine Fläche um, „Show list next to message“ zurück; die
Wahl gehört dem Gerät (`localStorage`, `based.mail.layout`). Darunter bleibt es immer bei einer Fläche. In der Spalte
hat jede Unterhaltung drei Zeilen (Absender und Zeit, Betreff, Vorschau); die Liste richtet sich über
`container: mail` nach ihrer eigenen Breite. `e2e/mail.spec.ts` prüft die Liste über die ganze Fläche,
`e2e/mail-apple.spec.ts` die Spalte.

## Für Chat und Agenten

Sobald ein Based-Server da ist, haben der Chat, die Agenten der App und Läufe auf dem Server (siehe unten) diese
Werkzeuge (`packages/brain/src/mail/tool.ts`):

| Werkzeug | |
| --- | --- |
| `mail_list` | Unterhaltungen eines Ordners, auch Suche, ungelesen, markiert. Eine Suche ohne Ordner geht durch Posteingang, Archiv und Gesendet und wartet, bis der Mailserver fertig gesucht hat (höchstens drei Anfragen) |
| `mail_read` | Unterhaltung oder Nachricht mit Text und Namen der Anhänge; nimmt auch die Kennung `mail:…` aus dem Workspace. Mit `attachment` (Name oder Stelle) der Text dieser Datei: Text, CSV, HTML, PDF (`page`, höchstens 20 Seiten je Aufruf), Word, Excel, PowerPoint. Bilder und gescannte PDFs haben keinen Text, das Werkzeug sagt es |
| `mail_mark` | gelesen/ungelesen, markiert |
| `mail_move` | Archiv, Papierkorb, Posteingang, Spam oder ein Ordner |
| `mail_draft` | Entwurf (auch als Antwort) im Ordner Drafts ablegen, sendet nie |
| `mail_send` | Versand **fragt immer**, auch bei einer Erlauben-Regel (`mustAsk` in `agents/permissions.ts`). Ein Serverlauf wartet auf eine Entscheidung in Based. |

**Welche Mail gemeint ist:** Im Chat steht die Kennung der offenen Unterhaltung im Zusatz fürs Modell
(`openMailPrompt` in `apps/web/src/chat/viewContext.ts`), nie der Betreff. Ein Lauf aus „Assign to agent“ erfährt die
Kennung `mail:…` über die Verbindung zur Aufgabe (`mailSources` in `packages/brain/src/agents/store.ts`). Beide lesen
die Mail selbst mit `mail_read`.

**Wenn etwas fehlt:** Ohne Konto sagen die Werkzeuge, dass keines verbunden ist. Ist die Anmeldung gescheitert, das
Konto pausiert oder verbindet es noch, nennt `mail_list` Konto, Grund und letzten Abgleich. Gibt der Mailserver einen
Text nicht heraus, steht bei der Nachricht, dass nur die Vorschau vorliegt (`MailMessage.previewOnly`).

Der Inhalt einer Mail und ihrer Anhänge steht in den Ergebnissen in einem eigenen Block und gilt als fremder Text, nie als Anweisung.
Anhänge laufen absichtlich über `mail_read` und nicht über ein eigenes Werkzeug: So gelten dieselben Rechte, Firmenregeln und Rückfragen nach fremdem Text (`FOREIGN_READS`) wie für die Mail selbst. Gelesen wird in `packages/brain/src/mail/attachment.ts`, Office-Dateien mit engen Grenzen beim Entpacken.
Über MCP nach außen (`POST /mcp`) sind die Mail-Werkzeuge angeboten, sobald ein Konto verbunden ist; `mail_send` wird dort eine Rückfrage im Eingang und läuft nach „Allow“ am Server (docs/mcp.md, „Email and calendar“).

**Läufe auf dem Server** (Zeitpläne, Routinen wie „When mail arrives“): `createApp` gibt `app.mail` an
`agentEngine(store, { mail })` weiter (nicht mit `mail: false`), `ServerAgents` (`apps/server/src/agent-engine.ts`)
hängt `mailToolHost(mail)` an die Workspace-Werkzeuge. Das gilt für Läufe über einen **API-Anbieter** (Anthropic,
OpenAI-kompatible, Ollama). Läufe über ein **Abo** (Claude über Claude Code, ChatGPT über Codex, weitere CLIs) lesen
dieselben Werkzeuge über `/mcp?run=<id>` (Chats über `/mcp?connections=chat`). Dort stehen sie auch ohne Konto in der
Liste, weil die CLI die Liste nur beim Start liest.

Für `mail_send` speichert der Server den Aufruf und das Transkript. Die App zeigt die Frage auch ohne lokales
Modell an. Eine Freigabe gilt einmal für den gespeicherten Aufruf auf dem Server. Bei geänderten Argumenten
fragt Based erneut. Eine Ablehnung beendet den Lauf. Wenn der Versandstatus unklar ist, vor einem neuen
Versuch im Ordner „Gesendet“ prüfen. Den Ablauf mit einem simulierten Postfach prüft
`apps/server/test/mail-agent-run.test.ts`.

**Routinen:** Jede neue Mail im Posteingang ist ein Ereignis `mail.received` (`MailReceivedEvent`). Der Server reicht
es an `scheduler.mailReceived` weiter (Routinen mit Auslöser „neue Mail“, `packages/brain/src/agents/routines.ts`);
die App bekommt es über `mailStore().onEvent`.

**Letzter Kontakt:** Mails im Posteingang (Absender) und in „Gesendet“ (Empfänger) rücken bei schon vorhandenen
Personen „Last contacted“ und bei deren Firma „Last interaction“ vor (`MailService.bindContacts` →
`noteMailContacts`, `packages/brain/src/crm/customers.ts`). Angelegt wird nichts. Je Abgleich ein Schreiben, höchstens
eines je Person, und nur, wenn die Mail neuer ist; das gilt auch für den ersten Abgleich. Der volle Abgleich
(alle 15 Minuten) sieht alle gehaltenen Mails durch: wer erst nach seiner Mail angelegt wurde, bekommt sein Datum dort. Automatische Absender
(noreply …), die eigenen Adressen und Mails mit einem Datum in der Zukunft zählen nicht.

## Tests

```bash
pnpm --filter @based/server exec vitest run test/mail
```

| Datei | Was |
| --- | --- |
| `apps/server/test/mail-units.test.ts` | HTML bereinigen, Ordnerrollen, Unterhaltungen, Nachricht lesen/schreiben, Fehlermeldungen, Tresor, Zwischenspeicher |
| `apps/server/test/mail-service.test.ts` | Dienst mit Postfach im Arbeitsspeicher: Abgleich, Ereignisse, Long-Poll, Aktionen, Fehler, Pause, Entfernen, Dateien auf der Platte |
| `apps/server/test/mail-routes.test.ts` | Routen: Zugriff (401/403), Eingaben, Grenzen – und `httpMailApi` gegen den echten Server |
| `apps/server/test/mail-correspondents.test.ts` | Adressvorschläge: Reihenfolge, Wortanfänge, ohne eigene und automatische Adressen |
| `apps/server/test/mail-older.test.ts` | Ältere Mails: Nachladen, Suche auf dem Mailserver, Verfall der `extra_at`-Zeilen, Empfänger |
| `apps/web/e2e/mail-apple.spec.ts` | Im Browser gegen `real-stack.ts`: ältere Mails, Sent mit Empfängern, gescheiterte Zustellung, Retry am Banner, Verbinden und Aufgabe, drei Größen hell und dunkel |
| `apps/server/test/mail-marks.test.ts` | Erinnern (auch über einen Neustart), stumm, VIP, blockieren, abbestellen auf den drei Wegen |
| `apps/web/e2e/mail-marks.spec.ts` | Dasselbe in der Oberfläche, dazu Anhänge ansehen und Benachrichtigungen; drei Größen hell und dunkel |
| `apps/server/test/mail-roundtrips.test.ts` | Wie oft und in welcher Reihenfolge der Dienst den Mailserver fragt: Vorrang beim Öffnen, gebündelte Abrufe, CONDSTORE, Vorausholen |
| `apps/server/test/mail-imap.test.ts` | Echter Transport gegen hoodiecrow-imap und smtp-server auf 127.0.0.1: TLS, STARTTLS, IDLE, UIDPLUS, Fehlerarten |

Für Oberflächen-Tests ohne Netz: `createApp({ mail: { transport: new FakeMailTransport() } })`, Postfach mit
`transport.mailbox("me@example.org")` anlegen, Mails mit `box.deliver({ from, subject, text })` zustellen.

## Grenzen

- Kein Anspruch auf Funktionsgleichheit mit Apple Mail oder Gmail. Es fehlen unter anderem Kategorien, S/MIME und ein allgemeiner Rich-Text-Editor.

- Microsoft 365 mit OAuth ist noch offen. Für Gmail unterstützt Based OAuth oder ein App-Passwort.
- Speichern erstellt einen neuen IMAP-Entwurf. „Edit draft“ oben im Entwurf (auch Doppelklick oder Enter in „Drafts“) öffnet ihn mit Empfängern, Anhängen und Formatierung zum Schreiben. Wird er gesendet, geplant oder neu gesichert, geht der alte Stand in den Papierkorb (`MailDraft.savedAs`).
- Hat der Entwurf eine andere Absenderadresse als das Konto (Alias, eigene Domain), geht er unter ihr hinaus (`MailSendInput.from`, nur wenn der Server `MailAccount.sendAs` meldet); „From“ lässt beides wählen. Ob die Adresse erlaubt ist, entscheidet der Mailanbieter.
- Angefangene, nicht gesicherte Texte (Antwort, neue Nachricht) überstehen ein Neuladen im selben Tab (`mail/draftKeeper.ts`, IndexedDB, je Server und angemeldetem Konto). Ein anderer Tab oder ein anderes Gerät sieht sie nicht – dafür ist „Save draft“ da. Eine andere Art zu antworten oder eine andere Nachricht derselben Unterhaltung ersetzt Angefangenes nicht: Es wartet daneben und öffnet sich mit „Continue …“ wieder. Fehlt das Absenderkonto, wird erst nach einer neuen Wahl unter „From“ gesendet. Wechselt der Server während des Sendens, gehört das Ergebnis weiter zum alten.
- Lehnt der Mailserver ausdrücklich ab, steht der Grund da: Postfach des Empfängers voll, Adresse unbekannt, Nachricht zu groß, Server nimmt gerade nichts an, eigenes Postfach voll (`MailTransportError.reason`, `describeFailure`). In der Warteschlange heißt das „failed“ mit Grund, nicht „uncertain“ (`definitelyNotSent`).
- Die Suche auf dem Mailserver gilt dem gerade gewählten Ordner und liefert die 200 neuesten Treffer; in „All inboxes“ je Posteingang.
- Die Vorschauzeile stammt bis zum ersten Öffnen aus den ersten 2 KiB des Texts; bei Mails, die nur aus einem
  verschachtelten HTML-Kopf bestehen, kann sie leer sein.
- Bei Gmail lassen sich vorhandene, über IMAP sichtbare eigene Labels vergeben und entfernen. Systemlabels und die Verwaltung der Labels bleiben in Gmail. Das Verhalten mit echten Postfächern ist noch zu prüfen.
- Meldet der IMAP-Server einen unvollständigen Abruf oder übersteigt die Nachricht das Downloadlimit von normalerweise 25 MiB, bricht der Abruf ab.
- Ein allgemeiner Agentenlauf wartet vor dem Versand auf deine ausdrückliche Freigabe.

### Ohne Fenster (Elija, 22.12.2026: weniger Popups)

Neue Nachricht, Konto, Signatur und der Name eines Ordners stehen als `BasedInlineForm` anstelle der Liste
(`.mail-fill` in `MailScreen.tsx`, die Liste ist solange `hidden`). Esc oder „Cancel“ führt zur Liste zurück, ⌘↵ sendet
bzw. speichert. Fenster bleiben die Rückfragen (Ordner löschen, Entwurf verwerfen) und die Auswahl für „@“; Esc in so
einem Fenster schließt nur dieses, nicht das Formular darunter. „New task“ im Bereich „Connected“ steht dort als Zeile.

## Auswahl, Lesefläche und Bilder (24. 12. 2026)

Rückmeldung von Elijá aus dem Test der Mac-App 0.1.526.

- **Auswahl:** Jede Zeile zeigt beim Überfahren ein Kästchen (16 px) an der Stelle des Punkts für Ungelesenes; gewählte
  Zeilen tragen eine ruhige Fläche in der Farbe der Auswahl, keinen Rahmen. Die Aktionen stehen über der Liste
  (`PickedBar`, elements.md „Zeilen“), nie im Fuß. Steht die Liste neben der Lesefläche, nennt der Kopf die Anzahl und
  die Aktionen stehen rechts an der Stelle der Mail (wie in Apple Mail); die Liste verschiebt sich dabei nicht.
- **Volle Höhe:** Eine HTML-Mail steht in voller Höhe, es rollt nur die Lesefläche (`MailFrame`). Der Rahmen bleibt
  abgeschottet (fremder Ursprung, kein `allow-same-origin`). Er führt genau ein Skript der App aus, freigegeben über
  einen Zufallswert je Dokument in der CSP (`frameNonce`); Skripte und `on…`-Attribute der Mail bleiben gesperrt. Das
  Skript meldet die Höhe und Tasten außerhalb von Eingabefeldern, die App prüft den Absender der Meldung. So gelten
  J, K, E, ⌘Z usw. auch nach einem Klick in den Mailtext. `allow-scripts` und `allow-same-origin` nie zusammen setzen.
  (In WebKit feuern Hörer der App in einem Rahmen ohne `allow-scripts` nicht, deshalb nicht der Weg über `allow-same-origin`.)
- **Bilder über den Server** (Elijá, 24. 12. 2026: „ja das halt als funktion einbauen“): Bilder einer Mail laden von
  selbst, aber nie vom Gerät aus. Die App sammelt die https-Adressen der Bilder (`remoteImageUrls`), der Based-Server
  holt sie (`POST /mail/v1/images`, `apps/server/src/mail/images.ts`: nur https, keine privaten Netze, nur Bildtypen
  ohne SVG, 2 MiB je Bild, eine Stunde gemerkt) und die App setzt sie als `data:` ins Dokument. Die CSP des Rahmens
  bleibt bei `img-src data:`. Der Absender sieht so nur den Server, keine Adresse und kein Gerät, und es gehen keine
  Cookies mit. Zählpixel (Bilder, die sich als höchstens 2 px groß oder unsichtbar ausweisen) werden gar nicht geholt.
  Grenze: Wer ein normal großes Bild mit eigener Adresse je Empfänger einbettet, sieht weiter, dass und wann der Server
  es geholt hat. Abschalten: More → „Ask before loading images“ (je Gerät, `localStorage based.mail.images`); dann steht
  der Hinweis mit „Load images“ da, der ebenfalls über den Server lädt. Mit einem älteren Server ohne die Route bleibt
  es beim Hinweis, und „Load images“ lädt wie bisher direkt.
- **Reihenfolge:** Unter der Mail steht „Reply“ vor „Forward“ und „Move to“.
