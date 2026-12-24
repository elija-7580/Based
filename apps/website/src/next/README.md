# Neue Startseite (Entwurf, 24. 12. 2026)

Entwurf der Startseite für das, was Based jetzt ist: ein Arbeitsbereich, in dem Agenten im Hintergrund arbeiten und vor
dem Senden oder Löschen fragen. Gestaltung nach `docs/design/elements.md` (v13): eine Farbe, volle Fläche, eine Linie
zwischen den Abschnitten, der Kreis für den Stand, Systemschrift, hell und dunkel nach dem System.

**Nicht online.** `scripts/build.mjs` kennt diesen Ordner nicht, `public/` ist unverändert. Ansehen:
`python3 -m http.server -d apps/website/src/next 4322`.

- `index.html`, `site.css`, `site.js`: ohne Framework, ohne fremde Anfragen.
- `shots/<screen>-light.webp` und `-dark.webp` (2720 × 1700): App-Bilder, nur Beispieldaten. Zum Tauschen die Dateien
  ersetzen; die Reiter stehen in `index.html`, ihre Sätze in `site.js` (`LINES`). Die jetzigen Bilder sind die Vorlagen
  der Designsprache (Runde 3), noch nicht die fertige App.
- Warteliste: derselbe Aufruf wie bisher (`POST /api/waitlist`), der Einwilligungssatz ist wörtlich der aus
  `server/waitlist.mjs` (`CONSENT`).
- Test: `test/next.test.mjs`.

Offen vor dem Veröffentlichen: in `build.mjs` einhängen (Hashes, Meta, Sitemap), Unterseiten im selben Stil, Bilder aus
der echten App, eigene Handy-Bilder, Aussagen gegen den Stand prüfen (`docs/website-claims.md`).
