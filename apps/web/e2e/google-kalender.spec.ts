// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme Google Calendar (22.12.2026; Elijá: „Kalender Google und iCloud am wichtigsten“, Anmeldungen übergreifend):
// der echte Based-Server gegen ein nachgestelltes Google (apps/server/test/google-stack.ts) – Token-Endpunkt und ein
// CalDAV-Server, der nur Bearer annimmt. Durchgespielt im Browser:
// - besteht schon eine Google-Anmeldung (Gmail), führt „Google Calendar“ zu genau einer erneuten Zustimmung und nicht
//   zu einem zweiten Konto; danach stehen die Termine in Calendar und auf Home;
// - anlegen, ändern und löschen kommt bei „Google“ an (Bearer, `If-Match`, nie `If-None-Match`);
// - was inzwischen in einem anderen Programm geändert wurde, wird nicht überschrieben;
// - ein abgelaufenes Token wird erneuert, ohne dass man etwas merkt;
// - eine zurückgenommene Zustimmung ergibt einen verständlichen Satz mit „Sign in again“;
// - ohne Google-Anmeldung verbindet ein Durchgang Postfach und Kalender; der Kalender lässt sich allein trennen.
// Googles Zustimmungsseite gibt es hier nicht: `https://accounts.google.com/…` wird im Browser abgefangen und kehrt
// mit einem Code zurück. Nichts geht nach außen (alles auf 127.0.0.1), kein echtes Google-Konto.
// Die Daten liegen am Server; nichts hier legt lokal etwas an und lädt dann neu (WebKit-Profil der CI ohne OPFS).
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

interface Stack { server: string; token: string; control: string; email: string }
interface FakeState { events: { path: string; etag: number; ics: string }[]; requests: { method: string; path: string; auth: string; headers: Record<string, string | undefined> }[]; tokens: string[]; grants: { email: string; scope: string; revoked: boolean }[] }

const ZONE = "Europe/Vienna";
const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar";
const SIGN_IN_SENTENCE = "Google no longer lets Based use this calendar. Sign in again to bring it back.";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const screens = fileURLToPath(new URL("../test-results/screens/", import.meta.url));
const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

let child: ChildProcess | undefined;
let stack: Stack;

test.describe.configure({ mode: "serial", timeout: 150_000 });
// The calendar cases share a mailbox and event history. Tool consent has its own server.
test.beforeEach(async ({ baseURL }) => {
  if (child) return;
  child = fork("test/google-stack.ts", ["--web", baseURL!], { cwd: serverDir, execArgv: ["--import", "tsx"] });
  stack = await new Promise<Stack>((resolve, reject) => {
    child!.once("message", (m) => resolve(m as Stack));
    child!.once("error", reject);
    child!.once("exit", (code) => reject(new Error("Stack beendet " + code)));
  });
});
test.afterAll(() => { child?.kill(); });

// MARK: Helfer

const headers = () => ({ Authorization: `Bearer ${stack.token}` });
const api = (page: Page, path: string, data?: unknown, method = "POST") => page.request.fetch(stack.server + path, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
const control = async (page: Page, path: string, data: unknown = {}) => expect(((await (await page.request.post(stack.control + path, { data })).json()) as { ok: boolean }).ok, path).toBe(true);
const fake = async (page: Page) => (await (await page.request.get(stack.control + "/state")).json()) as FakeState;
const calendarAccounts = async (page: Page) => ((await (await api(page, "/calendar/v1/accounts", undefined, "GET")).json()) as { accounts: { id: string; user: string; auth?: string; mailbox?: string }[] }).accounts;
const mailAccounts = async (page: Page) => ((await (await api(page, "/mail/v1/accounts", undefined, "GET")).json()) as { accounts: { id: string; email: string }[] }).accounts;
/** Der Code der nachgestellten Zustimmung: wer zugestimmt hat und wozu (apps/server/test/google-fake.ts). */
const consentCode = (email: string, scope: string) => Buffer.from(JSON.stringify({ email, scope })).toString("base64url");

/** Zeitpunkt einer Uhrzeit am Tag `n` Tage nach heute, in der Zone des Tests (der Lauf selbst kann in jeder Zone sein). */
function at(n: number, hour: number, minute = 0): number {
  const parts = (ms: number) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(ms).map((p) => [p.type, Number(p.value)])) as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>;
  const offset = (ms: number) => { const p = parts(ms); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };
  const today = parts(Date.now());
  const guess = Date.UTC(today.year, today.month - 1, today.day + n, hour, minute);
  return guess - offset(guess - offset(guess));
}

/**
 * Ein Gerät mit dem Based-Server verbunden. „Google“ ist im Browser abgefangen: die Zustimmungsseite stimmt allem
 * Verlangten zu und kehrt zum Server zurück. `consents` hält, wie oft und wozu gefragt wurde.
 */
async function device(context: BrowserContext, consents: string[][], partialFirst = false) {
  // BASED_E2E_THEME=dark: derselbe Ablauf dunkel (für die Fotos beider Themes).
  await context.addInitScript(([url, token, theme]) => {
    localStorage.setItem("based.sync", JSON.stringify({ url, token }));
    if (theme && !localStorage.getItem("based.appearance")) localStorage.setItem("based.appearance", JSON.stringify({ theme }));
  }, [stack.server, stack.token, process.env.BASED_E2E_THEME ?? ""] as const);
  await context.route("https://accounts.google.com/**", async (route) => {
    const u = new URL(route.request().url());
    const scope = u.searchParams.get("scope") ?? "";
    consents.push(scope.split(" "));
    // Wie bei Google: nur ein Client, den es gibt, PKCE, und zurück an die genannte Adresse.
    expect(u.searchParams.get("client_id")).toBe("based-test.apps.googleusercontent.com");
    expect(u.searchParams.get("code_challenge")).toBeTruthy();
    const back = new URL(u.searchParams.get("redirect_uri")!);
    expect(back.origin + back.pathname).toBe(stack.server + "/oauth/callback");
    back.searchParams.set("state", u.searchParams.get("state")!);
    back.searchParams.set("code", consentCode(stack.email, partialFirst && consents.length === 1 ? scope.split(" ")[0]! : scope));
    // Eine Seite, die sofort weiterleitet: Playwright kann in WebKit keine Antwort mit Status 302 nachstellen.
    await route.fulfill({ status: 200, contentType: "text/html", body: `<script>location.replace(${JSON.stringify(back.href)})</script>` });
  });
  const page = await context.newPage();
  return page;
}
async function ready(page: Page, hash: string) {
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
}
/** Den Kalender frisch öffnen. Steht die Seite schon dort, neu laden: nur ein neuer Aufruf holt den Stand vom Server. */
async function openCalendar(page: Page) {
  if (new URL(page.url()).hash === "#calendar") { await page.reload(); await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 }); }
  else await ready(page, "#calendar");
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
  await expect(page.getByTestId("calendar-count")).not.toHaveText("Loading…", { timeout: 30_000 });
}
const rows = (page: Page) => page.getByTestId("connection");
const shoot = (browserName: string) => process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium";
/** Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-google-calendar-<zustand>-<theme>-<breite>.png, dabei prüfen, dass nichts übersteht. */
async function sized(page: Page, browserName: string, name: string, target: ReturnType<Page["locator"]>) {
  const theme = await page.evaluate(() => document.documentElement.dataset.theme ?? "light");
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect(target).toBeVisible();
    // Einblendungen (Dialog, Menü) erst zu Ende laufen lassen: sonst misst und fotografiert man den halben Zustand.
    await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect?.getComputedTiming().iterations !== Infinity).map((x) => x.finished.catch(() => undefined))));
    const box = (await target.boundingBox())!;
    expect(box.x, `${name} ${size.width}`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${name} ${size.width}`).toBeLessThanOrEqual(size.width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} ${size.width} quer`).toBeLessThanOrEqual(1);
    if (shoot(browserName)) await page.screenshot({ path: `${screens}web-google-calendar-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize(SIZES[0]!);
}
/** Anmelden wie im Formular, aber über die Schnittstelle: für den Ausgangszustand „Gmail ist schon angemeldet“. */
async function signInGmailOnly(page: Page) {
  const start = await api(page, "/mail/v1/gmail/start", { redirect: stack.server + "/oauth/callback", email: stack.email, includeContacts: false, includeCalendar: false, workspace: [] });
  expect(start.ok(), await start.text()).toBe(true);
  const { url, state } = (await start.json()) as { url: string; state: string };
  const scope = new URL(url).searchParams.get("scope")!;
  expect(scope.split(" ")).not.toContain(CALENDAR_SCOPE);
  const finish = await api(page, "/mail/v1/gmail/finish", { state, code: consentCode(stack.email, scope) });
  expect(finish.ok(), await finish.text()).toBe(true);
}

// MARK: Abläufe

test("Workspace retries partial consent and connects Drive and Docs together without client fields, agents or a mailbox", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL: baseURL!, viewport: SIZES[0]! });
  try {
    const consents: string[][] = [];
    const page = await device(context, consents, true);
    await ready(page, "#connections");
    await page.getByRole("button", { name: "Connect Google Workspace tools" }).click();
    const form = page.getByTestId("connection-dialog");
    await expect(form.getByTestId("google-workspace-sign-in")).toBeVisible();
    await expect(form.locator("input:not([type=checkbox])")).toHaveCount(0);
    await form.getByText("Google Docs", { exact: true }).click();
    const signIn = form.getByRole("button", { name: "Sign in with Google" });
    await signIn.click();
    await expect(form.getByRole("alert")).toContainText("Nothing was added.", { timeout: 30_000 });
    expect((await (await api(page, "/connections/v1", undefined, "GET")).json()).connections).toEqual([]);
    await expect(form.getByRole("checkbox", { name: /Google Docs/ })).toBeChecked();
    await signIn.click();
    await expect(form).toBeHidden({ timeout: 30_000 });
    expect(consents).toHaveLength(2);
    expect(consents[0]).toEqual(consents[1]);
    expect(consents[1]).toEqual(["https://www.googleapis.com/auth/drive.file", "https://www.googleapis.com/auth/drive.readonly", "https://www.googleapis.com/auth/documents"]);
    expect(await mailAccounts(page)).toEqual([]);
    const shared = await (await api(page, "/connections/v1", undefined, "GET")).json();
    expect(shared.connections).toHaveLength(2);
    expect(JSON.stringify(shared)).not.toMatch(/ya29|fake-refresh|fake-client-secret/);
    await expect(rows(page).filter({ hasText: /Google (Drive|Docs)/ })).toHaveCount(2);
    for (const row of await rows(page).all()) {
      await row.getByTestId("connection-menu").getByRole("button").click();
      await expect(page.getByRole("menuitem", { name: "Let agents use it" })).toBeVisible();
      await page.keyboard.press("Escape");
    }
  } finally {
    await context.close();
    child?.kill();
    child = undefined;
  }
});

test("eine bestehende Google-Anmeldung bekommt den Kalender mit genau einer erneuten Zustimmung; Termine stehen in Calendar und auf Home", async ({ browser, baseURL, browserName }) => {
  const context = await browser.newContext({ baseURL: baseURL!, timezoneId: ZONE, locale: "en-GB", viewport: SIZES[0]! });
  const consents: string[][] = [];
  const page = await device(context, consents);
  await signInGmailOnly(page);
  await control(page, "/add", { name: "sync", title: "Weekly sync", startMs: at(1, 10), endMs: at(1, 11) });
  await control(page, "/add", { calendar: "Family", name: "dinner", title: "Dinner with Ines", startMs: at(2, 19), endMs: at(2, 21) });
  expect(await calendarAccounts(page)).toEqual([]);

  // Vom leeren Kalender zu den Verbindungen, gefiltert auf das, was einen Kalender verbindet.
  await openCalendar(page);
  await expect(page.getByText("Weekly sync")).toHaveCount(0);
  await page.getByRole("button", { name: "Connect a calendar" }).first().click();
  await expect(page.getByTestId("connections")).toBeVisible({ timeout: 30_000 });
  const offer = page.getByRole("button", { name: "Connect Google Calendar", exact: true });
  await expect(offer).toBeVisible();
  // Der Link bleibt ein eigener Eintrag und heißt nicht wie der Kalender.
  await expect(page.getByRole("button", { name: "Connect Google calendar link", exact: true })).toBeVisible();
  await sized(page, browserName, "offer", offer);
  await offer.click();

  const dialog = page.getByTestId("connection-dialog");
  const form = dialog.getByTestId("google-calendar-form");
  await expect(form).toContainText(`already signed in to Google as ${stack.email}`);
  await expect(form).toContainText("no second account is added");
  // Kein Client, kein Passwort: nur der eine Knopf.
  await expect(form.locator("input")).toHaveCount(0);
  const signIn = form.getByRole("button", { name: "Sign in with Google" });
  await expect(signIn).toBeEnabled();
  await sized(page, browserName, "add-existing", dialog);
  await signIn.click();

  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByTestId("connections")).toContainText(`Connected Google Calendar for ${stack.email}.`);
  // Genau eine Zustimmung, mit Mail und Kalender; ein Postfach, ein Kalenderkonto, eine Zeile.
  expect(consents).toHaveLength(1);
  expect(consents[0]).toEqual(expect.arrayContaining(["https://mail.google.com/", CALENDAR_SCOPE]));
  expect((await mailAccounts(page)).map((a) => a.email)).toEqual([stack.email]);
  const accounts = await calendarAccounts(page);
  expect(accounts).toMatchObject([{ user: stack.email, auth: "google" }]);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().getByTestId("connection-detail")).toContainText(`${stack.email} · Mail and Calendar`);
  await sized(page, browserName, "row", rows(page).first());
  // Der Server gibt weder Tokens noch das Secret heraus.
  expect(JSON.stringify(accounts)).not.toMatch(/ya29|fake-refresh|fake-client-secret/);

  // Termine in Calendar (beide Kalender) und auf Home.
  await openCalendar(page);
  await expect(page.getByText("Weekly sync").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Dinner with Ines").first()).toBeVisible();
  await sized(page, browserName, "calendar", page.getByTestId("calendar-screen"));
  await ready(page, "#home");
  // Home: die Leiste der nächsten sieben Tage zählt die Termine, der gewählte Tag nennt sie.
  const strip = page.getByTestId("home-agenda").getByRole("list", { name: "Next seven days" }).getByRole("button");
  await expect(strip.nth(1)).toHaveAccessibleName(/, 1 scheduled$/, { timeout: 30_000 });
  await expect(strip.nth(2)).toHaveAccessibleName(/, 1 scheduled$/);
  await strip.nth(2).click();
  await expect(page.getByRole("option", { name: /Dinner with Ines/ })).toBeVisible();
  await strip.nth(1).click();
  await expect(page.getByRole("option", { name: /Weekly sync/ })).toBeVisible();
  await sized(page, browserName, "home", page.getByRole("option", { name: /Weekly sync/ }));
  // Alles lief mit Bearer; Basic hat „Google“ nie gesehen.
  expect(new Set((await fake(page)).requests.map((r) => r.auth))).toEqual(new Set(["Bearer"]));
  await context.close();
});

test("anlegen, ändern und löschen kommt bei Google an; eine fremde Änderung wird nicht überschrieben", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL: baseURL!, timezoneId: ZONE, locale: "en-GB", viewport: SIZES[0]! });
  const page = await device(context, []);
  await openCalendar(page);
  await expect(page.getByText("Weekly sync").first()).toBeVisible({ timeout: 30_000 });
  const before = (await fake(page)).requests.length;
  const dialog = page.getByTestId("event-dialog");
  const find = async (title: string) => (await fake(page)).events.find((e) => e.ics.includes(`SUMMARY:${title}`));

  // Anlegen im Hauptkalender (bei Google heißt er wie die Adresse).
  await page.getByTestId("area-topbar").getByRole("button", { name: "New event" }).click();
  await dialog.getByLabel("Title").fill("Lunch with Jonas");
  await dialog.getByRole("button", { name: /^Calendar/ }).click();
  await page.getByRole("menuitem", { name: stack.email, exact: true }).click();
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => find("Lunch with Jonas")).toBeTruthy();
  const made = (await find("Lunch with Jonas"))!;
  expect(made.path).toContain(`/caldav/v2/${encodeURIComponent(stack.email)}/events/`);
  await expect(page.getByText("Lunch with Jonas").first()).toBeVisible({ timeout: 20_000 });

  // Ändern: mit der Fassung, die geöffnet wurde (If-Match).
  await page.getByText("Lunch with Jonas").first().click();
  await expect(dialog.getByLabel("Title")).toHaveValue("Lunch with Jonas");
  await dialog.getByLabel("Title").fill("Lunch with Jonas and Mara");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => find("Lunch with Jonas and Mara")).toBeTruthy();
  expect((await find("Lunch with Jonas and Mara"))!.path).toBe(made.path);

  // Inzwischen ändert jemand „Weekly sync“ in einem anderen Programm: die eigene Änderung wird nicht gespeichert.
  await page.getByText("Weekly sync").first().click();
  await expect(dialog.getByLabel("Title")).toHaveValue("Weekly sync");
  await control(page, "/edit", { title: "Weekly sync", to: "Weekly sync (moved by phone)" });
  await dialog.getByLabel("Location").fill("Room 9");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toContainText("This event was changed in another app since it was opened. Nothing was saved.");
  const foreign = (await find("Weekly sync (moved by phone)"))!;
  expect(foreign.ics).not.toContain("Room 9");
  await dialog.getByRole("button", { name: /Cancel|Close/ }).first().click();
  const discard = page.getByRole("alertdialog").getByRole("button", { name: /Discard/ });
  if (await discard.isVisible().catch(() => false)) await discard.click();
  await expect(page.getByText("Weekly sync (moved by phone)").first()).toBeVisible({ timeout: 20_000 });

  // Ein abonnierter Kalender sieht bei Google beschreibbar aus (keine Rechte-Auskunft); die Absage steht als Satz da.
  await page.getByTestId("area-topbar").getByRole("button", { name: "New event" }).click();
  await dialog.getByLabel("Title").fill("Not allowed here");
  await dialog.getByRole("button", { name: /^Calendar/ }).click();
  await page.getByRole("menuitem", { name: "Holidays in Austria", exact: true }).click();
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog).toContainText("Google did not allow this change. The calendar may be read-only for your account.");
  expect(await find("Not allowed here")).toBeUndefined();
  await dialog.getByRole("button", { name: /Cancel|Close/ }).first().click();
  if (await discard.isVisible().catch(() => false)) await discard.click();
  await expect(dialog).toBeHidden();

  // Löschen.
  await page.getByText("Lunch with Jonas and Mara").first().click();
  await dialog.getByRole("button", { name: "Delete event" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: /Delete/ }).click();
  await expect.poll(() => find("Lunch with Jonas and Mara")).toBeUndefined();
  await expect(page.getByText("Lunch with Jonas and Mara")).toHaveCount(0);

  // Was bei „Google“ ankam: nur Bearer, Anlegen ohne Bedingung, Ändern und Löschen mit If-Match, nie If-None-Match.
  const sent = (await fake(page)).requests.slice(before);
  expect(sent.every((r) => r.auth === "Bearer")).toBe(true);
  expect(sent.some((r) => r.headers["if-none-match"] !== undefined)).toBe(false);
  const writes = sent.filter((r) => r.path === made.path && (r.method === "PUT" || r.method === "DELETE"));
  expect(writes.map((r) => [r.method, r.headers["if-match"] !== undefined])).toEqual([["PUT", false], ["PUT", true], ["DELETE", true]]);
  await context.close();
});

test("ein abgelaufenes Token wird erneuert; eine zurückgenommene Zustimmung ergibt einen Satz mit „Sign in again“", async ({ browser, baseURL, browserName }) => {
  const context = await browser.newContext({ baseURL: baseURL!, timezoneId: ZONE, locale: "en-GB", viewport: SIZES[0]! });
  const consents: string[][] = [];
  const page = await device(context, consents);

  // Abgelaufen: der Server holt sich ein neues Token, die Termine stehen da, niemand wird gefragt.
  const refreshes = async () => (await fake(page)).tokens.filter((t) => t === "refresh_token").length;
  const had = await refreshes();
  await control(page, "/expire");
  await openCalendar(page);
  await expect(page.getByText("Weekly sync (moved by phone)").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".cal-warning")).toHaveCount(0);
  expect(await refreshes()).toBeGreaterThan(had);
  expect(consents).toHaveLength(0);

  // Zurückgenommen (im Google-Konto unter „Third-party connections“): ein Satz, ein Knopf, keine alten Termine.
  await control(page, "/revoke");
  await openCalendar(page);
  const warning = page.locator(".cal-warning");
  await expect(warning).toContainText(SIGN_IN_SENTENCE, { timeout: 30_000 });
  await expect(page.getByText("Weekly sync (moved by phone)")).toHaveCount(0);
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await openCalendar(page);
    await expect(warning).toContainText(SIGN_IN_SENTENCE, { timeout: 30_000 });
    await sized(page, browserName, "revoked-calendar", warning);
  }
  await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), process.env.BASED_E2E_THEME || "light");
  await page.reload();

  // Dasselbe an der Zeile in Connections: der Satz und „Sign in again“.
  await ready(page, "#prefs-connections");
  await expect(page.getByTestId("connections")).toBeVisible({ timeout: 30_000 });
  const row = rows(page).first();
  await expect(row).toHaveAttribute("data-state", "reconnect", { timeout: 30_000 });
  await expect(row.getByTestId("connection-detail")).toContainText(SIGN_IN_SENTENCE);
  await expect(row.getByRole("button", { name: "Sign in again" })).toBeVisible();
  await sized(page, browserName, "revoked-row", row);

  // „Sign in again“ im Kalender: dieselbe Anmeldung noch einmal, danach sind die Termine wieder da.
  await openCalendar(page);
  await warning.getByRole("button", { name: "Sign in again" }).click();
  await expect(page.getByText("Weekly sync (moved by phone)").first()).toBeVisible({ timeout: 30_000 });
  await expect(warning).toHaveCount(0);
  expect(consents).toHaveLength(1);
  expect(consents[0]).toEqual(expect.arrayContaining(["https://mail.google.com/", CALENDAR_SCOPE]));
  expect((await mailAccounts(page)).map((a) => a.email)).toEqual([stack.email]);
  expect(await calendarAccounts(page)).toHaveLength(1);
  await context.close();
});

test("der Kalender lässt sich allein trennen; ohne Google-Anmeldung verbindet ein Durchgang Postfach und Kalender", async ({ browser, baseURL, browserName }) => {
  const context = await browser.newContext({ baseURL: baseURL!, timezoneId: ZONE, locale: "en-GB", viewport: SIZES[0]! });
  const consents: string[][] = [];
  const page = await device(context, consents);
  await ready(page, "#prefs-connections");
  await expect(page.getByTestId("connections")).toBeVisible({ timeout: 30_000 });
  await expect(rows(page)).toHaveCount(1);
  const manage = async (item: string) => {
    await rows(page).first().getByTestId("connection-menu").getByRole("button").click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };

  // Nur den Kalender trennen: das Postfach bleibt, der Text sagt, was geschieht.
  await manage("Disconnect calendar");
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Mail and contacts stay connected, and nothing changes in Google Calendar.");
  await confirm.getByRole("button", { name: "Disconnect calendar" }).click();
  await expect.poll(() => calendarAccounts(page)).toEqual([]);
  expect((await mailAccounts(page)).map((a) => a.email)).toEqual([stack.email]);
  await expect(rows(page).first().getByTestId("connection-detail")).not.toContainText("Calendar");

  // Die ganze Anmeldung entfernen, dann von vorn: „Google Calendar“ zeigt das Gmail-Formular, Kalender vorgewählt.
  await manage("Remove");
  await page.getByRole("alertdialog").getByRole("button", { name: /Remove/ }).click();
  await expect(rows(page)).toHaveCount(0);
  await expect.poll(() => mailAccounts(page)).toEqual([]);
  await page.getByRole("button", { name: "Connect Google Calendar", exact: true }).click();
  const dialog = page.getByTestId("connection-dialog");
  const form = dialog.getByTestId("mail-google-form");
  await expect(form.getByTestId("google-calendar-with-gmail")).toContainText("One sign-in connects the mailbox and its calendars");
  await expect(form.getByRole("checkbox", { name: /Include Google Calendar/ })).toBeChecked();
  // Der Client steht am Server: kein Feld für ein Secret.
  await expect(form.locator('input[type="password"]')).toHaveCount(0);
  await sized(page, browserName, "add-new", dialog);
  await form.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByTestId("connections")).toContainText(`Connected ${stack.email} with Google Calendar.`);
  expect(consents).toHaveLength(1);
  expect(consents[0]).toEqual(expect.arrayContaining(["https://mail.google.com/", CALENDAR_SCOPE]));
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().getByTestId("connection-detail")).toContainText(`${stack.email} · Mail and Calendar`);
  expect(await calendarAccounts(page)).toMatchObject([{ user: stack.email, auth: "google" }]);
  await openCalendar(page);
  await expect(page.getByText("Weekly sync (moved by phone)").first()).toBeVisible({ timeout: 30_000 });
  await context.close();
});
