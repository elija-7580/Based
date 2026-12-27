# Bilder der Oberfläche

- **Hier** liegen Bilder der heutigen Oberfläche, ausgewählt und angesehen. Alles vom Stand vor der Designsprache v13
  (22. 12. 2026) ist entfernt; die Git-Geschichte behält es.
- **`archive/`** hält ältere Bilder, auf die ein Bericht oder Entwurf verweist. Sie zeigen einen früheren Stand und
  taugen nicht als Vorlage oder zur Beurteilung des Layouts.
- **Tests schreiben nie hierher.** Mit `BASED_SCREENSHOTS=1` landen ihre Bilder in `apps/web/test-results/screens/`; der
  Ordner ist nicht eingecheckt, und jeder neue Lauf leert ihn. Was in einen Pull Request gehört, wird von dort bewusst
  hierher kopiert. `ci/design-guard.mjs` prüft das.
- Ob ein Bild stimmt, sagt im Zweifel nur die laufende App. Wer eine Fläche umbaut, ersetzt oder löscht ihre Bilder hier.
