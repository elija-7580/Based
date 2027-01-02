// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: Striche als Bild für die Erkennung. Nur die übergebenen Striche, schwarz auf weiß, unabhängig von Thema,
// Stiftfarbe und dem, was sonst auf dem Board liegt.
import type { BoardRect, InkPoint } from "@based/core";
import { fillInkOutline, inkOutline } from "../whiteboard/render.js";
import type { InkPicture } from "./reader.js";

export interface PictureStroke { points: readonly InkPoint[]; width: number; sim: boolean }

/** Rand um die Schrift und Grenzen des Bildes (px). Größere Bilder verkleinern die Anbieter selbst. */
const PAD = 24, MAX_SIDE = 2000, MAX_SCALE = 3, MIN_SCALE = 0.4;

export class TooMuchInk extends Error {
  constructor() { super("This is too much at once. Select a smaller part."); }
}

/** Ausschnitt und Maßstab; ohne Punkte `undefined`. */
export function pictureLayout(strokes: readonly PictureStroke[]): (BoardRect & { scale: number }) | undefined {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) for (const p of s.points) {
    x0 = Math.min(x0, p.x - s.width); y0 = Math.min(y0, p.y - s.width);
    x1 = Math.max(x1, p.x + s.width); y1 = Math.max(y1, p.y + s.width);
  }
  if (x0 === Infinity) return undefined;
  const r = { x: x0 - PAD, y: y0 - PAD, w: x1 - x0 + PAD * 2, h: y1 - y0 + PAD * 2 };
  const scale = Math.min(MAX_SCALE, MAX_SIDE / Math.max(r.w, r.h));
  if (scale < MIN_SCALE) throw new TooMuchInk();
  return { ...r, scale };
}

export function renderInkPicture(strokes: readonly PictureStroke[]): InkPicture | undefined {
  const at = pictureLayout(strokes);
  if (!at) return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(at.w * at.scale);
  canvas.height = Math.ceil(at.h * at.scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This device could not draw the picture.");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(at.scale, 0, 0, at.scale, -at.x * at.scale, -at.y * at.scale);
  ctx.fillStyle = "black";
  for (const s of strokes) fillInkOutline(ctx, inkOutline(s.points, s.width, s.sim));
  const data = canvas.toDataURL("image/png").split(",")[1];
  if (!data) throw new Error("This device could not draw the picture.");
  return { mimeType: "image/png", data };
}
