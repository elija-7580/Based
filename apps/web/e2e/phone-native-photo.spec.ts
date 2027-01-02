// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Foto der schnellen Notiz auf dem Weg zum Main Agent (Issue #1026), mit dem echten Kodierer des Browsers: Die Kopie für
// das Modell hat keine Angaben der Kamera und steht richtig herum, das Original in der Notiz bleibt Byte für Byte gleich.
// Das Foto entsteht hier im Test, Ort und Gerät darin sind erfunden. Ohne Server geht nichts hinaus.
import { expect, test, type Page } from "@playwright/test";
import { act, ask, openShell, part, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });

interface Item { id: string; label: string }
interface Form { id: string; error?: string; save?: { label: string; disabled?: true }; sections: { items: Item[] }[] }
type Copies = Window & { jpegCopies: number[][] };
type Note = { data: { kind: string; captureFile?: { id: string; name: string } } };
type Client = { getState(): { agents?: { notifications: Note[] } }; assetGet(id: string): Promise<{ bytes: ArrayBuffer }> };

const CAMERA = "Synthetic Camera";
const WIDE = 80, FLAT = 40;
const form = async (page: Page) => await part(page, "form") as unknown as Form | null | undefined;
const items = async (page: Page) => (await form(page))?.sections.flatMap((s) => s.items) ?? [];
/** Welches Blatt dasteht. Hinter dem Doppelpunkt steht die Kennung dieses Öffnens (noteForm.ts). */
const sheet = async (page: Page) => (await form(page))?.id.split(":")[0];

const words = (...values: number[]) => { const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeUInt32LE(v, i * 4)); return b; };
const short = (value: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(value); return b; };
/** Ein Feld einer TIFF-Liste. Was in vier Bytes passt, steht selbst darin, sonst die Stelle. */
const field = (tag: number, type: number, count: number, value: number) => Buffer.concat([short(tag), short(type), words(count, value)]);
const ASCII = 2, SHORT = 3, LONG = 4, RATIONAL = 5;
/** Ort als Grad, Minuten und Sekunden, je Zähler und Nenner. */
const LATITUDE = words(12, 1, 34, 1, 56, 1);
const MAKE_AT = 50, GPS_AT = 68, LATITUDE_AT = 98;
/** Was eine Kamera vor die Bildpunkte schreibt: Gerät, Hochformat (um 90° gedreht gespeichert) und Aufnahmeort. */
const EXIF = Buffer.concat([
  Buffer.from("Exif\0\0II*\0", "latin1"), words(8),
  short(3), field(0x010f, ASCII, CAMERA.length + 1, MAKE_AT), field(0x0112, SHORT, 1, 6), field(0x8825, LONG, 1, GPS_AT), words(0),
  Buffer.from(CAMERA.padEnd(GPS_AT - MAKE_AT, "\0"), "latin1"),
  short(2), field(1, ASCII, 2, "N".charCodeAt(0)), field(2, RATIONAL, 3, LATITUDE_AT), words(0),
  LATITUDE,
]);

/** Ein JPEG, links rot und rechts blau, mit diesen Angaben direkt hinter dem Dateianfang. */
async function snap(page: Page): Promise<Buffer> {
  const plain = Buffer.from(await page.evaluate(([w, h]) => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#f00";
    context.fillRect(0, 0, w / 2, h);
    context.fillStyle = "#00f";
    context.fillRect(w / 2, 0, w / 2, h);
    return canvas.toDataURL("image/jpeg", 1).split(",")[1]!;
  }, [WIDE, FLAT] as const), "base64");
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(EXIF.length + 2, 2);
  return Buffer.concat([plain.subarray(0, 2), head, EXIF, plain.subarray(2)]);
}

/** Größe und je ein Bildpunkt oben und unten, wie der Browser die Kopie zeigt. */
const look = (page: Page, bytes: number[]) => page.evaluate(async (list) => {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(list)], { type: "image/jpeg" }));
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  const colour = (y: number) => { const [r, , b] = context.getImageData(Math.floor(bitmap.width / 2), y, 1, 1).data; return r! > 200 && b! < 60 ? "red" : b! > 200 && r! < 60 ? "blue" : "other"; };
  return { width: bitmap.width, height: bitmap.height, top: colour(Math.floor(bitmap.height / 4)), bottom: colour(Math.floor(bitmap.height * 3 / 4)) };
}, bytes);

const keptFile = (page: Page) => page.evaluate(async () => {
  const { client } = (window as unknown as { __based: { client: Client } }).__based;
  const file = client.getState().agents?.notifications.find((n) => n.data.kind === "capture")?.data.captureFile;
  return file ? { name: file.name, bytes: Array.from(new Uint8Array((await client.assetGet(file.id)).bytes)) } : undefined;
});

test("Ein Foto geht ohne Ort und Gerät und richtig herum zum Main Agent, die Notiz behält das Original", async ({ page }) => {
  await page.addInitScript(() => {
    const shell = window as unknown as Copies, encode = HTMLCanvasElement.prototype.toBlob;
    shell.jpegCopies = [];
    HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
      encode.call(this, (blob) => {
        if (blob?.type === "image/jpeg") void blob.arrayBuffer().then((bytes) => { shell.jpegCopies.push(Array.from(new Uint8Array(bytes))); });
        done(blob);
      }, type, quality);
    };
  });
  await openShell(page);
  const photo = await snap(page);
  expect(await look(page, [...photo]), "das Testfoto liegt quer in der Datei und gehört hochkant").toEqual({ width: FLAT, height: WIDE, top: "red", bottom: "blue" });

  await page.evaluate(() => { (window as unknown as Shell).basedBars!["speak"]!("text"); });
  await expect.poll(() => sheet(page)).toBe("quick-note");
  expect(await ask(page, "form", "take", "attach", "Tafel.jpg", "image/jpeg", photo.length, 0, photo.toString("base64"))).toEqual({ done: true });
  await expect.poll(async () => (await items(page)).map((i) => i.id)).toContain("give");
  await act(page, "form", "press", "give");
  await expect.poll(() => sheet(page)).toBe("quick-note-handover");

  const copies = () => page.evaluate(() => (window as unknown as Copies).jpegCopies);
  await expect.poll(async () => (await copies()).length).toBe(1);
  const copy = (await copies())[0]!, inside = Buffer.from(copy).toString("latin1");
  expect(inside).not.toContain(CAMERA);
  expect(inside).not.toContain(LATITUDE.toString("latin1"));
  expect(await look(page, copy)).toEqual({ width: FLAT, height: WIDE, top: "red", bottom: "blue" });

  await expect.poll(async () => (await form(page))?.error).toBe("Connect a server that runs your agents. Pictures kept.");
  expect((await form(page))!.save).toEqual({ label: "Send", disabled: true });
  await act(page, "form", "close");
  await expect.poll(() => sheet(page)).toBe("quick-note");
  await act(page, "form", "save");
  await expect.poll(() => sheet(page), { timeout: 15_000 }).toBe("quick-note-saved");
  await expect.poll(async () => (await keptFile(page))?.name).toBe("Tafel.jpg");
  expect(Buffer.from((await keptFile(page))!.bytes).equals(photo), "Byte für Byte das Original").toBe(true);
});
