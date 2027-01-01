# Vier Änderungen nach der Einzelabnahme · 01.01.2027

Die Reihenfolge priorisiert zunächst aktuelle Seitendaten und eindeutige Versandmeldungen, danach die Verteilung und Prüfung von Projektarbeit. Die vier Issues bleiben bis zur Integration auf main offen. Der Bericht vom 31.12.2026 bleibt als historischer Vergleich erhalten.

## [#679 · Datenabgleich und Chat](https://github.com/elija-7580/Based/issues/679)

Vor einem ChatGPT- oder Claude-Abo-Chat prüft der Webclient die offenen Änderungen der referenzierten Seite. Das gilt auch für markierten Text und eingefügte Seitenlinks. Bereits abgeglichene Seiten benötigen keinen zusätzlichen Push. Bei offenen Änderungen stößt der Client den Abgleich an und prüft erneut. Nach spätestens 3,5 Sekunden bricht er bei Unklarheit mit einem Hinweis ab. Die Kennung bleibt maßgeblich. Der lokale Worker wartet auf open_link und die Chatregeln prüfen auch den Lesezugriff auf das Ziel.

Mit lokalem Based-Server und 60 Sekunden automatischer Verzögerung war die neue Seite zunächst unbekannt. Nach dem erzwungenen Abgleich lieferten read_page und open_link ihren Titel. Bei unbestätigtem Stand startete die Engine im Test nicht. Die Gegenprobe verwendete Beispieldaten und keine echten Abo-Konten.

[Änderung afcc9cfa2](https://github.com/elija-7580/Based/commit/afcc9cfa2787164537b0f80f416c9d7084904260) · [Testbeleg](https://github.com/elija-7580/Based/blob/afcc9cfa2787164537b0f80f416c9d7084904260/apps/web/src/chat/pageRead.test.ts)

## [#601 · Versand und Rückmeldung](https://github.com/elija-7580/Based/issues/601)

Bei teilweise angenommenem Direktversand nennen die Webansicht und das Mailwerkzeug die vom Mailserver abgelehnten Adressen. Bereits angenommene Empfänger sollen keine zweite Mail erhalten. Der Entwurf wird geschlossen, eine verknüpfte Aufgabe bleibt offen. Die Annahme durch den Mailserver bestätigt noch keine Zustellung ins Postfach.

Tests mit und ohne Anhang, Cc, Bcc, Teilannahme und vollständiger Ablehnung. Vier Browserfälle bestanden. Kein echter Versand. Nach einem Serverneustart kann das Versandjournal zwar den Abschluss, aber nicht die Liste abgelehnter Adressen wiedergeben.

[Änderung 569f6a675](https://github.com/elija-7580/Based/commit/569f6a675d21fe20378f7e4f91b68b680f74025d) · [Testbeleg](https://github.com/elija-7580/Based/blob/569f6a675d21fe20378f7e4f91b68b680f74025d/apps/server/test/mail-routes.test.ts)

## [#796 · Verteilung von Hintergrundaufträgen](https://github.com/elija-7580/Based/issues/796)

Im Web unter Edit project → Execution devices bis zu acht Rechner und optional ein benötigtes Werkzeug auswählen. Der Koordinator wertet aktuelle Rückmeldungen zu Ordner, Werkzeug und Kapazität aus. Das Ziel prüft vor dem Start erneut. Bei einem Hindernis bleibt der Auftrag gebunden und zeigt den Wartegrund. Ohne Gruppe bleibt der bisherige Ablauf erhalten. Feste Zielgeräte haben Vorrang.

Zwei simulierte Peer-Server, drei Aufträge und zwei Plätze. Geprüft wurden unter anderem veraltete Meldungen, entzogener Zugriff, fehlendes Werkzeug, Abbruch, neue Aufträge aus dem Hauptchat und Wiederholung vor der ersten Zuteilung. Der Projekteditor bestand in Chromium und WebKit. Keine physische Rechnergruppe. Der Werkzeugtest prüft die ausführbare Datei, keine Anmeldung. Alle teilnehmenden Rechner müssen die Neuerung unterstützen.

[Änderung b1842dc18](https://github.com/elija-7580/Based/commit/b1842dc18fe6e6b00758d1b49df0f39c9ae1f179) · [Testbeleg](https://github.com/elija-7580/Based/blob/b1842dc18fe6e6b00758d1b49df0f39c9ae1f179/apps/server/test/pinned-peer.test.ts)

## [#799 · Gemeinsame Prüfung von Pull Requests](https://github.com/elija-7580/Based/issues/799)

In der Projektaktivität unter Check pull requests together das Repository und zwei bis 16 PR-Nummern in der gewünschten Reihenfolge eingeben. Load commits zeigt Basis, Commit-IDs und Einzelstatus. Erst Check combination startet die gemeinsame Prüfung in einer temporären Kopie. Konflikte nennen den betroffenen PR und die Dateien. Eine geänderte Auswahl oder Basis macht den Stand ungültig. Es gibt keinen Push oder Merge der geprüften Änderungen.

Temporäres Repository und simulierte GitHub-Antworten. Getestet wurden unter anderem gemeinsam fehlschlagende Änderungen, Konflikte, Abbruch und geänderte Basis. Für einen grünen Status braucht der Server die Commits lokal und ein ausdrücklich freigegebenes Prüfprogramm. Dessen Betreiber muss die Ausführung fremden Codes isolieren. Ohne Programm ist nur eine Konfliktprüfung möglich. Keine Live-Prüfung mit einem GitHub-Konto.

[Änderung db12d9a44](https://github.com/elija-7580/Based/commit/db12d9a44397962cb8127298a17aacb4e90f62a0) · [Testbeleg](https://github.com/elija-7580/Based/blob/db12d9a44397962cb8127298a17aacb4e90f62a0/apps/server/test/pull-combination.test.ts)

## Gemeinsame Prüfung

Je Datenformat bestanden 171 Webtests, 36 Servertests und 57 Tests der Agenten- und Maillogik. Das sind 264 gezielte Fälle pro Durchgang. Wiederholungen und die in den Abschnitten genannten Einzelsuiten sind darin teilweise enthalten. Im Browser bestand der Abo-Test in drei von vier Fällen sofort. WebKit verlangte vor dem Claude-Fall eine Bestätigung für den Wechsel des Testservers. Der isolierte Nachlauf auf neuem Port bestand.

Typprüfung, ESLint, Sprach- und Designprüfung bestanden. Der lokale Standardlauf auf macOS blieb bei denselben 13 Update- und Sicherungstests wie am Vortag stehen. Unter anderem unterstützen die lokalen Werkzeuge date, stat und chmod die verwendeten Optionen nicht. Die nachfolgenden Prüfungen dieses Standardlaufs wurden dadurch nicht erreicht. Die gezielten Tests liefen separat.

Checkliste: geprüft wurden Web-Mail mit Beispieldaten bei 375, 900, 1280 und 1728 Pixeln, der Projekteditor bei 1280 Pixeln und die PR-Ansicht als Komponente bei 375 und 1280 Pixeln. Behoben wurden die missverständliche Versandbestätigung, ein veralteter Wartehinweis und die schwer auffindbare gemeinsame Bewertung auf schmalen Bildschirmen. Offen bleiben die vollständige Größenmatrix der Projektansichten, der Vergleich beider Projektansichten mit dem vorherigen Build und Tests an nativen Geräten.

## Integration

Vor einer Freigabe den vollständigen CI-Lauf einschließlich Browsern prüfen. Für die Gerätegruppe gelten die [Betriebshinweise](../agent-devices.md), für die gemeinsame PR-Prüfung die [Servereinrichtung](../server.md). Die vier Einzelbewertungen nach dem Merge anhand des tatsächlichen Stands auf main aktualisieren.

Bilder mit Beispieldaten · [Teilversand](../design/screens/issues-20270101/mail.png) · [Gerätewahl](../design/screens/issues-20270101/devices.png) · [PR-Konflikt](../design/screens/issues-20270101/pulls.png)
