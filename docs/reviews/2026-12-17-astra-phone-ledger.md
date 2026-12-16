# Astra 6.3 · Telefon · Arbeitsstand
Branch und PR noch nicht angelegt. Nächster Schritt ist der Abgleich mit origin/main.
P1 Nachschlagen, P2 Datenbanken, P3 Aufnahme, P4 Heute, P5 Schreiben, P6 Navigation, P7 Mail/Kalender/Personen und P8 Beitritt sind offen.

## Verlauf
- 00:27 MEZ · Auftrag unverändert gesichert. Im Arbeitsbereich fehlt der erwartete Klon. Zuerst Quelle und Zugriff prüfen, dann Rundgang mit Touch vor den Änderungen.
- 00:30 · astra/phone-ready ab cd130a18, kein PR. Beide Übergaben von den Arbeitsbranches gelesen. pnpm 11 scheitert am Lockfile, 10.28.0 funktioniert. Codegraph mit Node-Proxy indexiert. Nächster Schritt ist der Touch-Rundgang am Build.
- 00:34 · WebKit läuft mit lokal entpackten, über SHA256 aus dem Debian-Index geprüften Bibliotheken. Playwright findet GLES im Systemcache nicht, der Browser lädt es aus seinem lib-Verzeichnis. Chromium und WebKit mit Touch durch P1–P8 geführt, Befunde H01–H09 und Bilder abgelegt. Desktopvergleich mit Design-Kit in drei Größen und zwei Designs. AccessLint-Core im jeweiligen DOM ausgeführt. WebKit meldet ohne dauerhaften Kontext ein Speicherproblem. Keine Änderung am Datenformat.
- Vor P1 · Prüfliste für Suche und Rückweg. Seite und echte Zeile in höchstens drei Tipps, 16 px Text und Umbruch bei 320, sichtbarer Treffer bei Tastatur und Versatz, Zurück über Kopf, Rand und Browser mit identischer Position in Seite und Tabelle. Keine Geste aus Dialog, Eingabe, Mehrfingergeste oder senkrechtem Scrollen. Beide Browser, hell/dunkel, 390/430 und quer, 320, Desktop Find und Block-Link. Ausgangsmessung mit 64 Absätzen zeigt 700 → 0 px. P2–P8 offen. Nächster Schritt ist der Regressionstest für P1.
