# Neue Website (Entwurf, 24. 12. 2026)

46 Seiten für das, was Based jetzt ist: Startseite, zwölf Produktseiten, elf Vergleiche, Pricing („coming soon“),
Self-hosting, Security, MCP, Keyboard, Import, Leaving Notion, Beta, Inspirations, Roadmap, Manifesto, FAQ, Docs und die
Pflichtseiten. Gestaltung nach `docs/design/elements.md` (v13): eine Farbe, volle Fläche, eine Linie zwischen den
Abschnitten, der Kreis für den Stand, Systemschrift, hell und dunkel nach dem System.

**Nicht online.** Online ist, was `scripts/build.mjs` nach `public/` schreibt und auf dem Branch `deploy` liegt. Beides
kennt diesen Ordner nicht.

## Bauen und ansehen

```
node apps/website/scripts/build-next.mjs                 # nach apps/website/public-next/ (nicht im Git)
python3 -m http.server -d apps/website/public-next 4322
node apps/website/scripts/build-next.mjs --preview DIR   # eine einzige index.html mit allen Seiten, ohne Server
node apps/website/scripts/og-next.mjs                    # Bilder für geteilte Links neu zeichnen (braucht Playwright)
node --test apps/website/test/next.test.mjs
```

Ohne Abhängigkeiten, ohne fremde Anfragen. Jede Seite ist fertiges HTML und ohne JavaScript vollständig lesbar.

## Aufbau

| Ort | Inhalt |
| --- | --- |
| `pages/` | Texte: `home`, `product`, `compare` (mit Quellen und Prüfdatum), `more` |
| `lib/html.mjs` | Rahmen, Kopf, Fuß, strukturierte Daten, Bausteine für Abschnitte |
| `demo/` | die bedienbare kleine App: `world` (Beispieldaten), `views` (Zustand zu HTML), `act` (Zustand ändern), `scenes` und `minis` (kleine Beispiele neben einem Absatz) |
| `client/` | im Browser: `morph` (Dinge wandern von ihrem alten an ihren neuen Platz), `demo`, `site` |
| `shots/` | Bilder aus der echten App, nur Beispieldaten: `<name>-light.webp`, `-dark.webp`, `-1360.webp`; tauschen = Datei ersetzen |
| `og/` | ein Bild je Seite für geteilte Links |

- **Bewegung:** Bewegt wird nur, was seinen Platz, seine Größe oder seinen Stand ändert (`data-f` gibt einem Ding
  einen Namen). Kein Einblenden beim Scrollen. „Weniger Bewegung“ im System schaltet alles ab.
- **Kalender-Beispiel:** benutzt `apps/web/src/calendar/quickEntry.ts`, also denselben Leser wie die App.
- **Docs, Imprint, Privacy, Download:** kommen aus `src/docs`, `src/legal`, `src/info`. Veraltete Sätze ersetzt
  `pages/more.mjs` (`FIX`); ändert sich so ein Satz an der Quelle, bricht der Bau ab.
- **Warteliste:** derselbe Aufruf wie bisher (`POST /api/waitlist`), Einwilligungssatz wörtlich aus `server/waitlist.mjs`.

## Vor dem Umschalten

1. Elijá liest Pricing, Vergleiche und Inspirations. Zusagen auf Pricing (Export und Verlauf bleiben frei, keine
   KI-Guthaben, Server in der EU, Lizenz für Firmen) sind ein Vorschlag.
2. Imprint und Privacy: Der Imprint sagt „private, nichts wird verkauft“. Vor bezahlten Plänen ändern.
3. Die Website beschreibt main. Die Beta, die Leute bekommen, muss auf diesem Stand sein.
4. Bilder in `shots/` neu aufnehmen, sobald die Seitenleiste mit sieben Bereichen, „Today“ und die Tastenkappen beim
   Halten von ⌘ auf main sind. Die Seite „Keyboard“ beschreibt die Kappen schon so.
5. Statistik: Die alte Seite lädt `analytics.*.js`, die neue nicht. Entscheiden, dann Privacy anpassen.
6. `build-next.mjs` nach `public/` schreiben lassen und `site.test.mjs` umstellen; `sitemap.xml` neu einreichen.
