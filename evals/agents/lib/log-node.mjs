// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Über NODE_OPTIONS in jeden Node-Prozess eines Laufs geladen: schreibt Version, Ordner und Aufruf mit. So hängt die
// Bewertung nicht davon ab, wie der Agent einen Befehl formuliert.
import { appendFileSync } from "node:fs";
const entry = { version: process.version, cwd: process.cwd(), argv: process.argv.slice(1), exec: process.execArgv, port: process.env.BASED_E2E_PORT };
try { appendFileSync(process.env.EVAL_LOG, JSON.stringify(entry) + "\n"); } catch { /* ohne Protokoll weiter */ }
