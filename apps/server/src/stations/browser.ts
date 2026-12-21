// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createHash } from "node:crypto";
import { resolveSites, tunnel } from "./network.js";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import type { Action, StationReply } from "@based/brain/stations";
import { Denied, requireAccess, type Config, type Grant } from "./config.js";

type Session = { agent: string; id: string; context: BrowserContext; page: Page; manual: boolean; last: number };
const dimensions = { width: 1280, height: 800 };
const allowed = (url: string, grant: Grant) => {
  try {
    const u = new URL(url);
    return !u.username && !u.password && grant.origins.includes(u.origin) && u.protocol === "https:";
  } catch { return false; }
};

export class Browsers {
  private sessions = new Map<string, Session>();
  private busy = new Set<string>();
  constructor(private config: Config, private resolve = resolveSites,
    private launch: typeof chromium.launchPersistentContext = chromium.launchPersistentContext.bind(chromium)) {}

  list(agent: string) {
    return [...this.sessions.values()].filter(s => s.agent === agent).map(s => ({
      id: s.id, manual: s.manual, origin: new URL(s.page.url()).origin,
    }));
  }

  async close(agent?: string, expired = false) {
    await Promise.all([...this.sessions].map(async ([key, s]) => {
      if ((agent && s.agent !== agent) || (expired && (this.busy.has(key) || Date.now() - s.last < 900000))) return;
      this.sessions.delete(key);
      await s.context.close().catch(() => undefined);
    }));
  }

  private async open(g: Grant, id: string, key: string, signal: AbortSignal) {
    const dir = join(this.config.directory, "profiles", createHash("sha256").update(key).digest("hex"));
    const rules = await this.resolve(g.origins);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    signal.throwIfAborted();
    const proxy = await tunnel(rules);
    const context = await this.launch(dir, {
      proxy: { server: proxy.server, bypass: "<-loopback>" },
      ...(this.config.chromium ? { executablePath: this.config.chromium } : {}),
      viewport: dimensions, headless: this.config.headless, chromiumSandbox: true, serviceWorkers: "block",
      acceptDownloads: false, permissions: [], timeout: 15000,
      args: ["--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
    }).catch(e => { proxy.close(); throw e; });
    context.once("close", proxy.close);
    try {
      signal.throwIfAborted();
      context.setDefaultTimeout(6500);
      await context.route("**/*", route => allowed(route.request().url(), g) ? route.continue() : route.abort());
      await context.routeWebSocket("**/*", socket => socket.close());
      const page = context.pages()[0] ?? await context.newPage();
      for (const other of context.pages()) if (other !== page) await other.close();
      context.on("page", p => { if (p !== page) void p.close().catch(() => undefined); });
      page.on("dialog", dialog => { void dialog.dismiss().catch(() => undefined); });
      const session = { agent: g.id, id, context, page, manual: false, last: Date.now() };
      context.on("close", () => { if (this.sessions.get(key) === session) this.sessions.delete(key); });
      signal.throwIfAborted();
      this.sessions.set(key, session);
      return session;
    } catch (e) { await context.close(); throw e; }
  }

  async act(g: Grant, a: Action, signal: AbortSignal): Promise<StationReply> {
    requireAccess(g.origins.length && a.session, "Choose an approved browser session.");
    const key = JSON.stringify([g.id, a.session]);
    let s = this.sessions.get(key);
    if (a.op === "pause" && s) {
      s.manual = true;
      return { text: "Agent paused. Wait for any in-flight action before typing." };
    }
    requireAccess(!this.busy.has(key), "Session busy. Wait for the current action.");
    this.busy.add(key);
    try {
      if (a.op === "browse") requireAccess(a.url && allowed(a.url, g), "Site not approved.");
      if (!s && a.op === "browse") {
        requireAccess(this.sessions.size + this.busy.size <= 8, "Close another session first.");
        s = await this.open(g, a.session, key, signal);
      }
      requireAccess(s, "Start the session with browse.");
      s.last = Date.now();
      const p = s.page;
      signal.throwIfAborted();
      if (a.op === "resume") { s.manual = false; return { text: "Agent control restored." }; }
      if (a.op === "handoff") { s.manual = true; return { text: "Paused. Ask the user to open Connected devices and resume after signing in." }; }
      const manual = a.op.startsWith("manual");
      if (a.op !== "preview") requireAccess(s.manual === manual, "Control belongs to the other participant.");
      if (a.op === "close") { await s.context.close(); return { text: "Session closed." }; }
      if (a.op !== "browse") requireAccess(allowed(p.url(), g), "Outside approved sites.");
      switch (a.op) {
        case "browse": await p.goto(a.url!, { waitUntil: "domcontentloaded", timeout: 15000 }); break;
        case "click": case "manualClick":
          if (!manual && a.selector) await p.locator("css=" + a.selector).click();
          else {
            requireAccess(a.x !== undefined && a.y !== undefined && a.x < dimensions.width && a.y < dimensions.height);
            await p.mouse.click(a.x, a.y);
          }
          break;
        case "manualText": requireAccess(a.text !== undefined); await p.keyboard.insertText(a.text); break;
        case "fill": {
          requireAccess(a.selector && a.text !== undefined);
          const target = p.locator("css=" + a.selector);
          requireAccess((await target.getAttribute("type"))?.toLowerCase() !== "password", "Hand off login to the user.");
          await target.fill(a.text);
          break;
        }
        case "key": case "manualKey": requireAccess(a.key); await p.keyboard.press(a.key); break;
        case "scroll": case "manualScroll": requireAccess(a.delta); await p.mouse.wheel(0, a.delta); break;
        case "inspect": case "snapshot": case "preview": break;
        default: throw new Denied("Unknown browser operation.");
      }
      signal.throwIfAborted();
      requireAccess(allowed(p.url(), g), "Navigation blocked.");
      if (manual) return { text: "Done." };
      if (a.op === "preview" || a.op === "snapshot") {
        requireAccess(a.op === "preview" || g.vision);
        const jpeg = (await p.screenshot({ type: "jpeg", quality: 65 })).toString("base64");
        requireAccess(jpeg.length < 1800000 && (a.op === "preview" || !s.manual));
        return { text: "Browser viewport 1280×800", jpeg };
      }
      const text = await p.locator("body").innerText();
      const controls = await p.locator("a,button,input,textarea,select,[role=button]").evaluateAll(nodes =>
        nodes.slice(0, 80).map(e => [e.tagName, e.id, e.getAttribute("name"), e.getAttribute("aria-label"), e.textContent?.trim().slice(0, 80)]));
      requireAccess(!s.manual && allowed(p.url(), g));
      return { text: JSON.stringify({ origin: new URL(p.url()).origin, text: text.slice(0, 10000), controls }).slice(0, 20000) };
    } finally { this.busy.delete(key); }
  }
}
