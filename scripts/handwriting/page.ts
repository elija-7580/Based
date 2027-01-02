// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Läuft im Browser von measure.mjs: dieselbe Zeichenfunktion wie auf dem Board.
import { renderInkPicture, type PictureStroke } from "../../packages/editor/src/handwriting/picture.js";

Object.assign(globalThis, { inkPicture: (strokes: PictureStroke[]) => renderInkPicture(strokes)?.data });
