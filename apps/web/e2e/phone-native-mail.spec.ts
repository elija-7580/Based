// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail in der iPhone-App: Konto, Signatur, formatierte Entwürfe, Mehrfachauswahl, „@“ und Drucken. Geprüft wird, was das Web
// beschreibt, was ein Tipp dort bewirkt, was wirklich an den Mailserver geht und was dem Web bleibt.
import { expect, test, type Page } from "@playwright/test";
import { installMailFake, SIGNATURE_HTML, type MailFakeControl, type MailFakeOptions } from "./mail-fake.js";
import { act, bars, kept, openShell, part, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true, timezoneId: "Europe/Vienna" });

type Item = { id: string; kind: string; label: string; value?: string; keys?: string; fills?: string; problem?: string; on?: boolean; disabled?: true; lines?: unknown[]; rev?: number; choices?: { id: string; label: string }[] };
type Form = { id: string; title: string; save?: { label: string; disabled?: true }; close?: string; error?: string; busy?: true; sections: { id: string; note?: string; fold?: string; open?: boolean; count?: string; items: Item[] }[] };
type Run = { t: string; m?: string; link?: string };
type Compose = { id: string; title: string; text: string; quoted?: string; body: { lines: { kind: string; runs: Run[] }[]; rev: number }; suggest?: { note?: string; rows: { id: string; title: string }[] } };
type List = { sections: { rows: { id: string; unread?: true }[] }[]; tools: { id: string }[]; empty?: { button?: string }; picks?: { ids: string[]; title: string; all?: string; buttons: { id: string; label: string; choices?: { id: string }[] }[] } };
type Sent = { to: unknown[]; text: string; html?: string };

const form = (page: Page) => part(page, "form") as unknown as Promise<Form | null>;
const compose = (page: Page) => part(page, "compose") as unknown as Promise<Compose | null>;
const list = (page: Page) => part(page, "list") as unknown as Promise<List | null>;
const items = async (page: Page) => (await form(page))?.sections.flatMap((s) => s.items) ?? [];
const item = async (page: Page, id: string) => (await items(page)).find((i) => i.id === id);
const rowIDs = async (page: Page) => (await list(page))?.sections.flatMap((s) => s.rows.map((r) => r.id)) ?? [];
const ask = <T,>(page: Page, ...values: unknown[]) => page.evaluate((v) => (window as unknown as Shell).basedScreens!.act(...v) as T, values);
const calls = (page: Page, method: string) => page.evaluate((m) => (window as unknown as { __mailFake: MailFakeControl }).__mailFake.calls.filter((c) => c.method === m).map((c) => c.args), method);
const press = (page: Page, label: string) => page.evaluate((l) => { const s = window as unknown as Shell; s.basedBars!["press"]!(s.bars!.actions.find((a) => a.label === l)!.id); }, label);
const title = (page: Page) => expect.poll(async () => (await form(page))?.title);

/** Schreibt mit, was die Hülle zu hören bekommt. `signin` antwortet erst, wenn das Blatt zu ist. */
type Ops = Window & { ops: { op: string; url?: string; html?: string; title?: string }[]; shut?: () => void };
const watchOps = (page: Page) => page.evaluate(() => {
  const w = window as unknown as Ops & { webkit: { messageHandlers: { basedBars: { postMessage(m: Ops["ops"][number]): Promise<unknown> } } } }, port = w.webkit.messageHandlers.basedBars, was = port.postMessage;
  w.ops = [];
  port.postMessage = (m) => {
    w.ops.push(m);
    if (m.op === "signin") { if (!m.url) { w.shut?.(); return Promise.resolve(true); } return new Promise((done) => { w.shut = () => done(true); }); }
    return was(m);
  };
});
const ops = (page: Page, op: string) => page.evaluate((o) => (window as unknown as Ops).ops.filter((m) => m.op === o), op);

/** Die nächste Rückfrage und jedes Menü beantwortet iOS so: der Eintrag mit diesem Namen, „ja“. */
const answer = (page: Page, label?: string) => page.evaluate((l) => {
  type Asked = { op: string; items?: { label?: string }[] };
  const w = window as unknown as { asked?: number; webkit: { messageHandlers: { basedBars: { postMessage(m: Asked): Promise<unknown> } } } }, port = w.webkit.messageHandlers.basedBars, was = port.postMessage;
  w.asked = 0;
  port.postMessage = (m) => {
    if (m.op === "confirm") { w.asked!++; return Promise.resolve(true); }
    return m.op === "menu" && l ? Promise.resolve(m.items!.findIndex((i) => i.label === l)) : was(m);
  };
}, label);
const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked?: number }).asked);

async function openMail(page: Page, options: Partial<MailFakeOptions> | "server" = {}) {
  if (options !== "server") await page.addInitScript(installMailFake, { accounts: 2, marks: true, imageProxy: true, ...options } as MailFakeOptions);
  await openShell(page);
  await page.evaluate(() => { location.hash = "mail"; });
  await expect.poll(async () => !!(await list(page)), { timeout: 20000 }).toBe(true);
}
async function write(page: Page) {
  await expect.poll(async () => (await bars(page))?.actions.some((a) => a.label === "Compose")).toBe(true);
  await press(page, "Compose");
  await expect.poll(async () => (await compose(page))?.title).toBe("New message");
  await ask(page, "compose", "person", "to", "eva@praxis.example", true);
  await act(page, "compose", "set", "subject", "Hello");
}
async function send(page: Page) {
  await act(page, "compose", "send");
  await expect.poll(async () => (await calls(page, "send")).length).toBe(1);
  return (await calls(page, "send"))[0]![0] as Sent;
}
const line = (kind: string, ...runs: Run[]) => ({ kind, runs });

// MARK: Konto

test("Konto verbinden: Adresse, Passwort, Fehler am Feld, und das Passwort kommt nie zurück", async ({ page }) => {
  await openMail(page, { accounts: 0 });
  await expect.poll(async () => (await list(page))?.empty?.button).toBe("Add account");
  await act(page, "list", "clear");
  await title(page).toBe("Add email account");
  await expect(page.getByTestId("mail-account-dialog")).toHaveCount(0);
  expect(await item(page, "email")).toMatchObject({ kind: "text", keys: "email", fills: "username" });
  expect((await item(page, "provider"))!.choices!.length).toBeGreaterThan(3);
  // Ohne gültige Adresse geht es nicht weiter, der Grund steht am Feld.
  await act(page, "form", "set", "email", "ann");
  await act(page, "form", "save");
  await expect.poll(async () => (await item(page, "email"))?.problem).toBeTruthy();
  await act(page, "form", "set", "email", "ann@fastmail.com");
  await act(page, "form", "save");
  await expect.poll(async () => !!(await item(page, "password"))).toBe(true);
  expect(await item(page, "password")).toMatchObject({ keys: "secret", fills: "password", value: "" });
  const settings = (await form(page))!.sections.find((s) => s.fold);
  expect(settings).toMatchObject({ open: false, items: [] });
  // Mit eigenem Namen geht das Konto an den Mailserver allein, ohne den Kalender von Fastmail.
  await act(page, "form", "set", "name", "Ann Lee");
  await act(page, "form", "set", "password", "wrong");
  await act(page, "form", "save");
  await expect.poll(async () => (await item(page, "password"))?.problem).toBe("The password was rejected. Gmail needs an app password.");
  expect((await item(page, "password"))!.value).toBe("");
  await act(page, "form", "set", "password", "s3cret-word");
  await act(page, "form", "press", "settings");
  await expect.poll(async () => (await item(page, "imap-host"))?.value).toBe("imap.fastmail.com");
  // Nichts, was die Hülle je bekommt, enthält das Passwort.
  expect(await page.evaluate(() => JSON.stringify((window as unknown as Shell).parts))).not.toContain("s3cret-word");
  await act(page, "form", "save");
  await expect.poll(() => form(page)).toBeNull();
  const added = await calls(page, "addAccount");
  expect(added.at(-1)![0]).toMatchObject({ email: "ann@fastmail.com", password: "s3cret-word", senderName: "Ann Lee", imap: { host: "imap.fastmail.com" } });
  await expect.poll(async () => (await rowIDs(page)).length).toBeGreaterThan(3);
});

test("Konto ändern und entfernen", async ({ page }) => {
  await openMail(page, { accounts: 1 });
  await act(page, "list", "tool", "Account settings");
  await title(page).toBe("Edit Work");
  expect(await item(page, "email")).toMatchObject({ disabled: true, value: "ann@work.example" });
  await act(page, "form", "set", "name", "Ann B. Lee");
  await act(page, "form", "save");
  await expect.poll(() => form(page)).toBeNull();
  expect((await calls(page, "updateAccount")).at(-1)).toMatchObject(["work", { senderName: "Ann B. Lee" }]);
  await act(page, "list", "tool", "Account settings");
  await title(page).toBe("Edit Work");
  // Misslingt das Entfernen, bleibt das Blatt und sagt, warum.
  await page.evaluate(() => { (window as unknown as { __mailFake: MailFakeControl }).__mailFake.fail["removeAccount"] = { message: "The server is busy." }; });
  await act(page, "form", "press", "remove");
  await expect.poll(async () => (await form(page))?.error).toBe("The server is busy.");
  expect((await form(page))!.title).toContain("Edit");
  await page.evaluate(() => { delete (window as unknown as { __mailFake: MailFakeControl }).__mailFake.fail["removeAccount"]; });
  await act(page, "form", "press", "remove");
  await expect.poll(async () => (await calls(page, "removeAccount")).length).toBe(2);
  await expect.poll(() => form(page)).toBeNull();
});

test("Mit Google: Die Hülle öffnet das Anmeldeblatt, schließen beendet den Versuch", async ({ page }) => {
  // Kein gesperrter Port: Auf Port 9 lehnt WebKit ab, bevor die Antworten hier unten gefragt sind.
  await page.addInitScript(() => localStorage.setItem("based.sync", JSON.stringify({ url: "http://127.0.0.1:47999", token: "t" })));
  await page.route("http://127.0.0.1:47999/**", async (route) => {
    const url = route.request().url(), headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (url.endsWith("/gmail/config")) return route.fulfill({ headers, json: { configured: true } });
    if (url.endsWith("/gmail/start")) return route.fulfill({ headers, json: { url: "https://accounts.google.com/o/oauth2/v2/auth?x=1", state: "s1" } });
    // Wie der echte Server: Solange niemand zugestimmt hat, ist die Anmeldung offen.
    if (url.includes("/local/oauth/result")) return route.fulfill({ headers, json: { pending: true } });
    if (url.endsWith("/mail/v1/accounts")) return route.fulfill({ headers, json: { accounts: [] } });
    return route.fulfill({ status: 503, headers, json: {} });
  });
  await openMail(page, "server");
  await watchOps(page);
  await expect.poll(async () => (await list(page))?.empty?.button).toBe("Add account");
  await act(page, "list", "clear");
  await title(page).toBe("Add email account");
  await act(page, "form", "set", "email", "ann@gmail.com");
  await act(page, "form", "save");
  await expect.poll(async () => !!(await item(page, "google"))).toBe(true);
  await act(page, "form", "press", "google");
  await title(page).toBe("Sign in with Google");
  await expect.poll(async () => (await form(page))?.save).toEqual({ label: "Continue" });
  await act(page, "form", "save");
  await expect.poll(async () => (await ops(page, "signin"))[0]?.url).toContain("https://accounts.google.com/");
  expect((await form(page))!).toMatchObject({ busy: true, close: "Cancel sign-in" });
  await page.evaluate(() => (window as unknown as Ops).shut!());
  await expect.poll(async () => (await form(page))?.error, { timeout: 12_000 }).toContain("closed before it finished");
  await act(page, "form", "close");
  await title(page).toBe("Add email account");
});

test("Verbindungen: Auch der allgemeine Nachbau schickt ein Geheimnis nur in eine Richtung", async ({ page }) => {
  await openShell(page);
  await page.evaluate(() => { location.hash = "connections"; });
  const found = async (fits: (i: Item & { row?: { actions?: { id: string }[] } }) => boolean) => {
    for (const name of ["form", "panel"]) for (const s of ((await part(page, name)) as unknown as Form | null)?.sections ?? []) { const i = s.items.find(fits); if (i) return { name, item: i as Item & { row?: { actions?: { id: string }[] } } }; }
  };
  await expect.poll(async () => !!(await found((i) => i.label === "GitHub"))).toBe(true);
  const github = (await found((i) => i.label === "GitHub"))!.item;
  await act(page, "panel", "action", github.id, github.row!.actions![0]!.id);
  await expect.poll(async () => !!(await found((i) => i.keys === "secret"))).toBe(true);
  const secret = (await found((i) => i.keys === "secret"))!;
  await act(page, secret.name, "set", secret.item.id, "ghp_s3cret");
  await expect.poll(() => page.locator("input[type=password]").evaluateAll((all) => all.map((x) => (x as HTMLInputElement).value))).toContain("ghp_s3cret");
  await page.waitForTimeout(400);
  expect((await found((i) => i.keys === "secret"))!.item.value).toBe("");
  expect(await page.evaluate(() => JSON.stringify((window as unknown as Shell).parts))).not.toContain("ghp_s3cret");
});

// MARK: Signatur

test("Signatur: formatiert schreiben, je Anlass eine", async ({ page }) => {
  await openMail(page, { accounts: 1, signature: "plain" });
  await act(page, "list", "tool", "Account settings");
  await title(page).toBe("Edit Work");
  await act(page, "form", "press", "signature");
  await title(page).toBe("Signature");
  expect((await item(page, "text:signature"))!.value).toContain("Head of Operations");
  await act(page, "form", "set", "way", "rich");
  await expect.poll(async () => (await item(page, "rich:signature"))?.lines?.length).toBe(3);
  await act(page, "form", "lines", "rich:signature", [line("text", { t: "Ann Lee", m: "b" }), line("text", { t: "northwind.example", link: "https://northwind.example" })]);
  await act(page, "form", "set", "slot", "replySignature");
  await expect.poll(async () => !!(await item(page, "text:replySignature"))).toBe(true);
  await act(page, "form", "set", "text:replySignature", "Ann");
  await act(page, "form", "save");
  await expect.poll(() => form(page)).toBeNull();
  expect((await calls(page, "updateAccount")).at(-1)![1]).toEqual({ signature: { text: "", html: '<div><b>Ann Lee</b></div><div><a href="https://northwind.example">northwind.example</a></div>' }, replySignature: { text: "Ann" } });
});

test("Signatur: Was in „Formatted“ dazukam, geht beim Wechsel zu Plain text und HTML mit (Astra F109)", async ({ page }) => {
  await openMail(page, { accounts: 1 });
  await act(page, "list", "tool", "Account settings");
  await title(page).toBe("Edit Work");
  await act(page, "form", "set", "name", "Ada Test");
  await act(page, "form", "press", "signature");
  await title(page).toBe("Signature");
  await act(page, "form", "set", "text:signature", "Alt");
  await act(page, "form", "set", "way", "rich");
  await expect.poll(async () => (await item(page, "rich:signature"))?.lines?.length).toBe(1);
  await act(page, "form", "lines", "rich:signature", [line("text", { t: "Alt Mittwoch" })]);
  await act(page, "form", "set", "way", "plain");
  await expect.poll(async () => (await item(page, "text:signature"))?.value).toBe("Alt Mittwoch");
  await act(page, "form", "set", "way", "html");
  await expect.poll(async () => (await item(page, "html:signature"))?.value).toBe("<div>Alt Mittwoch</div>");
  await act(page, "form", "save");
  await expect.poll(async () => (await calls(page, "updateAccount")).length).toBeGreaterThan(0);
  expect((await calls(page, "updateAccount")).at(-1)![1]).toEqual({ signature: { text: "", html: "<div>Alt Mittwoch</div>" } });
});

test("Eine Signatur mit Logo bleibt HTML, die Vorschau kommt ohne Skript", async ({ page }) => {
  await openMail(page, { accounts: 1, signature: "html", signatureHtml: SIGNATURE_HTML });
  await act(page, "list", "tool", "Account settings");
  await title(page).toBe("Edit Work");
  await act(page, "form", "press", "signature");
  await expect.poll(async () => (await item(page, "html:signature"))?.value).toBe(SIGNATURE_HTML);
  expect((await item(page, "way"))!.choices!.map((c) => c.id)).toEqual(["plain", "html"]);
  const before = (await item(page, "preview:signature"))!.rev;
  await act(page, "form", "set", "html:signature", SIGNATURE_HTML + "<script>alert(1)</script>");
  await expect.poll(async () => (await item(page, "preview:signature"))?.rev).not.toBe(before);
  const doc = await ask<string>(page, "form", "document", "preview:signature");
  expect(doc).toContain("data:image/png");
  expect(doc).not.toContain("alert(1)");
  // Wechselt das Aussehen, lädt auch die Vorschau neu.
  const light = (await item(page, "preview:signature"))!.rev;
  await page.evaluate(() => { const d = document.documentElement.dataset; d["theme"] = d["theme"] === "dark" ? "light" : "dark"; });
  await expect.poll(async () => (await item(page, "preview:signature"))?.rev).not.toBe(light);
});

// MARK: Schreiben

kept("Endet die App mitten im Schreiben, öffnet sich die Mail beim nächsten Mal, wie sie war", async ({ page, context }) => {
  await openMail(page);
  await write(page);
  await act(page, "compose", "body", [line("text", { t: "Hallo " }, { t: "Eva", m: "b" }), line("bullet", { t: "eins" })]);
  await ask(page, "compose", "attach", "a.txt", "text/plain", Buffer.from("abc").toString("base64"));
  // Die Pause, nach der gesichert wird. Danach kommt nichts mehr: Diese Seite erfährt nie, dass sie endet.
  await page.waitForTimeout(600);
  const next = await context.newPage();
  await openMail(next);
  await expect.poll(async () => (await compose(next))?.title).toBe("New message");
  expect(await compose(next)).toMatchObject({ subject: "Hello", to: [{ id: "eva@praxis.example" }], files: [{ name: "a.txt" }], body: { lines: [{ kind: "text", runs: [{ t: "Hallo " }, { t: "Eva", m: "b" }] }, { kind: "bullet", runs: [{ t: "eins" }] }] } });
});

test("Formatiert schreiben: Es geht genau das HTML hinaus, das man sieht", async ({ page }) => {
  await openMail(page, { accounts: 1 });
  await write(page);
  expect((await compose(page))!.body).toEqual({ lines: [{ kind: "text", runs: [] }], rev: 0 });
  await act(page, "compose", "body", [line("text", { t: "Hi " }, { t: "Eva", m: "b" }, { t: "," }), line("text"), line("bullet", { t: "one" }), line("bullet", { t: "two", m: "i" }), line("quote", { t: "said" }), line("text", { t: "site", link: "https://x.example/" })]);
  await expect.poll(async () => (await compose(page))?.body.lines.length).toBe(6);
  // Das Blatt hat es selbst geschrieben, also nimmt es nichts zurück.
  expect((await compose(page))!.body.rev).toBe(0);
  const sent = await send(page);
  expect(sent.html).toBe('<div><div>Hi <b>Eva</b>,</div><div><br></div><ul><li>one</li><li><i>two</i></li></ul><blockquote>said</blockquote><div><a href="https://x.example/">site</a></div></div>');
  expect(sent.text).toBe("Hi Eva,\n\n- one\n- two\n> said\nsite (https://x.example/)");
});

test("Ohne Formatierung bleibt eine Mail reiner Text, Zeichen für Zeichen", async ({ page }) => {
  await openMail(page, { accounts: 1 });
  await write(page);
  await act(page, "compose", "body", [line("text", { t: "Hi", m: "b" })]);
  await act(page, "compose", "body", [line("text", { t: "Hi  Eva <3" }), line("text"), line("text", { t: "  - a & b" })]);
  await expect.poll(async () => (await compose(page))?.text).toBe("Hi  Eva <3\n\n  - a & b");
  const sent = await send(page);
  expect(sent.html).toBeUndefined();
  expect(sent.text).toBe("Hi  Eva <3\n\n  - a & b");
});

test("Antwort mit Formatierung: Das Zitat geht unverändert mit", async ({ page }) => {
  await openMail(page);
  await expect.poll(async () => (await rowIDs(page)).includes("t-offsite")).toBe(true);
  await act(page, "list", "tap", "t-offsite");
  await expect.poll(async () => ((await part(page, "thread"))?.["buttons"] as unknown[] | undefined)?.length).toBeGreaterThan(0);
  await act(page, "thread", "press", "reply");
  await expect.poll(async () => (await compose(page))?.quoted).toContain("whiteboard markers");
  // Wer selbst eine Zitatzeile tippt, verliert davon nichts und schickt nichts doppelt.
  await act(page, "compose", "body", [line("text", { t: "I ", m: "b" }, { t: "do." }), line("text", { t: "On Monday Bo wrote:" }), line("text", { t: "> no" })]);
  await expect.poll(async () => (await compose(page))?.text).toBe("I do.\nOn Monday Bo wrote:\n> no");
  const sent = await send(page);
  expect(sent.text.match(/whiteboard markers/g)).toHaveLength(1);
  expect(sent.text).toMatch(/^I do\./);
  expect(sent.html).toContain("<b>I </b>do.");
  expect(sent.html!.match(/whiteboard markers/g)).toHaveLength(1);
});

test("Ein gesicherter Entwurf mit Formatierung öffnet sich wieder in SwiftUI", async ({ page }) => {
  await openMail(page, { accounts: 1 });
  await write(page);
  const lines = [line("text", { t: "See " }, { t: "this", m: "bu" }), line("number", { t: "first" }), line("number", { t: "second" })];
  await act(page, "compose", "body", lines);
  await act(page, "compose", "save");
  await expect.poll(async () => (await calls(page, "saveDraft")).length).toBe(1);
  await expect.poll(() => compose(page)).toBeNull();
  await act(page, "list", "view", "drafts");
  await expect.poll(async () => (await rowIDs(page)).length).toBe(1);
  await act(page, "list", "tap", (await rowIDs(page))[0]!);
  await expect.poll(async () => ((await part(page, "thread"))?.["buttons"] as { id: string }[] | undefined)?.[0]?.id).toBe("review");
  await act(page, "thread", "press", "review");
  await expect.poll(async () => (await compose(page))?.body.lines).toEqual(lines);
  await expect(page.getByTestId("mail-composer")).toHaveCount(0);
});

test("Ein Entwurf mit Bild bleibt dem Web, auch wenn das Bild beim Schreiben verschwindet", async ({ page }) => {
  await openMail(page, { accounts: 1, signature: "html", signatureHtml: SIGNATURE_HTML });
  await write(page);
  await act(page, "compose", "body", [line("text", { t: "With logo", m: "b" })]);
  await act(page, "compose", "save");
  await expect.poll(async () => (await calls(page, "saveDraft")).length).toBe(1);
  await act(page, "list", "view", "drafts");
  await expect.poll(async () => (await rowIDs(page)).length).toBe(1);
  await act(page, "list", "tap", (await rowIDs(page))[0]!);
  await expect.poll(async () => ((await part(page, "thread"))?.["buttons"] as { id: string }[] | undefined)?.[0]?.id).toBe("review");
  await act(page, "thread", "press", "review");
  const editor = page.getByTestId("mail-composer").locator("[contenteditable]");
  await expect(editor.locator("img")).toBeVisible();
  // Auch der allgemeine Nachbau aus dem Web greift hier nicht: Er könnte den Text nicht bearbeiten.
  expect((await part(page, "panel")) ?? null).toBeNull();
  expect(await compose(page)).toBeNull();
  await editor.press("ControlOrMeta+a");
  await editor.pressSequentially("Only words");
  await expect(editor).toHaveText("Only words");
  await expect(page.getByTestId("mail-composer")).toBeVisible();
  expect(await compose(page)).toBeNull();
});

test("„@“ schlägt vor und fügt denselben Link ein wie im Browser", async ({ page }) => {
  await openMail(page, { accounts: 1 });
  await page.evaluate(() => (window as unknown as Shell).__based.client.command({ op: "createPage", title: "Lake house plan" }));
  await write(page);
  await act(page, "compose", "body", [line("text", { t: "See @Lake" })]);
  await act(page, "compose", "at", "See @Lake");
  await expect.poll(async () => (await compose(page))?.suggest?.rows[0]?.title).toBe("Lake house plan");
  const s = (await compose(page))!.suggest!;
  expect(s.note).toContain("does not grant access");
  const said = await ask<{ gone: number; text: string }>(page, "compose", "mention", s.rows[0]!.id);
  expect(said.gone).toBe(5);
  expect(said.text).toMatch(/^\[Lake house plan\]\(based:\/\/\S+\)$/);
  await act(page, "compose", "at", "");
  await expect.poll(async () => (await compose(page))?.suggest).toBeUndefined();
  // Eine Adresse ist keine Frage.
  await act(page, "compose", "at", "ann@Lake");
  await page.waitForTimeout(400);
  expect((await compose(page))!.suggest).toBeUndefined();
  expect(await ask(page, "compose", "link", "northwind.example")).toBe("https://northwind.example");
  expect(await ask(page, "compose", "link", "no address")).toBeNull();
});

// MARK: Liste und Drucken

test("Mehrere auswählen: gelesen, verschieben, archivieren", async ({ page }) => {
  await openMail(page, { accounts: 1 });
  await expect.poll(async () => (await list(page))?.tools[0]?.id).toBe("select");
  await act(page, "list", "tool", "select");
  await expect.poll(async () => (await list(page))?.picks).toMatchObject({ ids: [], title: "Select conversations" });
  // Solange man auswählt, steht kein „Compose“ im Weg.
  await expect.poll(async () => (await bars(page))?.actions.some((a) => a.label === "Compose")).toBe(false);
  // Und die Zeile „Ask Based…“ macht der Leiste mit den Knöpfen Platz.
  await expect.poll(async () => (await bars(page))?.picks).toBe(true);
  await act(page, "list", "pick", "t-numbers");
  await act(page, "list", "pick", "t-contract");
  await expect.poll(async () => (await list(page))?.picks?.title).toBe("2 selected");
  const buttons = (await list(page))!.picks!.buttons;
  expect(buttons.map((b) => b.id)).toEqual(["archive", "read", "flag", "move", "trash"]);
  expect(buttons.find((b) => b.id === "read")!.label).toBe("Mark read");
  expect(buttons.find((b) => b.id === "move")!.choices!.map((c) => c.id)).toContain("Newsletters");
  await act(page, "list", "picked", "read", "");
  await expect.poll(async () => (await list(page))?.picks).toBeUndefined();
  await expect.poll(async () => (await list(page))!.sections.flatMap((s) => s.rows).find((r) => r.id === "t-numbers")?.unread).toBeUndefined();
  await act(page, "list", "tool", "select");
  await expect.poll(async () => !!(await list(page))?.picks).toBe(true);
  await act(page, "list", "pick", "t-numbers");
  await act(page, "list", "pick", "t-contract");
  await expect.poll(async () => (await list(page))?.picks?.ids.length).toBe(2);
  await act(page, "list", "picked", "move", "Newsletters");
  await expect.poll(async () => (await rowIDs(page)).filter((id) => id === "t-numbers" || id === "t-contract")).toEqual([]);
  await act(page, "list", "tool", "select");
  await expect.poll(async () => !!(await list(page))?.picks).toBe(true);
  await act(page, "list", "pickAll");
  await expect.poll(async () => (await list(page))?.picks?.all).toBeUndefined();
  await act(page, "list", "pickDone");
  await expect.poll(async () => (await bars(page))?.picks).toBeUndefined();
  await expect.poll(async () => (await list(page))?.picks).toBeUndefined();
  expect((await rowIDs(page)).length).toBeGreaterThan(5);
});

test("Verschieben gibt es nur in einem Konto", async ({ page }) => {
  await openMail(page);
  await expect.poll(async () => (await list(page))?.tools[0]?.id).toBe("select");
  await act(page, "list", "tool", "select");
  await expect.poll(async () => !!(await list(page))?.picks).toBe(true);
  await act(page, "list", "pick", "t-numbers");
  await act(page, "list", "pick", "t-news");
  await expect.poll(async () => (await list(page))?.picks?.ids.length).toBe(2);
  expect((await list(page))!.picks!.buttons.map((b) => b.id)).not.toContain("move");
});

test("Drucken gibt iOS dasselbe Blatt wie der Browser", async ({ page }) => {
  await openMail(page);
  await watchOps(page);
  await expect.poll(async () => (await rowIDs(page)).includes("t-numbers")).toBe(true);
  await act(page, "list", "tap", "t-numbers");
  await expect.poll(async () => ((await part(page, "thread"))?.["buttons"] as unknown[] | undefined)?.length).toBeGreaterThan(0);
  await page.evaluate(() => {
    const w = window as unknown as Shell & { webkit: { messageHandlers: { basedBars: { postMessage(m: { op: string; items?: { label?: string }[] }): Promise<unknown> } } } }, port = w.webkit.messageHandlers.basedBars, was = port.postMessage;
    port.postMessage = (m) => (m.op === "menu" ? Promise.resolve(m.items!.findIndex((i) => i.label === "Print…")) : was(m));
  });
  await press(page, "More");
  await expect.poll(async () => (await ops(page, "print")).length).toBe(1);
  const sheet = (await ops(page, "print"))[0]!;
  expect(sheet.title).toBe("Quarterly numbers are in");
  expect(sheet.html).toContain("Q4-report.pdf");
  expect(sheet.html).toContain("Content-Security-Policy");
  await expect(page.locator("iframe[data-based-print]")).toHaveCount(0);
});

test("„Redirect“ leitet die gewählte Nachricht um, auch wenn inzwischen eine neue ankommt", async ({ page }) => {
  await openMail(page);
  await expect.poll(async () => (await rowIDs(page)).includes("t-numbers")).toBe(true);
  await act(page, "list", "tap", "t-numbers");
  const shown = async () => ((await part(page, "thread")) as unknown as { messages?: { id: string }[] } | null)?.messages?.map((m) => m.id) ?? [];
  await expect.poll(async () => (await shown()).length).toBeGreaterThan(0);
  const chosen = (await shown()).at(-1)!;
  await page.evaluate(() => {
    const w = window as unknown as Shell & { webkit: { messageHandlers: { basedBars: { postMessage(m: { op: string; items?: { label?: string }[] }): Promise<unknown> } } } }, port = w.webkit.messageHandlers.basedBars, was = port.postMessage;
    port.postMessage = (m) => (m.op === "menu" ? Promise.resolve(m.items!.findIndex((i) => i.label === "Redirect…")) : was(m));
  });
  await press(page, "More");
  await title(page).toBe("Redirect");
  await ask(page, "form", "set", "to", "carl@example.org", true);
  await expect.poll(async () => (await form(page))?.save?.disabled).toBeUndefined();
  // Eine Antwort kommt in dieselbe Unterhaltung, während das Blatt offen ist.
  await page.evaluate(() => (window as unknown as { __mailFake: MailFakeControl }).__mailFake.receive("Re: Quarterly numbers are in", "t-numbers"));
  await expect.poll(async () => (await shown()).at(-1)).not.toBe(chosen);
  await act(page, "form", "save");
  await expect.poll(() => calls(page, "redirect")).toEqual([[chosen, [{ address: "carl@example.org" }], expect.any(String)]]);
});

test("Eine offene Nachricht bleibt offen, wenn eine neue dazukommt", async ({ page }) => {
  await openMail(page);
  await expect.poll(async () => (await rowIDs(page)).includes("t-numbers")).toBe(true);
  await act(page, "list", "tap", "t-numbers");
  const shown = async () => ((await part(page, "thread")) as unknown as { messages?: { id: string; open: boolean }[] } | null)?.messages ?? [];
  await expect.poll(async () => (await shown()).at(-1)?.open).toBe(true);
  const read = (await shown()).at(-1)!.id;
  await page.evaluate(() => (window as unknown as { __mailFake: MailFakeControl }).__mailFake.receive("Re: Quarterly numbers are in", "t-numbers"));
  await expect.poll(async () => (await shown()).at(-1)!.id).not.toBe(read);
  expect((await shown()).find((m) => m.id === read)!.open).toBe(true);
});

test("„Redirect“ geht nicht hinaus, solange in der Zeile etwas anderes als eine Adresse steht", async ({ page }) => {
  await openMail(page);
  await expect.poll(async () => (await rowIDs(page)).includes("t-numbers")).toBe(true);
  await act(page, "list", "tap", "t-numbers");
  await answer(page, "Redirect…");
  await press(page, "More");
  await title(page).toBe("Redirect");
  expect(await ask(page, "form", "set", "to", "carl@example.org", true)).toBe(true);
  await act(page, "form", "typed", "to", "kaputt");
  await act(page, "form", "save");
  await expect.poll(async () => (await form(page))?.error).toBe("Not an email address: kaputt");
  expect(await ask(page, "form", "set", "to", "kaputt", true)).toBe(false);
  await act(page, "form", "save");
  expect(await calls(page, "redirect")).toEqual([]);
  // Zu Ende getippt, aber nicht bestätigt: Diese Adresse gehört dazu.
  await act(page, "form", "typed", "to", "dora@example.org");
  await expect.poll(async () => (await form(page))?.error).toBeUndefined();
  await act(page, "form", "save");
  await expect.poll(async () => (await calls(page, "redirect")).map((c) => c[1])).toEqual([[{ address: "carl@example.org" }, { address: "dora@example.org" }]]);
});

test("„Signature…“ verwirft nicht, was am Konto geändert ist", async ({ page }) => {
  await openMail(page, { accounts: 1, signature: "plain" });
  await act(page, "list", "tool", "Account settings");
  await title(page).toBe("Edit Work");
  await act(page, "form", "set", "name", "Ann B. Lee");
  await act(page, "form", "press", "signature");
  await title(page).toBe("Signature");
  await act(page, "form", "close");
  await title(page).toBe("Edit Work");
  expect((await item(page, "name"))!.value).toBe("Ann B. Lee");
  await act(page, "form", "save");
  await expect.poll(() => form(page)).toBeNull();
  expect((await calls(page, "updateAccount")).at(-1)).toMatchObject(["work", { senderName: "Ann B. Lee" }]);
});

test("Signatur: Der Wechsel des Formats geht von dem aus, was zuletzt geändert wurde", async ({ page }) => {
  await openMail(page, { accounts: 1, signature: "plain" });
  await answer(page);
  await act(page, "list", "tool", "Account settings");
  await title(page).toBe("Edit Work");
  await act(page, "form", "press", "signature");
  await title(page).toBe("Signature");
  await act(page, "form", "set", "way", "rich");
  await expect.poll(async () => !!(await item(page, "rich:signature"))).toBe(true);
  await act(page, "form", "lines", "rich:signature", [line("text", { t: "New", m: "b" })]);
  await act(page, "form", "set", "way", "plain");
  await expect.poll(async () => (await item(page, "text:signature"))?.value).toBe("New");
  // Nur angesehen: Die Formatierung ist beim Zurückwechseln noch da.
  await act(page, "form", "set", "way", "rich");
  await expect.poll(async () => (await item(page, "rich:signature"))?.lines).toEqual([line("text", { t: "New", m: "b" })]);
  await act(page, "form", "set", "way", "plain");
  await act(page, "form", "set", "text:signature", "Newer");
  // Jetzt ginge das Fett verloren, also fragt es erst.
  expect(await asked(page)).toBe(0);
  await act(page, "form", "set", "way", "rich");
  await expect.poll(() => asked(page)).toBe(1);
  await expect.poll(async () => (await item(page, "rich:signature"))?.lines).toEqual([line("text", { t: "Newer" })]);
  await act(page, "form", "save");
  await expect.poll(() => form(page)).toBeNull();
  expect((await calls(page, "updateAccount")).at(-1)![1]).toEqual({ signature: { text: "", html: "<div>Newer</div>" } });
});
