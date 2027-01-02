// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Die Styles des Editors in der Reihenfolge, in der seine Teile sie einbinden. Die Web-App lädt den Editor nach dem
// Start nach, seine Styles aber schon im Start-CSS (apps/web/src/startStyles.ts): so bleibt die Reihenfolge der
// Regeln fest, und eine Seite blitzt nie ohne Gestaltung auf.
// Board (whiteboard/BoardView.tsx, wb-…) und Meeting-Block (blocks/meeting.tsx, bx-meet-…, bx2-meet-…) bringen ihre
// selbst mit: Ihre Klassen kommen sonst nirgends vor, und ihr Code zeigt sich erst, wenn sie geladen sind.
// Bricht das Laden ab, fordert der nächste Gebrauch sie neu an (apps/web/scripts/retry-styles.ts).
import "./styles.css";
import "./blocks/blocks.css";
