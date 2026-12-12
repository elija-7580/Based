# ADR 0019 · Ein Arbeitsraum, sieben Bereiche

Vorgeschlagen am 12. Dezember 2026. Die erste Umsetzung liegt auf `codex/workspace-navigation`.

Die bisherige Leiste hatte 14 Standardziele oben. Bei wenig Höhe musste man Bereiche im Überlauf suchen. Wir trennen die primäre Navigation von den weiterhin direkt adressierbaren Ansichten.

Im vollständigen Build mit KI zeigen wir standardmäßig Inbox, Home, Library, Tasks, Agents, Mail und Calendar. Create bleibt oben. Search, Trash und Settings bleiben als Werkzeuge erreichbar. Kanal, KI-Schalter und persönliche Anpassungen haben Vorrang. Die sieben Ziele sind eine Vorgabe für den ersten Start, keine Obergrenze für eigene Pins.

Wir behalten Routen, Kennungen, Verlauf und Befehle. Die Inbox nutzt die Kennung notifications. G I und das bisherige G N führen dorthin. Wenn eine Unteransicht selbst angepinnt ist, erhält sie die aktive Markierung. Sonst markiert die Leiste ihren Bereich.

Die Alternative, alle bisherigen Routen umzubenennen, würde gespeicherte Links, Tabs und Automatisierungen gleichzeitig betreffen. Getrennte Routen erlauben den schrittweisen Umbau. Nachteil ist die zusätzliche Zuordnung in der Leiste. Beim Rückbau bleiben Daten und Protokoll unverändert.

Siehe [Zuordnung und nächste Schritte](../architecture/target-structure.md).
