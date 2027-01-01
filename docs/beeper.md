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
   Weitere Chats können hinzukommen. „Refresh“ ersetzt die sichtbare Historie dieses Chats durch
   die neueste Seite. Älteres bei Bedarf erneut laden. Auch ohne weitere Seiten kann Beeper
   einen lückenhaften Verlauf liefern.

Die Ansicht enthält nur die manuell geladenen Nachrichten. „For you“ erkennt einige direkte Fragen
und Zusagen anhand des Textes. „New since refresh“ vergleicht die letzte Seite mit der vorherigen
Ansicht. Beim ersten Abruf erscheinen alle geladenen Nachrichten. Es gibt keine Hintergrundabfrage,
keine Agentenfreigabe und keinen Versand. Ein Entzug wird beim nächsten betroffenen Abruf erkannt.
Entwürfe, Suchergebnisse und ausgeblendete Hinweise bleiben nur in der geöffneten Ansicht.
Verlassen, „Disconnect“ und Abruffehler leeren sie. Zur dauerhaften Deaktivierung die Variable
entfernen und den Dienst neu starten. Den Token bei Beeper separat widerrufen.
