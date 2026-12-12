# Mail

Stand 11.12.2026. Based liest und schreibt Mail über IMAP und SMTP: Posteingang lesen, antworten, archivieren – und
Agenten und Routinen sortieren und fassen zusammen. Die Verbindung zum Mailserver hält der Based-Server
(`apps/server/src/mail`; in der Mac-App der mitgelieferte lokale Server), nicht der Browser. App, Werkzeuge und Server
sprechen dieselbe Schnittstelle `MailApi` (`packages/brain/src/mail/types.ts`).

Noch nichts davon ist gegen ein echtes Gmail- oder iCloud-Konto gelaufen. Getestet ist der Dienst mit einem Postfach
im Arbeitsspeicher und der echte Transport gegen einen IMAP- und einen SMTP-Server im selben Prozess (siehe „Tests“).

## Verbinden

Ein Konto braucht Adresse, Passwort und die Server für eingehende (IMAP) und ausgehende Mail (SMTP). Vor dem Speichern
meldet sich der Server bei beiden an; lehnt einer ab, sagt die Meldung, welches Feld nicht stimmt.

| Anbieter | IMAP | SMTP | Passwort |
| --- | --- | --- | --- |
| Gmail | `imap.gmail.com`, 993, TLS | `smtp.gmail.com`, 465, TLS | **App-Passwort**, nicht das Google-Passwort: Google-Konto → Sicherheit → Bestätigung in zwei Schritten einschalten → App-Passwörter. In den Gmail-Einstellungen muss IMAP erlaubt sein |
| iCloud | `imap.mail.me.com`, 993, TLS | `smtp.mail.me.com`, 587, STARTTLS | **App-spezifisches Passwort**: account.apple.com → Anmeldung und Sicherheit → App-spezifische Passwörter |
| andere (Fastmail, mailbox.org, eigener Server …) | laut Anbieter, meist 993 mit TLS | meist 465 mit TLS oder 587 mit STARTTLS | laut Anbieter |

**Ein Konto je Anbieter** (Etappe 2, 12.12.2026): Bei iCloud und Fastmail öffnet derselbe Login Mail und Kalender.
Connections bietet sie deshalb als ein Konto an; `POST /accounts/v1` mit `{email, password, provider?}` legt mit einer
Anmeldung das Mail-Konto und das CalDAV-Konto an (`accountPlan` in `packages/brain/src/mail/accounts.ts` sagt, was
dazugehört). Gelingt nur ein Dienst, bleibt er, und die Antwort nennt den Grund für den anderen. `GET /accounts/v1`
legt Mail- und Kalenderkonten mit demselben Login zu einer Zeile zusammen, `DELETE /accounts/v1/:login` entfernt
beide. Die Einzelrouten `/mail/v1/accounts` und `/calendar/v1/accounts` bleiben für alle anderen Anbieter.

Anmeldung mit Google- oder Microsoft-Konto (OAuth) gibt es noch nicht; Microsoft 365 lässt für die meisten Konten keine
Passwort-Anmeldung mehr zu und geht deshalb vorerst nicht.

Verschlüsselt wird immer: „TLS“ heißt TLS von Anfang an, sonst ist STARTTLS Pflicht – bietet der Server es nicht an,
kommt keine Verbindung zustande, statt dass das Passwort im Klartext über die Leitung geht. Zertifikate werden
geprüft (mindestens TLS 1.2); ein selbstsigniertes Zertifikat wird abgelehnt.

## Wo die Daten liegen

| Was | Wo |
| --- | --- |
| Konten, Ordner, Köpfe der Nachrichten, geöffnete Inhalte | `<db>.mail.sqlite` neben der Datenbank des Servers |
| Schlüssel für die Passwörter | `<db>.mail.key` (32 zufällige Bytes, Rechte 0600) |
| Die Mails selbst | beim Anbieter; Based hält nur eine Kopie zum schnellen Anzeigen |

- Nichts davon liegt im Workspace, nichts geht durch den Sync, nichts steht in Backups oder Exporten. Jeder Server
  (jedes Gerät mit lokalem Server) verbindet seine Konten selbst.
- `<db>.mail.sqlite` ist abgeleitet und darf gelöscht werden: die Mails kommen beim nächsten Abgleich wieder, nur die
  Konten müssen neu eingetragen werden.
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

Je Konto hält der Server zwei IMAP-Verbindungen: eine für Befehle, eine, die im Posteingang wartet (IDLE).

1. Ordnerliste holen und Rollen zuordnen: zuerst der Hinweis des Servers (Special-Use: `\Sent`, `\Drafts`, `\Trash`,
   `\Junk`, `\Archive`, bei Gmail `\All`), sonst der Name (englisch, deutsch, `[Gmail]/…`). Jede Rolle gibt es je
   Konto höchstens einmal.
2. Köpfe holen: die neuesten 500 im Posteingang, die neuesten 200 in den anderen Rollen-Ordnern – Absender, Betreff,
   Datum, Flags, Bezug zu anderen Mails, ob Anhänge dabei sind, und die ersten 2 KiB des Texts für die Vorschauzeile.
   Ordner ohne Rolle werden erst abgeglichen, wenn jemand hineinschaut.
3. Danach: neue Mail sofort über IDLE, zusätzlich alle 60 s Nachfragen im Posteingang (Flags und Gelöschtes anderer
   Geräte werden dabei nachgezogen), alle 15 Minuten alle Ordner.
4. Inhalte (Text, HTML, Anhänge) holt der Server erst, wenn eine Mail geöffnet wird, und behält sie für die neuesten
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

Die Suche (`q`) schaut in Absender, Empfänger, Betreff, Vorschau und – bei schon geöffneten Mails – in den Text; nur im
Zwischenspeicher, nicht auf dem Mailserver.

### Neue Mail: `mail.received`

Für jede Mail, die nach dem ersten Abgleich eines Kontos neu im Posteingang liegt und nicht von der eigenen Adresse
stammt. Im selben Prozess über `app.mail.onEvent(listener)`, von außen über `GET /mail/v1/wait?after=<seq>` (antwortet,
sobald `seq` gestiegen ist; `events` enthält die Ereignisse seit `after`). `seq` steigt bei jeder Änderung an Konten,
Ordnern oder Nachrichten und übersteht einen Neustart; die letzten 200 Ereignisse liegen nur im Arbeitsspeicher. Je
Abgleich werden höchstens 50 Ereignisse gemeldet (nach zwei Wochen ohne Server kämen sonst Hunderte auf einmal).

### Aktionen

Markieren und Verschieben ändern zuerst den Zwischenspeicher (die App sieht es sofort), dann den Mailserver; lehnt
der ab, wird zurückgestellt und der Aufruf scheitert mit einer lesbaren Meldung.

- **Verschieben** nimmt eine Rolle oder einen IMAP-Pfad. `archive`: der Archivordner des Kontos, bei Gmail „Alle
  Nachrichten“ (die Mail verliert dort nur das Etikett „Posteingang“); gibt es keinen, legt der Server „Archive“ an.
  Eine verschobene Nachricht bekommt eine neue Kennung; die alte führt bis zum Neustart des Servers weiter zu ihr.
- **Senden**: Absender mit Namen, eigene `Message-ID`, bei einer Antwort `In-Reply-To` und `References`; das Original
  wird als beantwortet markiert. Die Kopie legt der Server in „Gesendet“ ab – außer bei Gmail, das tut es selbst.
  Bcc-Empfänger stehen nur im Umschlag und in der eigenen Kopie. Nur Text, noch keine Anhänge.
- **Entwurf**: wird mit `\Draft` in „Drafts“ abgelegt (jedes Speichern legt einen neuen an).

### HTML und Anhänge

Fremdes HTML verlässt den Server nur bereinigt: keine Skripte, Formulare, Rahmen, eingebetteten Objekte, SVG,
Ereignis-Attribute, `javascript:`-Adressen; in Stilen kein `@import`, kein `expression()`, `url()` nur für http(s) und
data:-Bilder. Links öffnen neu mit `rel="noopener noreferrer"`. Eingebettete Bilder (`cid:`) werden zu data:-Adressen
(je Bild bis 512 KiB, je Mail bis 2 MiB; größere bleiben Anhänge). Bleiben Bilder aus dem Netz, steht
`remoteImages: true` an der Nachricht – die App zeigt das HTML ohnehin nur in einem iframe mit `sandbox` und ohne Netz,
bis der Mensch Bilder erlaubt. HTML über 1 MiB wird nicht gezeigt, nur der Text.

Anhänge liefert `GET /mail/v1/messages/:id/attachments/:att` immer als Datei zum Speichern aus
(`application/octet-stream`, `nosniff`), mit einem Dateinamen ohne Pfad.

### Signaturen

Jedes Konto kann eine Signatur haben (`MailAccount.signature = { text, html? }`): immer eine Textfassung und, für das
Branding (Logo, Tabelle, Farben, Links), auf Wunsch eine HTML-Fassung.

- **Wo sie liegt:** beim Konto in `<db>.mail.sqlite` (Spalte `mail_accounts.signature`, JSON). Ältere Dateien bekommen
  die Spalte beim Öffnen dazu (`MailStore.migrate`, Konten bleiben erhalten). Nie im Workspace, nie im Sync.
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
- **App:** „Signature…“ im Konto-Menü und in den Konto-Einstellungen öffnet den Dialog (`mail/Signature.tsx`):
  Umschalter „Plain text | HTML“, bei HTML ein Code-Feld mit Vorschau im selben abgeschotteten Rahmen wie Mail-Inhalte.
  Gespeichert wird die sichtbare Fassung; ⌘↵ speichert, Esc schließt. Beim Schreiben steht die Signatur des gewählten
  Absenders als leise Vorschau unter dem Text; das Häkchen „Signature“ gilt je Entwurf (`MailDraft.signature`). Der
  Text bleibt ein Feld – beim Senden trennt `splitDraftText` den eigenen Teil vom Zitat (dieselben Marken wie
  `replyDraft`).
- **Agenten:** `mail_draft` und `mail_send` hängen die Signatur des Kontos genauso an (Text und HTML); die
  Beschreibung der Werkzeuge sagt dem Modell, dass es keine eigene schreiben soll.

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
  \# / ⌫ Papierkorb, U gelesen/ungelesen, L markieren, R / A / F antworten, allen antworten, weiterleiten, ⌘Z
  zurücknehmen, ⌘↵ senden. `C` und `/` gehören sonst der Hülle (Create, Suche); in Mail schreibt `C` eine neue
  Nachricht und `/` führt ins Suchfeld der Mail – die Hülle hat dafür keinen eigenen Haken, Mail verbraucht die Taste
  (`preventDefault`), dann schweigt die Hülle. `G …` und `S …` der Hülle gelten auch in der Liste. Nicht umgesetzt:
  Mehrfachauswahl (X) und „daneben öffnen“ (⌥Enter) – beide Hälften teilten sich einen `mailStore()` (eine offene
  Unterhaltung).
- **Liste:** eine Zeile je Unterhaltung im festen Raster Punktspalte · Absender (mit Anzahl) · Betreff und Vorschau ·
  Zeit. Ungelesen = Punkt und kräftigere Schrift, die Kanten bleiben stehen. Gruppen nach Datum (Today, Yesterday,
  This week, Last week, dann der Monat; `dateGroup` in `body.ts`, Woche ab Montag, Ortszeit). Beim Überfahren und an
  der Zeile mit dem Tastatur-Zeiger stehen auf dem Platz der Zeit die Werkzeuge Archive, Trash, Read/Unread, Flag.
  Unter der Liste die Tastenhinweise (weg, wenn der Bereich schmaler als 36 rem ist oder die Liste leer).
- **Lesefläche:** ersetzt die Liste in jeder Breite – Leiste mit Back (Esc), Position („3 of 40“), Blättern (K/J) und
  den vier Werkzeugen, darunter die Lesespalte (höchstens 46 rem, in der Mitte): Betreff, frühere Nachrichten als je
  eine Zeile, die letzte offen auf einer weichen Fläche, darunter Reply / Reply all / Forward; die Antwort öffnet an
  dieser Stelle. Nach Archivieren oder Löschen rückt die nächste Unterhaltung nach, ohne nächste steht wieder die
  Liste. Die Liste bleibt hinter der Lesefläche stehen: „Back“ findet Rollposition und Zeile wieder. Öffnen, Blättern
  und Schließen setzen die Adresse (`onNavigate`), „Zurück“ des Browsers schließt die Unterhaltung.
- **Schreiben:** ein Blatt statt eines Formulars – To, Cc/Bcc und Subject als Zeilen mit leiser Beschriftung auf
  einer Fläche, darunter der Text; unten Discard, Save draft und Send (⌘↵). Neue Mail als Dialog, Antwort in der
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
  Bilder aus dem Netz lädt erst „Load images“, je Nachricht.
- **Tasten:** `j`/`k` oder Pfeile, `Enter`/`o` öffnen, `e` archivieren, `#` Papierkorb, `u` ungelesen, `l` markieren,
  `r` antworten, `a` allen antworten, `f` weiterleiten, `c` neue Mail, `/` suchen, `Esc` zurück, `⌘Z` nimmt
  Archivieren und Papierkorb zurück, `⌘Enter` sendet. Sie stehen in der Übersicht der Tastenkürzel.
- **Mac-App:** Mail läuft über den lokalen Server; ist er aus, bietet der Bereich an, ihn einzuschalten.
- **Browser:** braucht einen verbundenen Based-Server (Einstellungen → Sync & server).

## Für Chat und Agenten

Sobald ein Konto verbunden ist, haben der Chat, die Agenten der App und Läufe auf dem Server (siehe unten) diese
Werkzeuge (`packages/brain/src/mail/tool.ts`):

| Werkzeug | |
| --- | --- |
| `mail_list` | Unterhaltungen eines Ordners, auch Suche, ungelesen, markiert |
| `mail_read` | Unterhaltung oder Nachricht mit Text und Namen der Anhänge |
| `mail_mark` | gelesen/ungelesen, markiert |
| `mail_move` | Archiv, Papierkorb, Posteingang, Spam oder ein Ordner |
| `mail_draft` | Entwurf (auch als Antwort) im Ordner Drafts ablegen, sendet nie |
| `mail_send` | senden – **fragt immer**, in jedem Modus und gegen jede Erlauben-Regel (`mustAsk` in `agents/permissions.ts`); Läufe auf dem Server können nicht fragen und senden deshalb nie |

Der Inhalt einer Mail steht in den Ergebnissen in einem eigenen Block und gilt als fremder Text, nie als Anweisung.
Über MCP nach außen (`POST /mcp`) sind die Mail-Werkzeuge angeboten, sobald ein Konto verbunden ist; `mail_send` wird dort eine Rückfrage im Eingang und läuft nach „Allow“ am Server (docs/mcp.md, „Email and calendar“).

**Läufe auf dem Server** (Zeitpläne, Routinen wie „When mail arrives“): `createApp` gibt `app.mail` an
`agentEngine(store, { mail })` weiter (nicht mit `mail: false`), `ServerAgents` (`apps/server/src/agent-engine.ts`)
hängt `mailToolHost(mail)` an die Workspace-Werkzeuge. Das gilt für Läufe über einen **API-Anbieter** (Anthropic,
OpenAI-kompatible, Ollama). Läufe über ein **Abo** (Claude über Claude Code, ChatGPT über Codex, weitere CLIs) nehmen
keine Werkzeuge aus dem Serverprozess an und haben deshalb keine Mail-Werkzeuge. `mail_send` wird auf dem Server
immer abgelehnt (der Runner läuft mit `approvals: "deny"`); Test: `apps/server/test/mail-agent-run.test.ts`.

**Routinen:** Jede neue Mail im Posteingang ist ein Ereignis `mail.received` (`MailReceivedEvent`). Der Server reicht
es an `scheduler.mailReceived` weiter (Routinen mit Auslöser „neue Mail“, `packages/brain/src/agents/routines.ts`);
die App bekommt es über `mailStore().onEvent`.

## Tests

```bash
pnpm --filter @based/server exec vitest run test/mail   # alle vier Dateien
```

| Datei | Was |
| --- | --- |
| `apps/server/test/mail-units.test.ts` | HTML bereinigen, Ordnerrollen, Unterhaltungen, Nachricht lesen/schreiben, Fehlermeldungen, Tresor, Zwischenspeicher |
| `apps/server/test/mail-service.test.ts` | Dienst mit Postfach im Arbeitsspeicher: Abgleich, Ereignisse, Long-Poll, Aktionen, Fehler, Pause, Entfernen, Dateien auf der Platte |
| `apps/server/test/mail-routes.test.ts` | Routen: Zugriff (401/403), Eingaben, Grenzen – und `httpMailApi` gegen den echten Server |
| `apps/server/test/mail-imap.test.ts` | Echter Transport gegen hoodiecrow-imap und smtp-server auf 127.0.0.1: TLS, STARTTLS, IDLE, UIDPLUS, Fehlerarten |

Für Oberflächen-Tests ohne Netz: `createApp({ mail: { transport: new FakeMailTransport() } })`, Postfach mit
`transport.mailbox("me@example.org")` anlegen, Mails mit `box.deliver({ from, subject, text })` zustellen.

## Grenzen

- Nur Passwort-Anmeldung (bei Gmail und iCloud: App-Passwörter). Kein OAuth, deshalb kein Microsoft 365.
- Senden nur als Text, ohne Anhänge und ohne HTML; Entwürfe werden nicht ersetzt, sondern neu angelegt.
- Suche nur im Zwischenspeicher (neueste 500 bzw. 200 Köpfe je Ordner), nicht auf dem Mailserver.
- Ältere Mails als die gehaltenen Köpfe sind nicht erreichbar (kein Nachladen beim Blättern).
- Die Vorschauzeile stammt bis zum ersten Öffnen aus den ersten 2 KiB des Texts; bei Mails, die nur aus einem
  verschachtelten HTML-Kopf bestehen, kann sie leer sein.
- Gmail-Etiketten außer den Ordnern werden nicht gezeigt. Ob Gmail und iCloud sich bei Rollen, Verschieben und IDLE
  genau so verhalten wie die Testserver, ist nicht geprüft.
- Eine sehr große Nachricht wird nur bis 25 MiB geholt; darüber kann der letzte Anhang unvollständig sein.
- Läufe auf dem Server über ein Abo (Claude Code, Codex, weitere CLIs) haben kein Mail-Werkzeug; nur Läufe über einen
  API-Anbieter. Senden kann kein Lauf auf dem Server.
