// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Die Styles des Editors in der Reihenfolge, in der seine Teile sie einbinden. Die Web-App lädt den Editor nach dem
// Start nach, seine Styles aber schon im Start-CSS (apps/web/src/startStyles.ts): so bleibt die Reihenfolge der
// Regeln fest, und eine Seite blitzt nie ohne Gestaltung auf.
// Das Board bringt seine selbst mit (whiteboard/BoardView.tsx): Seine Klassen (wb-…) kommen sonst nirgends vor.
import "./meeting.css";
import "./blocks/meeting.css";
import "./styles.css";
import "./blocks/blocks.css";
