// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import qrcode from "qrcode-generator";
import { rememberQR } from "./qrText.js";

/** QR-Code als Bildadresse, im Gerät gerechnet: der Inhalt (Kopplung, Schlüssel) geht an keinen Dienst. */
export function qrDataURL(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return rememberQR("data:image/svg+xml;charset=utf-8," + encodeURIComponent(qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true })), text);
}
