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

Die Ansicht enthält nur die manuell geladenen Nachrichten. „For you“ erkennt einige direkte Fragen
und Zusagen anhand des Textes. „New since refresh“ vergleicht die letzte Seite mit der vorherigen
Ansicht. Beim ersten Abruf erscheinen alle geladenen Nachrichten. Es gibt keine Hintergrundabfrage,
keine Übertragung an ein externes Modell und keinen Versand. Ein Entzug wird beim nächsten betroffenen Abruf erkannt.
Bei Folgeabrufen vergleicht der Dienst auch die Benutzerkennung des gewählten Kontos.

## Im aktuellen Tab

- Die Inbox zeigt unter „For you“ je Gespräch höchstens einen offenen Hinweis, unter „All“ die
  geladenen Nachrichten. Der Beeper-Lesestand stammt von der Chatauswahl. „Dismiss“, „Restore“
  und „Snooze for 1 hour“ ändern nur die lokalen Hinweise. Eine erkannte Lieferung kann eine
  passende Zusage desselben Absenders ausblenden. Die Erkennung ist eine Texthilfe und kann irren.
- Quick Find durchsucht die geladenen Nachrichten mit den übrigen Treffern. Chatname, Netzwerk,
  Konto, Absender und Text sind durchsuchbar. Ein Treffer öffnet die Nachricht in der Based-Inbox.
  Die Suche schreibt keine Nachricht in den Workspace-Index. Bei sichtbarem Tagesbriefing zeigt
  Home bis zu vier Änderungen oder offene Hinweise als lokale Belege außerhalb des Modellkontexts.
- „Details“ vermerkt Person und Firma als private Beschriftung der einzelnen Nachricht. Vorhandene
  Projekte und Aufträge lassen sich über ihre ID auswählen und öffnen. Diese Zuordnung ändert keine
  Aufgabe und keine Kontaktseite. „Reply to this message“ legt einen bearbeitbaren Entwurf für
  dieses Gespräch an. Er bleibt beim Wechsel der Ansicht erhalten. Wenn der Bezug beim Aktualisieren
  wegfällt oder sich der Beleg ändert, entfällt auch der darauf bezogene Entwurf.
- „Remove“ entfernt ein Gespräch. „Disconnect“, Neuladen, ein gemeldeter Wechsel der Sync-Verbindung
  und ein gemeldeter Widerruf leeren den Bestand einschließlich Entwürfen und Zuordnungen. Es gibt keine
  dauerhafte Speicherung oder Übertragung auf andere Geräte. Zur dauerhaften Deaktivierung die
  Variable entfernen und den Dienst neu starten. Den Token bei Beeper separat widerrufen.

## Lokale Freigaben

Im Hauptgespräch lässt sich jedes geladene Gespräch über „Allow local access“ separat freigeben.
Die lokale Suche und das Briefing lassen sich nach Datum, Person, Projekt und Inhalt eingrenzen.
Antwortentwürfe entstehen aus bearbeitbaren Vorlagen. Sie werden weder versendet noch mit anderen Geräten geteilt.
Bei einem vorübergehenden Verbindungsfehler bleibt der Verlauf verborgen. Nach dem erneuten Abruf muss der
lokale Zugriff wieder freigegeben werden. Die Anzeige nennt den letzten erfolgreichen Abruf.

Ein Beitrag erscheint im privaten Kontaktverlauf erst nach Bestätigung der E-Mail-Zuordnung für genau
diese Nachricht. Die Zuordnung gilt im aktuellen Tab und legt keinen gemeinsamen CRM-Eintrag an.
[Tests für Freigabe und Widerruf](../apps/web/src/messenger/private.test.tsx)
