// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { chromium, expect, type BrowserContext, type CDPSession, type Page, type Worker } from "@playwright/test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = fileURLToPath(new URL("../../clipper", import.meta.url));
/** Die Seiten liegen unter einem Namen, für den die Erweiterung keinen Zugriff hat: lesen darf sie nur nach dem Klick (`activeTab`). */
export const SITE = "clip.test";

interface TargetInfo { targetId: string; type: string; url: string }

/** Das Popup am Symbol. Playwright meldet es nicht als Seite, deshalb eine eigene CDP-Sitzung. */
export class Popup {
  private next = 1;
  private readonly open = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
  private constructor(private readonly cdp: CDPSession, private readonly sessionId: string, private readonly targetId: string) {}

  static async attach(cdp: CDPSession, targetId: string): Promise<Popup> {
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: false });
    const popup = new Popup(cdp, sessionId, targetId);
    cdp.on("Target.receivedMessageFromTarget", (e) => {
      if (e.sessionId !== sessionId) return;
      const m = JSON.parse(e.message) as { id?: number; result?: unknown; error?: { message: string } };
      if (m.id !== undefined) { popup.open.get(m.id)?.(m); popup.open.delete(m.id); }
    });
    return popup;
  }

  private send<T>(method: string, params: object = {}): Promise<T> {
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.open.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result as T)));
      this.cdp.send("Target.sendMessageToTarget", { sessionId: this.sessionId, message: JSON.stringify({ id, method, params }) }).catch(reject);
    });
  }

  /** Wie nach einem Klick des Nutzers: Based darf dabei nach Zugriff fragen. */
  async run<T>(expression: string): Promise<T> {
    const r = await this.send<{ result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }

  /** Sichtbarer Text des Popups. */
  text = () => this.run<string>("document.body.innerText");
  status = () => this.run<string>("document.getElementById('status').textContent");
  value = (id: string) => this.run<string>(`document.getElementById(${JSON.stringify(id)}).value`);
  options = (id: string) => this.run<string[]>(`Array.from(document.getElementById(${JSON.stringify(id)}).options, (o) => o.text)`);
  fill = (id: string, value: string) => this.run<void>(`{ const e = document.getElementById(${JSON.stringify(id)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }`);
  /** Wählt nach der Beschriftung. */
  choose = (id: string, label: string) => this.run<void>(`{ const e = document.getElementById(${JSON.stringify(id)}); const o = Array.from(e.options).find((x) => x.text === ${JSON.stringify(label)}); if (!o) throw new Error("no option " + ${JSON.stringify(label)}); e.value = o.value; e.dispatchEvent(new Event("change", { bubbles: true })); }`);
  async click(name: string) {
    await expect.poll(() => this.run<boolean>(`Array.from(document.querySelectorAll("button")).some((b) => b.checkVisibility() && !b.disabled && b.textContent === ${JSON.stringify(name)})`), { message: `button ${name}` }).toBe(true);
    await this.run<void>(`Array.from(document.querySelectorAll("button")).find((b) => b.checkVisibility() && b.textContent === ${JSON.stringify(name)}).click()`);
  }

  async press(key: "Enter" | "Tab") {
    const code = key === "Enter" ? 13 : 9;
    for (const type of ["keyDown", "keyUp"]) await this.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code, ...(key === "Enter" && type === "keyDown" ? { text: "\r" } : {}) });
  }

  async scheme(theme: "light" | "dark") {
    await this.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
  }

  async screenshot(path: string) {
    const { data } = await this.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    writeFileSync(path, Buffer.from(data, "base64"));
  }

  async close() {
    await this.cdp.send("Target.closeTarget", { targetId: this.targetId }).catch(() => undefined);
  }
}

export class ClipperBrowser {
  private constructor(readonly context: BrowserContext, readonly worker: Worker, private readonly cdp: CDPSession, private readonly id: string, private readonly dir: string) {}

  /** Chromium mit der ungepackten Erweiterung. Nur der Zugriff auf den lokalen Server ist schon erteilt, weil die Frage des Browsers im Test niemand beantwortet. */
  static async launch(): Promise<ClipperBrowser> {
    const dir = mkdtempSync(join(tmpdir(), "based-e2e-clipper-")), extension = join(dir, "extension");
    cpSync(SOURCE, extension, { recursive: true });
    const manifest = JSON.parse(readFileSync(join(extension, "manifest.json"), "utf8")) as object;
    writeFileSync(join(extension, "manifest.json"), JSON.stringify({ ...manifest, host_permissions: ["http://127.0.0.1/*", "http://localhost/*"] }));
    const context = await chromium.launchPersistentContext(join(dir, "profile"), {
      channel: "chromium", viewport: { width: 1280, height: 820 },
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--enable-unsafe-extension-debugging", `--host-resolver-rules=MAP ${SITE} 127.0.0.1`],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    return new ClipperBrowser(context, worker, await context.browser()!.newBrowserCDPSession(), new URL(worker.url()).host, dir);
  }

  private async targets(type: string): Promise<TargetInfo[]> {
    return (await this.cdp.send("Target.getTargets", { filter: [{ type }] })).targetInfos;
  }

  /** Klick auf das Symbol der Erweiterung über `page`. */
  async openPopup(page: Page): Promise<Popup> {
    await page.bringToFront();
    const tab = (await this.targets("tab")).find((t) => t.url === page.url());
    await (this.cdp.send as (method: string, params: object) => Promise<unknown>)("Extensions.triggerAction", { id: this.id, targetId: tab!.targetId });
    let info: TargetInfo | undefined;
    await expect.poll(async () => (info = (await this.targets("page")).find((t) => t.url.endsWith("/src/popup.html"))) !== undefined, { message: "popup" }).toBe(true);
    const popup = await Popup.attach(this.cdp, info!.targetId);
    await expect.poll(() => popup.run<boolean>("document.readyState === 'complete' && (!document.getElementById('clip').hidden || !document.getElementById('connect').hidden)")).toBe(true);
    return popup;
  }

  async close() {
    await this.context.close();
    rmSync(this.dir, { recursive: true, force: true });
  }
}
