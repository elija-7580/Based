// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// QR-Code aus dem Kamerabild lesen, nur auf dem Gerät. Safari und die iPhone-App kennen keinen `BarcodeDetector`;
// dort liest jsQR (Apache-2.0), das erst beim Scannen geladen wird. Vorher fehlte „Scan QR code“ am iPhone ganz.
type Read = (video: HTMLVideoElement) => Promise<string[]>;
interface Detector { detect(image: HTMLVideoElement): Promise<{ rawValue: string }[]> }
type DetectorClass = { new (options: { formats: string[] }): Detector; getSupportedFormats?(): Promise<string[]> };

/** Längste Kante, auf die ein Bild vor dem Lesen verkleinert wird: reicht für unsere Codes und bleibt am Handy schnell. */
const EDGE = 720;

export async function qrReader(): Promise<Read> {
  const Native = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  // Es gibt Browser, die die Klasse haben, aber keinen einzigen Code lesen.
  if (Native && (await Native.getSupportedFormats?.().catch(() => []) ?? []).includes("qr_code")) {
    const detector = new Native({ formats: ["qr_code"] });
    return async (video) => (await detector.detect(video)).map((code) => code.rawValue);
  }
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No canvas");
  return async (video) => {
    if (!video.videoWidth || !video.videoHeight) return [];
    const scale = Math.min(1, EDGE / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" });
    return code?.data ? [code.data] : [];
  };
}
