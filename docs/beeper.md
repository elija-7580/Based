# Beeper lesen

Die Quelle ist optional und standardmäßig aus. Der bestehende Weg über Exporte bleibt erhalten.
Für die persönliche Nutzung läuft [Beeper Desktop oder Beeper Server](https://developers.beeper.com/desktop-api/)
auf demselben Rechner wie der verwendete Based-Dienst. Based erreicht Beeper ausschließlich unter
`127.0.0.1:23373`. Bei einem entfernten Based-Server wird der Mac nicht angesprochen.

1. Lokale API aktivieren. Auf dem Mac nach Möglichkeit einen Token mit Leserechten erstellen.
   Die Sitzung von Beeper Server hat auch Schreibrechte. Based verwendet nur GET für die
   Konto-, Chat- und Nachrichtenlisten. Es setzt keine Lesebestätigung und überträgt keine Entwürfe.
2. Den Token allein in einer privaten Datei außerhalb des Workspace ablegen. Sie muss dem Benutzer
   des Based-Diensts gehören, nur diesem zugänglich sein (z. B. Modus 0600) und darf kein Symlink sein.
   Dem Based-Prozess in `BASED_BEEPER_TOKEN_FILE` den absoluten Dateipfad mitgeben und ihn neu starten.
3. Als Besitzer unter Settings → Connections → Beeper oder im Menü der Inbox unter
   „Beeper messages…“ auf „Find accounts“ klicken. Je Konto „Choose chats“ und einen Chat wählen.
   Weitere Chats können hinzukommen. „Refresh“ prüft den bereits geladenen Bereich erneut.
   Bei Bedarf ältere Nachrichten nachladen. Auch ohne weitere Seiten kann Beeper
   einen lückenhaften Verlauf liefern.
4. Auf Wunsch je Chat „Keep up to date“ einschalten. Ohne diesen Schalter bleibt der Chat nur im Tab.

Die Ansicht enthält nur ausgewählte Chats. Neue Konten und Chats kommen nie von selbst dazu. Jeder Chat
nennt Gerät, Netzwerk, Konto, letzten erfolgreichen Abruf und den ältesten geladenen Zeitpunkt. „For you“
erkennt einige direkte Fragen und Zusagen anhand des Textes. „New since refresh“ vergleicht die letzte
Seite mit der vorherigen Ansicht. Beim ersten Abruf im Tab erscheinen alle geladenen Nachrichten.
Es gibt keine Übertragung an ein externes Modell und keinen Versand. Ein Entzug wird beim nächsten
betroffenen Abruf erkannt. Bei Folgeabrufen vergleicht der Dienst auch die Benutzerkennung des gewählten Kontos.

## Chats auf dem Host behalten

„Keep up to date“ ist je Chat eine eigene Entscheidung und standardmäßig aus. Eingeschaltet liest der
Based-Dienst diesen Chat alle fünf Minuten über dieselben drei GET-Abfragen, auch wenn kein Based-Fenster
offen ist. Weitere Rechte entstehen dadurch nicht.

- Der Bestand liegt verschlüsselt in `<db>.beeper`, der Schlüssel daneben in `<db>.beeper.key` (beide
  Modus 0600). Das schützt vor anderen Benutzern des Rechners und vor einer einzeln kopierten Datei. Jeder
  Prozess, der auf dem Host unter demselben Benutzer läuft, kann beide Dateien und den Beeper-Token lesen.
  Wer dort Agenten oder andere Programme unter dieser Kennung startet, vertraut ihnen auch diese Chats an.
  Based reicht den Bestand nicht an Workspace, Sync, Exporte, Sicherungen, Agenten oder Protokolle weiter.
- Behalten werden höchstens 20 Chats und je Chat die neuesten 500 Nachrichten ohne Doppelte, dazu Entwurf,
  Zuordnungen, erledigte und zurückgestellte Hinweise. Was älter ist, fällt samt seinen Zuordnungen weg, auch
  nach „Load older messages“ und nach einem Neustart. Die Ansicht weist dann auf fehlende ältere Nachrichten hin.
  Änderungen gelten 24 Stunden lang als neu.
- Der lokale Zugriff für das Hauptgespräch gilt für einen Chat im Tab nur dort. Beim Einschalten von „Keep up
  to date“ beginnt er deshalb auf „aus“. Wer ihn danach erlaubt, erlaubt ihn auf allen Geräten, die die
  behaltenen Chats zeigen.
- Ein anderes Gerät zeigt zunächst nichts an. Der Besitzer öffnet dort „Copies on the Based host“ → „List
  copies“. Die Liste nennt nur Chat, Konto und letzten Abruf. Erst „Show on this device“ lädt Nachrichten.
  Zuordnungen und Entscheidungen werden je Nachricht zusammengeführt. Beim Entwurf gilt die letzte Speicherung.
  Ein Entwurf über 20.000 Zeichen bleibt ungekürzt im Tab, die Ansicht nennt die Grenze. Andere Chats werden
  davon unabhängig gespeichert. Nicht gespeicherte Änderungen sind am Chat gekennzeichnet.
- Ist Beeper nicht erreichbar, bleibt der Verlauf verborgen und die Ansicht nennt den letzten erfolgreichen
  Abruf. Der nächste erfolgreiche Abruf holt den Zeitraum einmal nach. Der lokale Zugriff für das
  Hauptgespräch muss danach erneut erlaubt werden. Nach einem Neustart gibt der Dienst erst Nachrichten
  heraus, wenn Beeper Token und angemeldete Person bestätigt hat.

### Trennen und löschen

- „Disconnect“ gilt nach einer Rückfrage nur für dieses Gerät und seine Tabs. Die Kopien auf dem Host bleiben
  und werden weiter aktualisiert.
- Gelöscht wird eine Kopie beim Ausschalten, mit „Remove“ oder über „Copies on the Based host“ einzeln
  („Delete copy“) oder gesamt („Delete all copies“). Das geht auch, wenn Beeper auf diesem Gerät nicht
  verbunden ist. Andere Tabs desselben Browsers leeren danach ihre Ansicht. Andere Geräte folgen beim nächsten Abgleich.
- Von selbst löscht der Dienst bei abgelehntem oder entferntem Token und wenn im Konto eine andere Person
  angemeldet ist. Ohne `BASED_BEEPER_TOKEN_FILE` entfernt er den Bestand beim Start.
- Fehlt ein Konto in Beeper, zählt ein Tag ab dem ersten beobachteten Fehlen. Der Zeitpunkt übersteht
  Neustarts und verfällt, sobald das Konto wieder erscheint. War der Host aus oder im Ruhezustand, löscht er
  frühestens nach 30 Minuten durchgehender Prüfung. Ein Konto, das Beeper noch nennt, aber nicht verbunden
  ist, pausiert ohne Frist. Seine Kopie bleibt, bis der Besitzer sie löscht.
- Lässt sich eine Kopie nicht von der Platte löschen, zeigt Based sie nicht mehr an, meldet den Fehler und
  versucht es weiter. Ein Vermerk neben der Datei verhindert, dass sie nach einem Neustart zurückkommt. Kann
  auch der Vermerk nicht geschrieben werden, sagt die Meldung das. Die übrigen Chats bleiben unberührt.
  Ist die Verbindung auf dem Host bereits abgeschaltet, steht ein Löschfehler nur im Serverprotokoll.
- Eine unlesbare Datei bleibt liegen und wird gemeldet. Erst „Delete all copies“ entfernt sie, zusammen mit dem Schlüssel.

iMessage und andere Konten, die nur auf dem Mac laufen, liefern nichts, solange der Mac aus ist. Nur eine
auf einem durchgehend laufenden Server eingerichtete Beeper-Verbindung arbeitet dann weiter. Geänderte und
gelöschte Nachrichten fallen nur im geladenen Bereich auf. Was Beeper nicht meldet, kann Based nicht erkennen.
Ein leerer älterer Zeitraum belegt deshalb nicht, dass niemand geantwortet hat. Based verschickt für
Beeper-Änderungen keine Push-Mitteilungen.

## Im aktuellen Tab

- Die Inbox zeigt unter „For you“ je Gespräch höchstens einen offenen Hinweis, unter „All“ die
  geladenen Nachrichten. Der Beeper-Lesestand stammt von der Chatauswahl. „Dismiss“, „Restore“
  und „Snooze for 1 hour“ ändern nur Hinweise in Based, nie den Zustand in Beeper. Eine erkannte Lieferung kann eine
  passende Zusage desselben Absenders ausblenden. Die Erkennung ist eine Texthilfe und kann irren.
- Quick Find durchsucht die geladenen Nachrichten mit den übrigen Treffern. Chatname, Netzwerk,
  Konto, Absender und Text sind durchsuchbar. Ein Treffer öffnet die Nachricht in der Based-Inbox.
  Die Suche schreibt keine Nachricht in den Workspace-Index. Bei sichtbarem Tagesbriefing zeigt
  Home bis zu vier Änderungen oder offene Hinweise als lokale Belege außerhalb des Modellkontexts.
  Weitere führen in die Inbox. Hauptgespräch und Home nutzen dieselbe Auswertung.
- Nachrichten, die mit derselben Aufgabe verknüpft sind, erscheinen im Briefing als eine Zeile mit Änderung,
  Bedeutung und nächstem Schritt. „Show … sources“ öffnet jede Nachricht dahinter einzeln. Based ändert die
  Aufgabe nicht. Eine erledigte Aufgabe beendet den Hinweis.
- Ein anderer Tag als in der Aufgabe gilt nur dann als bestätigt, wenn die eigene Nachricht im Einzelchat klar
  zusagt und sich auf genau einen Tag bezieht. Eine Frage wie „Montag?“, „nicht Montag“, mehrere Tage in
  einer Nachricht, ein Widerspruch oder ein „Ja“ nach einer anderen Frage bestätigen nichts. Based rät dann, nachzufragen.
- „Details“ vermerkt Person und Firma als private Beschriftung der einzelnen Nachricht. Vorhandene
  Projekte und Aufträge lassen sich über ihre ID auswählen und öffnen. Diese Zuordnung ändert keine
  Aufgabe und keine Kontaktseite. „Reply to this message“ legt einen bearbeitbaren Entwurf für
  dieses Gespräch an. Er bleibt beim Wechsel der Ansicht erhalten. Fällt die Nachricht, auf die er sich
  bezieht, beim Aktualisieren weg oder ändert sie sich, bleibt der eigene Text stehen und nur der Bezug entfällt.
- „Remove“ entfernt ein Gespräch. „Disconnect“, Neuladen, ein gemeldeter Wechsel der Sync-Verbindung
  und ein gemeldeter Widerruf leeren den Tab einschließlich Entwürfen und Zuordnungen. Nur behaltene Chats
  kommen nach dem Neuladen wieder. Wechselt die Based-Verbindung, erreichen noch wartende Aufträge den neuen
  Server nicht. Die letzten Zeichen vor dem Wechsel können dabei verloren gehen. Zur dauerhaften Deaktivierung die Variable entfernen und den Dienst
  neu starten. Den Token bei Beeper separat widerrufen.

## Lokale Freigaben

Home und das Hauptgespräch unterscheiden sich: Home zeigt dem Besitzer Änderungen und offene Hinweise aus allen
geladenen Chats. Das Hauptgespräch zeigt nur Chats, für die „Allow local access“ eingeschaltet ist. Beides
ist eine lokale Anzeige neben dem Gespräch. An ein Modell geht in beiden Fällen nichts.

Die lokale Suche und das Briefing lassen sich nach Datum, Person, Projekt und Inhalt eingrenzen. Die Suche
beantwortet einfache Fragen wie „Wann kommt die Lieferung?“ mit Originalnachrichten, Kanal und Zeitpunkt und öffnet jeden
Beleg. Sie formuliert keinen eigenen Text. Heißen mehrere Kontakte gleich, fragt sie zuerst nach Konto und Chat.
Nennt das Gespräch verschiedene Tage oder fehlen ältere Nachrichten, steht das dabei.
Antwortentwürfe entstehen aus bearbeitbaren Vorlagen, lassen sich ändern, verwerfen und wieder öffnen und werden nie
versendet. Entwürfe behaltener Chats stehen auch auf den anderen Geräten des Besitzers bereit, alle übrigen nur im Tab.
Bei einem vorübergehenden Verbindungsfehler bleibt der Verlauf verborgen. Nach dem erneuten Abruf muss der
lokale Zugriff wieder freigegeben werden. Die Anzeige nennt den letzten erfolgreichen Abruf.

Ein Beitrag erscheint im privaten Kontaktverlauf erst nach Bestätigung der E-Mail-Zuordnung für genau
diese Nachricht. Die Zuordnung bleibt privat beim Besitzer und legt keinen gemeinsamen CRM-Eintrag an.

Tests für [Freigabe und Widerruf](../apps/web/src/messenger/private.test.tsx),
[behaltene Chats auf dem Host](../apps/server/test/beeper-kept.test.ts),
[behaltene Chats im Browser](../apps/web/src/messenger/kept.test.tsx),
[Verbindungs- und Personenwechsel](../apps/web/src/messenger/kept-guards.test.tsx),
[mehrere Tabs und Gerätekopien](../apps/web/src/messenger/kept-tabs.test.tsx),
[Tab-Sitzung](../apps/web/src/messenger/session.test.ts),
[Termine und Bestätigung](../packages/brain/test/messenger-dates.test.ts) und
[Briefing und Zusammenführung](../packages/brain/test/messenger.test.ts)
