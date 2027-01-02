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
  Modus 0600). Wer beide Dateien lesen kann, kann den Bestand öffnen. Er gehört nicht zum Workspace,
  zum Sync, zu Exporten oder Sicherungen und erreicht weder Agenten noch Protokolle.
- Behalten werden höchstens 20 Chats und je Chat die neuesten 500 Nachrichten, dazu Entwurf, Zuordnungen,
  erledigte und zurückgestellte Hinweise. Änderungen gelten 24 Stunden lang als neu.
- Andere Geräte des Besitzers sehen diese Chats nach einmaligem „Find accounts“, danach ohne Klick.
  Zuordnungen und Entscheidungen werden je Nachricht zusammengeführt. Beim Entwurf gilt die letzte Speicherung.
- Ist Beeper nicht erreichbar, bleibt der Verlauf verborgen und die Ansicht nennt den letzten erfolgreichen
  Abruf. Der nächste erfolgreiche Abruf holt den Zeitraum einmal nach. Der lokale Zugriff für das
  Hauptgespräch muss danach erneut erlaubt werden.
- Gelöscht wird der Bestand beim Ausschalten, mit „Remove“ oder „Disconnect“, bei abgelehntem oder
  entferntem Token, wenn im Konto eine andere Person angemeldet ist und wenn das Konto länger als einen
  Tag fehlt. Ohne `BASED_BEEPER_TOKEN_FILE` entfernt der Dienst ihn beim Start.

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
  Bedeutung und nächstem Schritt. Nennt die Aufgabe einen anderen Tag als die neue Nachricht, gilt die
  Verschiebung erst nach einer eigenen Zusage im Einzelchat als bestätigt. Based ändert die Aufgabe nicht.
  Eine erledigte Aufgabe beendet den Hinweis.
- „Details“ vermerkt Person und Firma als private Beschriftung der einzelnen Nachricht. Vorhandene
  Projekte und Aufträge lassen sich über ihre ID auswählen und öffnen. Diese Zuordnung ändert keine
  Aufgabe und keine Kontaktseite. „Reply to this message“ legt einen bearbeitbaren Entwurf für
  dieses Gespräch an. Er bleibt beim Wechsel der Ansicht erhalten. Wenn der Bezug beim Aktualisieren
  wegfällt oder sich der Beleg ändert, entfällt auch der darauf bezogene Entwurf.
- „Remove“ entfernt ein Gespräch. „Disconnect“, Neuladen, ein gemeldeter Wechsel der Sync-Verbindung
  und ein gemeldeter Widerruf leeren den Tab einschließlich Entwürfen und Zuordnungen. Nur behaltene Chats
  kommen nach dem Neuladen wieder. Zur dauerhaften Deaktivierung die Variable entfernen und den Dienst
  neu starten. Den Token bei Beeper separat widerrufen.

## Lokale Freigaben

Im Hauptgespräch lässt sich jedes geladene Gespräch über „Allow local access“ separat freigeben.
Die lokale Suche und das Briefing lassen sich nach Datum, Person, Projekt und Inhalt eingrenzen.
Antwortentwürfe entstehen aus bearbeitbaren Vorlagen und werden nie versendet. Entwürfe behaltener Chats
stehen auch auf den anderen Geräten des Besitzers bereit, alle übrigen nur im Tab. Sind ältere Nachrichten
nicht geladen, weist die Suche darauf hin. Bei einem vorübergehenden Verbindungsfehler bleibt der Verlauf verborgen. Nach dem erneuten Abruf muss der
lokale Zugriff wieder freigegeben werden. Die Anzeige nennt den letzten erfolgreichen Abruf.

Ein Beitrag erscheint im privaten Kontaktverlauf erst nach Bestätigung der E-Mail-Zuordnung für genau
diese Nachricht. Die Zuordnung bleibt privat beim Besitzer und legt keinen gemeinsamen CRM-Eintrag an.

Tests für [Freigabe und Widerruf](../apps/web/src/messenger/private.test.tsx),
[behaltene Chats auf dem Host](../apps/server/test/beeper-kept.test.ts),
[behaltene Chats im Browser](../apps/web/src/messenger/kept.test.tsx) und
[Briefing und Zusammenführung](../packages/brain/test/messenger.test.ts)
