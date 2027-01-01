# Gmail in Based

Die Google-Anmeldung öffnet das Postfach über IMAP und SMTP. Optional verwendet Google Contacts dieselbe Anmeldung. Sieben Chatwerkzeuge, darunter Google Drive, können dieselbe Serveranmeldung verwenden. Ein vorhandenes Gmail-Konto mit App-Passwort lässt sich im Kontoeditor umstellen. Dabei bleiben Kennung, Signaturen und der bisherige Abgleich erhalten.

## Postfach verbinden

1. In **Settings → Connections → Google** die Verbindung **Gmail in Based Mail** öffnen.
2. Für den gemeinsamen Zugang **Include Google Contacts** ankreuzen, dann **Sign in with Google** auswählen. Fehlt die Google-Anmeldung auf dem Server, den Betreiber um die einmalige Einrichtung bitten. Wer den Server selbst betreibt, findet die Schritte unter [Google-Client für einen eigenen Server](#google-client-für-einen-eigenen-server).
3. Das Google-Konto auswählen und die angezeigten Rechte prüfen. Die Google-Anmeldung für IMAP und SMTP verlangt vollständigen Mailzugriff. Dazu gehören Lesen, Versenden, Ändern und endgültiges Löschen von E-Mails. Nur einem vertrauten Based-Server diesen Zugriff erteilen.
4. Zurück in Based prüft der Server den Posteingang und die ausgehende Verbindung. Der Abgleich startet nach erfolgreicher Prüfung. Bei einem pausierten Konto bleibt der Abgleich pausiert.

**Google → Enable contact sync** startet den Abgleich mit People erst nach deiner Bestätigung. Dabei können Kontakte aus anderen Konten zu Google gelangen. Löschungen müssen gesondert freigegeben werden. **Pause contact sync** pausiert den Abgleich unabhängig vom Postfach. Wer nur Kontakte braucht, wählt **Google → Contacts only**. Ist dasselbe Adressbuch bereits separat verbunden, beim Einrichten des Postfachs den Haken für Kontakte weglassen.

Für ein bereits verbundenes Postfach den Kontoeditor öffnen. Dort führt **Sign in to Gmail again** erneut durch die Anmeldung. Google muss die hinterlegte Adresse als Adresse des ausgewählten Kontos bestätigen. Ein Alias kann bei dieser Prüfung abweichen. Die erneute Anmeldung mit gesetztem Haken behält die Zuordnung zu People und den bisherigen Abgleichstatus. Ohne Haken endet der Kontaktzugriff über das Postfach. Eine spätere neue Verbindung startet wieder pausiert.

## Google Calendar mit derselben Anmeldung

**Include Google Calendar** im Anmeldeformular (oder **Settings → Connections → Google → Google Calendar**) nimmt den
Kalender in dieselbe Anmeldung auf: die Kalender des Kontos stehen dann in Calendar und auf Home und lassen sich dort
ändern. Besteht die Anmeldung schon, fragt Google genau einmal neu; Postfach, Kontakte und Werkzeuge bleiben. Der
Server spricht Googles CalDAV-Schnittstelle mit dem Zugriffstoken der Anmeldung an, ein Passwort gibt es nicht.

Im Google-Cloud-Projekt des Clients muss dafür die **CalDAV API** aktiviert sein
([API-Bibliothek](https://console.cloud.google.com/apis/library/caldav.googleapis.com)), und der
Zustimmungsbildschirm braucht den Bereich `https://www.googleapis.com/auth/calendar`. Chat und Agenten nutzen diese
Verbindung nicht; für sie gibt es **Include Workspace chat tools** (Googles MCP-Server). **Manage → Disconnect
calendar** trennt nur den Kalender. Nimmt jemand Based im Google-Konto den Zugriff, steht an der Zeile und im Kalender
ein Satz mit **Sign in again**.

## Werkzeuge ohne Postfach verbinden

Unter **Settings → Connections → Google Workspace tools** die gewünschten Dienste auswählen, **Use on all my devices** aktiviert lassen und **Sign in with Google** wählen. Auf einem eingerichteten Server können Eigentümer zum Beispiel Drive und Docs gemeinsam freigeben. Based fragt dafür keinen Mailzugriff ab. Bei einer Teilfreigabe lässt sich die Auswahl ändern und die Anmeldung wiederholen. Die Freigabe gilt zunächst nur für den Chat. Wer Drive auf einzelne Ordner beschränken möchte, verwendet die direkte Anmeldung auf dem Gerät.

Für einen Server mit Mail und Workspace einen zweiten Web-Client mit derselben Weiterleitungsadresse anlegen und **Use this client for an AI-powered agent** wählen. Die Zugangsdaten als `BASED_GOOGLE_WORKSPACE_CLIENT_ID` und `BASED_GOOGLE_WORKSPACE_CLIENT_SECRET` setzen. Die [Workspace-Dienste und Produkt-APIs](https://developers.google.com/workspace/guides/configure-mcp-servers) der angebotenen Werkzeuge aktivieren. Diese Registrierung erteilt noch keinen Zugriff auf ein Konto.

## Chatwerkzeuge mit derselben Anmeldung

Mit eingeschalteter KI und aktualisiertem Server beim Anmelden **Include Workspace chat tools** auswählen.
Jedes Werkzeug einzeln bestätigen. Drive, Docs, Sheets, Slides, Gmail, Calendar und Tasks stehen zur Auswahl. Drive gilt dabei für das ganze Drive.
Die Freigabe für Kontakte ist davon unabhängig. Für ein auf Ordner begrenztes Drive die direkte Anmeldung
unter **Google Workspace** verwenden. Bestehende direkte Zugänge bleiben unverändert.

In Google Cloud die jeweiligen APIs aktivieren und den Web-Client für KI-Agenten konfigurieren.
[Google beschreibt die Voraussetzungen und OAuth-Berechtigungen](https://developers.google.com/workspace/guides/configure-mcp-servers).
Wenn Google einen gewählten Zugriff nicht bestätigt, übernimmt Based die neue Anmeldung nicht.
Falls einzelne Werkzeuge nach der Anmeldung fehlen, zeigt Based die Zahl der verbundenen Werkzeuge an.
In Connections die Verbindung testen und die API-Freigaben prüfen.

Anfragen laufen über den eigenen Based-Server. Das Gerät speichert pro Werkzeug eine Kennung für diesen
Server in seiner geschützten Ablage. Der Server prüft Konto, Werkzeug und Kennung und verwendet nur die
vorgegebene Google-Adresse. Die Google-Zugangsdaten bleiben im Maildienst. Neue Werkzeuge sind nur im Chat
aktiv. Agenten erhalten Zugriff über **Let agents use it**. Eine erneute Anmeldung ersetzt die Verknüpfungen
dieses Postfachs auch für andere Geräte. Pausieren sperrt die verknüpften Werkzeuge vorübergehend.
Zur dauerhaften Abwahl das Konto erneut anmelden und die Auswahl entfernen.

## Google-Client für einen eigenen Server

1. In [Google Cloud](https://console.cloud.google.com/auth/clients) ein Projekt auswählen und den OAuth-Zustimmungsbildschirm samt Zielgruppe einrichten. Für einen Test die entsprechenden Google-Konten als Testnutzer eintragen.
2. Einen OAuth-Client vom Typ **Web application** anlegen. Die in Based angezeigte Adresse mit **Copy redirect URI** kopieren und als autorisierte Weiterleitungs-URI exakt übernehmen, einschließlich Port und Pfad `/oauth/callback`. Die Adresse muss vom Browser aus erreichbar sein. Für einen lokalen Server auf demselben Rechner ist z. B. `http://127.0.0.1:4711/oauth/callback` möglich. Für einen entfernten Server ist HTTPS erforderlich. Auf einem Telefon verweist 127.0.0.1 auf das Telefon selbst.
3. Als Betreiber `BASED_GMAIL_CLIENT_ID` und `BASED_GMAIL_CLIENT_SECRET` in der geschützten Prozessumgebung des Based-Servers setzen und den Dienst neu starten. Damit steht die Anmeldung auch für weitere Konten bereit. Alternativ lässt sich der Client beim Verbinden eines Postfachs über **Set up Google manually** eintragen. Keine Secrets in Git, Browser-Builds oder Freigabelinks ablegen.
4. Die Anmeldung abschließen. Der Google-Client muss die Berechtigungen `openid`, `email` und `https://mail.google.com/` anfordern dürfen. Für Kontakte zusätzlich die [People API](https://console.cloud.google.com/apis/library/people.googleapis.com) aktivieren und `https://www.googleapis.com/auth/contacts` zulassen. Bei unvollständiger Freigabe speichert Based keines der beiden neuen Zugriffsrechte. Für eine öffentliche Bereitstellung sind die Google-Vorgaben zur Überprüfung eingeschränkter Berechtigungen zu beachten. Ein lokaler Funktionstest ersetzt diese Prüfung nicht.

## Labels

Im Posteingang eine oder mehrere Unterhaltungen aus einem Gmail-Konto markieren und **Labels** öffnen. Based zeigt, ob alle, einige oder keine der ausgewählten Nachrichten das jeweilige Label tragen. Die Auswahl ist auf 200 Nachrichten pro Vorgang begrenzt. Das Hinzufügen oder Entfernen eines Labels lässt andere Labels sowie Gelesen- und Sternmarkierungen bestehen. Entfernt man das aktuell geöffnete Label, verschwindet die Nachricht dort nach dem Abgleich. Sie bleibt im Postfach.

Eigene Labels müssen in Gmail für IMAP sichtbar sein. Das Erstellen und Umbenennen von Labels sowie Systemlabels wie Papierkorb sind von dieser Auswahl ausgenommen. Auch über ein Google-App-Passwort verbundene Gmail-Konten können Labels nutzen.

## Betrieb und Entzug

Bei **External → Testing** laufen die [Google-Refresh-Tokens](https://developers.google.com/identity/protocols/oauth2#expiration) für Mail, Kalender, Kontakte und Workspace nach sieben Tagen ab. Danach ist eine erneute Anmeldung erforderlich.

- OAuth-Zustand und PKCE-Verifier gelten einmalig für höchstens zehn Minuten. Based tauscht den Code auf dem Server ein und prüft die durch Google verifizierte E-Mail-Adresse.
- Kurzlebige Zugriffstokens bleiben im Arbeitsspeicher. Der Server speichert die Client-Daten und das Refresh-Token im bestehenden verschlüsselten Mail-Speicher. Der Eintrag hat eine eigene Versionskennung und ist kryptografisch an die Kontokennung und E-Mail-Adresse gebunden. Ältere Server können ihn nicht als Passwort lesen.
- IMAP, IDLE, SMTP und optional die People API teilen sich die Token-Erneuerung. Bei verweigertem Zugriff erneut anmelden. Google Workspace kann IMAP oder den Zugriff durch Drittanbieter sperren.
- **Remove** entfernt das Konto und die gespeicherte Berechtigung von diesem Based-Server. Zur vollständigen Aufhebung der Google-Freigabe auch die [Verbindungen des Google-Kontos](https://myaccount.google.com/connections) prüfen.
- Bei `redirect_uri_mismatch` die im Formular angezeigte Adresse mit den Einstellungen des Google-Clients vergleichen. Ein anderer Port, ein abweichender Rechnername oder ein zusätzlicher Schrägstrich genügen für eine Abweichung.

## Technischer Nachweis

Die Tests in `apps/server/test/mail-gmail.test.ts` verwenden simulierte Antworten der Google-Endpunkte. Sie prüfen den Codeaustausch, den Kontowechsel, abgelaufene Anmeldungen, die Verschlüsselung, die gemeinsame Anmeldung für Kontakte, den Entzug der Freigabe und die Erneuerung nach Neustarts. `apps/server/test/mail-imap.test.ts` prüft XOAUTH2 und Label-Operationen über lokale TLS-Testserver mit echten IMAP- und SMTP-Clients. Die Anmeldung an einem produktiven Google-Konto ist noch offen.

[Google OAuth für Webserver](https://developers.google.com/identity/protocols/oauth2/web-server) · [XOAUTH2 für Gmail](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol) · [Gmail-Erweiterungen für IMAP](https://developers.google.com/workspace/gmail/imap/imap-extensions)
