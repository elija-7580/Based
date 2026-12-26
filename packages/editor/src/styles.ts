// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Alle Styles des Editors in der Reihenfolge, in der seine Teile sie einbinden. Die Web-App lädt Editor und Board nach
// dem Start nach, ihre Styles aber schon im Start-CSS (apps/web/src/startStyles.ts): so bleibt die Reihenfolge der
// Regeln fest, und eine Seite blitzt nie ohne Gestaltung auf.
import "./meeting.css";
import "./blocks/meeting.css";
import "./styles.css";
import "./blocks/blocks.css";
import "./whiteboard/board.css";
