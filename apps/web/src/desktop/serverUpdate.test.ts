// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Server-Update aus der Mac-App: wann es angeboten wird, was es sagt, und dass es ein Schließen der App übersteht.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SERVER_UPDATE_KEY, serverRestarting, syncConcern, syncLabel, syncText } from "../shell/syncText.js";

const OLD = "a".repeat(40), NEW = "b".repeat(40);
const h = vi.hoisted(() => ({ calls: [] as [string, Record<string, string>][], answers: [] as unknown[], asked: [] as string[], shown: [] as string[], yes: true as boolean | Promise<boolean> }));
vi.mock("./localServer.js", () => ({ localServer: () => ({ serverUpdate: async (action: string, env: Record<string, string>) => {
  h.calls.push([action, env]);
  return h.answers.length > 1 ? h.answers.shift() : h.answers[0];
} }) }));
vi.mock("../desktop.js", () => ({ isTauri: () => true, isPageWindow: () => false, DESKTOP_PREVIEW: false }));
vi.mock("../shell/prompts.js", () => ({ askUser: async (t: string) => { h.asked.push(t); return h.yes; }, showMessage: async (t: string) => { h.shown.push(t); } }));
vi.mock("../shell/storage.js", () => ({ syncConfig: { get: () => ({ url: "https://server.example", token: "t" }) } }));

const server = (more: object = {}) => ({ layout: "source", commit: OLD, date: 1798700000, active: false, interrupted: false, step: "", boots: ["boot-1"], ...more });
const check = (more: object = {}) => ({ ok: true, configured: true, target: "t1", packages: "ok", relation: "older", app: "newer", offer: { commit: NEW, date: 1798880000, protocol: 3 }, server: server(), ...more });
const status = (more: object = {}) => ({ ok: true, configured: true, target: "t1", server: server(more) });
const finished = (state: string, outcome: string, commit: string, reason = "-") => status({ commit, last: { state, outcome, from: OLD, to: NEW, at: 1, reason } });
let boot: string | undefined;

const load = async () => { vi.resetModules(); return import("./serverUpdate.js"); };
beforeEach(() => {
  vi.useFakeTimers({ now: 1798900000000 });
  Object.assign(h, { calls: [], answers: [], asked: [], shown: [], yes: true });
  boot = "boot-1";
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => { if (!boot) throw new TypeError("offline"); return Response.json({ protocol: 3, boot }); }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("bietet einen neueren Stand mit alter und neuer Version an und startet genau diesen", async () => {
  const m = await load();
  h.answers = [check(), { ok: true, started: true }, status({ active: true, step: "build" }), finished("done", "updated", NEW)];
  expect(await m.offerServerUpdate(true)).toBe(true);
  expect(h.asked[0]).toContain("Dec 31, 2026 (aaaaaaa)");
  expect(h.asked[0]).toContain("Jan 2, 2027 (bbbbbbb)");
  expect(h.calls[1]).toEqual(["server-update-start", { BASED_UPDATE_COMMIT: NEW, BASED_UPDATE_FROM: OLD }]);
  expect(localStorage.getItem(SERVER_UPDATE_KEY)).toContain(NEW);
  await vi.advanceTimersByTimeAsync(3000);
  expect(m.serverUpdates.get()).toMatchObject({ phase: "running", step: "build" });
  // Der Neustart sieht nicht wie ein Fehler aus.
  const offline = { state: "offline", detail: "Failed to fetch" } as const;
  expect(serverRestarting(offline)).toBe(true);
  expect(syncLabel(offline)).toBe("Server updating");
  expect(syncConcern(offline)).toBe("Server updating");
  expect(syncText(offline)).toBe("Server updating · Your changes are sent when it’s back.");
  expect(syncLabel({ state: "error", detail: "HTTP 502 on sync/v2/info" })).toBe("Server updating");
  expect(syncLabel({ state: "error", detail: "HTTP 401 on sync/v2/info" })).toBe("Sync error");
  await vi.advanceTimersByTimeAsync(7000);
  expect(h.shown[0]).toContain("now runs the version from Jan 2, 2027 (bbbbbbb)");
  expect(localStorage.getItem(SERVER_UPDATE_KEY)).toBeNull();
  expect(syncLabel(offline)).toBe("Offline");
});

it("ohne Zustimmung geschieht nichts, und von selbst fragt es erst am nächsten Tag wieder", async () => {
  const m = await load();
  h.yes = false;
  h.answers = [check()];
  await m.offerServerUpdate(false);
  await m.offerServerUpdate(false);
  expect([h.asked.length, h.calls.every(([a]) => a === "server-update-check")]).toEqual([1, true]);
  vi.setSystemTime(Date.now() + 25 * 3600e3);
  await m.offerServerUpdate(false);
  expect(h.asked.length).toBe(2);
});

it("die stille Suche nennt den bekannten Stand, damit ohne Neues keine Verbindung entsteht", async () => {
  const m = await load();
  h.answers = [check({ relation: "current", server: server({ commit: NEW }) })];
  await m.offerServerUpdate(false);
  await m.offerServerUpdate(false);
  expect(h.calls.map(([, e]) => e.BASED_UPDATE_KNOWN)).toEqual(["", NEW]);
});

it.each([
  ["anderer Server", () => { boot = "other"; }, check()],
  ["App ohne Antwort vom Server", () => { boot = undefined; }, check()],
  ["eigener Bau", () => undefined, check({ relation: "unknown" })],
  ["aktuell", () => undefined, check({ relation: "current" })],
  ["App zu alt", () => undefined, check({ offer: { commit: NEW, date: 1, protocol: 99 } })],
  ["fertiges Image", () => undefined, check({ server: server({ layout: "package" }) })],
  ["nicht eingerichtet", () => undefined, { ok: true, configured: false }],
  ["kein Zugang", () => undefined, { ok: true, configured: true, target: "t1", problem: "denied" }],
])("kein Angebot: %s", async (name, prepare, answer) => {
  const m = await load();
  prepare();
  h.answers = [answer];
  // Scheitert die Prüfung selbst, gehört der Grund in die Antwort auf „Check for Updates…“.
  expect(await m.offerServerUpdate(true)).toEqual(name === "kein Zugang" ? expect.stringContaining("refused this Mac’s SSH key") : false);
  expect([h.asked, h.calls.length]).toEqual([[], 1]);
  expect(m.canUpdate(m.serverUpdates.get())).toBe(false);
});

it("ist der bekannte Server nach einem Abbruch weg, lässt er sich trotzdem wieder aktualisieren", async () => {
  const m = await load();
  h.answers = [check({ relation: "current" })];
  await m.serverUpdates.refresh();
  boot = undefined;
  h.answers = [check({ server: server({ interrupted: true }) })];
  await m.serverUpdates.refresh();
  expect(m.canUpdate(m.serverUpdates.get())).toBe(true);
  h.answers = [{ ...check({ server: server({ interrupted: true }) }), target: "anderes Ziel" }];
  await m.serverUpdates.refresh();
  expect(m.canUpdate(m.serverUpdates.get())).toBe(false);
});

it("nach dem Öffnen zeigt die App den wahren Stand eines laufenden Updates", async () => {
  localStorage.setItem(SERVER_UPDATE_KEY, `${Date.now()}|${OLD}|${NEW}`);
  const m = await load();
  h.answers = [status({ active: true, step: "restart" }), finished("failed", "returned", OLD)];
  m.resumeServerUpdate();
  await vi.advanceTimersByTimeAsync(100);
  expect(m.serverUpdates.get()).toMatchObject({ phase: "running", step: "restart" });
  await vi.advanceTimersByTimeAsync(7000);
  expect(h.shown).toEqual(["The new version didn’t start correctly, so your server went back to the version from before. Your data is unchanged."]);
});

it.each([
  ["build", finished("failed", "unchanged", OLD), "Your server kept running the old version."],
  ["space", finished("failed", "unchanged", OLD, "space"), "There isn’t enough free space on the server."],
  ["down", finished("failed", "down", OLD), "Your server needs attention."],
  ["interrupted", status({ interrupted: true }), "The update was interrupted."],
  ["nie gestartet", status(), "The update didn’t start."],
])("Ergebnis: %s", async (_name, answer, text) => {
  localStorage.setItem(SERVER_UPDATE_KEY, `${Date.now()}|${OLD}|${NEW}`);
  const m = await load();
  h.answers = [answer];
  m.resumeServerUpdate();
  await vi.advanceTimersByTimeAsync(100);
  expect(h.shown).toHaveLength(1);
  expect(h.shown[0]).toContain(text);
});

it("keine Verbindung ist kein Ergebnis: es fragt weiter, nach einer Stunde endet das Warten ohne Urteil", async () => {
  localStorage.setItem(SERVER_UPDATE_KEY, `${Date.now()}|${OLD}|${NEW}`);
  const m = await load();
  h.answers = [{ ok: true, configured: true, target: "t1", problem: "unreachable" }];
  m.resumeServerUpdate();
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect([m.serverUpdates.get().phase, h.shown]).toEqual(["running", []]);
  await vi.advanceTimersByTimeAsync(55 * 60_000);
  expect(h.shown[0]).toContain("couldn’t find out how the update ended");
  expect(m.serverUpdates.get().phase).toBe("idle");
});

it("ein woanders gestartetes Update wird gezeigt und verfolgt", async () => {
  const m = await load();
  h.answers = [check({ server: server({ active: true, step: "backup", last: { state: "running", outcome: "-", from: OLD, to: NEW, at: 1, reason: "-" } }) }), finished("done", "updated", NEW), check({ relation: "current", server: server({ commit: NEW }) })];
  await m.serverUpdates.refresh();
  await vi.advanceTimersByTimeAsync(100);
  expect(h.shown[0]).toContain("now runs the version from Jan 2, 2027");
});

it("lässt sich der Auftrag nicht übergeben, steht der Grund da und kein Update läuft", async () => {
  const m = await load();
  h.answers = [check(), { ok: false, problem: "package-invalid" }];
  await m.offerServerUpdate(true);
  await ticks();
  expect(h.shown[0]).toContain("couldn’t be verified");
  expect([m.serverUpdates.get().phase, localStorage.getItem(SERVER_UPDATE_KEY)]).toEqual(["idle", null]);
});

const START = { ok: true, started: true };
const hold = <T,>() => { let go!: (value: T) => void; const promise = new Promise<T>((r) => { go = r; }); return { promise, go }; };
const starts = () => h.calls.filter(([a]) => a === "server-update-start").length;
const ticks = () => vi.advanceTimersByTimeAsync(100);

it("während der Übertragung steht der Merker schon, und der Server gilt noch nicht als neu startend", async () => {
  const m = await load(), sent = hold<object>();
  h.answers = [check(), sent.promise, status({ active: true, step: "backup" })];
  await m.offerServerUpdate(true);
  await ticks();
  expect(m.serverUpdates.get().phase).toBe("starting");
  expect(localStorage.getItem(SERVER_UPDATE_KEY)).toContain(NEW);
  expect(serverRestarting({ state: "offline" })).toBe(false);
  const { readyToRestart } = await import("./preUpdate.js");
  expect(await readyToRestart()).toContain("being sent to your server");
  sent.go(START);
  await ticks();
  expect([await readyToRestart(), serverRestarting({ state: "offline" })]).toEqual([true, true]);
});

it("neu geladen während der Übertragung: erst weiter „sending“, und kam nichts an, sagt die App es", async () => {
  localStorage.setItem(SERVER_UPDATE_KEY, `${Date.now()}|${OLD}|${NEW}|0|sending|7`);
  const m = await load(), old = { state: "failed", outcome: "returned", from: OLD, to: NEW, at: 7, reason: "-" };
  h.answers = [{ ...status({ last: old }), sending: true }, status({ last: old })];
  m.resumeServerUpdate();
  await ticks();
  expect([m.serverUpdates.get().phase, h.shown]).toEqual(["starting", []]);
  await vi.advanceTimersByTimeAsync(13_000);
  expect(h.shown).toEqual([expect.stringContaining("wasn’t sent completely, so nothing changed")]);
  expect([m.serverUpdates.get().phase, localStorage.getItem(SERVER_UPDATE_KEY)]).toEqual(["idle", null]);
});

it("Install and Restart wartet nur, solange wirklich übertragen wird, nicht wegen eines alten Merkers", async () => {
  localStorage.setItem(SERVER_UPDATE_KEY, `${Date.now()}|${OLD}|${NEW}|0|sending|0`);
  const m = await load(), { readyToRestart } = await import("./preUpdate.js");
  const silent = { ok: true, configured: true, target: "t1", problem: "unreachable" };
  h.answers = [{ ...silent, sending: true }, silent, { ...silent, problem: "denied" }];
  m.resumeServerUpdate();
  await ticks();
  expect(await readyToRestart()).toContain("being sent to your server");
  await vi.advanceTimersByTimeAsync(6000);
  expect([await readyToRestart(), h.shown]).toEqual([true, []]);
  await vi.advanceTimersByTimeAsync(6000);
  expect(await readyToRestart()).toBe(true);
});

it("neu geöffnet, während der Server das Paket noch prüft: erst die zweite Antwort entscheidet", async () => {
  localStorage.setItem(SERVER_UPDATE_KEY, `${Date.now()}|${OLD}|${NEW}|0|sending|0`);
  const m = await load();
  h.answers = [status(), status({ active: true, step: "start" })];
  m.resumeServerUpdate();
  await ticks();
  expect([m.serverUpdates.get().phase, h.shown]).toEqual(["starting", []]);
  await vi.advanceTimersByTimeAsync(6000);
  expect([m.serverUpdates.get().phase, m.serverUpdates.get().step, h.shown]).toEqual(["running", "start", []]);
});

it("neu geladen, und die Übergabe hat noch geklappt: das Ergebnis zählt", async () => {
  localStorage.setItem(SERVER_UPDATE_KEY, `${Date.now()}|${OLD}|${NEW}|1798880000|sending|0`);
  const m = await load();
  h.answers = [finished("done", "updated", NEW)];
  m.resumeServerUpdate();
  await ticks();
  expect(h.shown).toEqual([expect.stringContaining("now runs the version from Jan 2, 2027")]);
});

it("höchstens eine Rückfrage: Doppelklick, stille Suche und Menü bei offener Rückfrage", async () => {
  const m = await load(), answer = hold<boolean>();
  h.yes = answer.promise;
  h.answers = [check()];
  await m.serverUpdates.refresh();
  const first = m.askAndUpdate();
  await m.askAndUpdate();
  expect(await m.offerServerUpdate(false)).toBe(true);
  expect(await m.offerServerUpdate(true)).toBe(true);
  expect(h.asked).toHaveLength(1);
  h.answers = [START, status({ active: true, step: "build" })];
  answer.go(true);
  await first;
  await ticks();
  expect([starts(), m.serverUpdates.get().phase, h.shown]).toEqual([1, "running", []]);
});

it("eine Suche, die während der Rückfrage oder Übertragung endet, überschreibt nichts und fragt nicht noch einmal", async () => {
  const m = await load(), answer = hold<boolean>(), search = hold<object>(), sent = hold<object>();
  h.answers = [check()];
  await m.serverUpdates.refresh();
  h.yes = answer.promise;
  const first = m.askAndUpdate();
  h.answers = [search.promise, sent.promise, status({ active: true, step: "build" })];
  const again = m.serverUpdates.refresh();
  answer.go(true);
  await first;
  await ticks();
  expect(m.serverUpdates.get().phase).toBe("starting");
  search.go(check());
  await again;
  expect([m.serverUpdates.get().phase, h.asked.length]).toEqual(["starting", 1]);
  sent.go(START);
  await ticks();
  expect([m.serverUpdates.get().phase, starts()]).toEqual(["running", 1]);
});

it("hat sich das Angebot während der Rückfrage geändert, startet nichts Unbestätigtes", async () => {
  const m = await load(), answer = hold<boolean>();
  h.answers = [check()];
  await m.serverUpdates.refresh();
  h.yes = answer.promise;
  const first = m.askAndUpdate();
  h.answers = [check({ offer: { commit: "c".repeat(40), date: 1798890000, protocol: 3 } })];
  await m.serverUpdates.refresh();
  answer.go(true);
  await first;
  expect([starts(), h.shown]).toEqual([0, [expect.stringContaining("changed in the meantime")]]);
});

it("meldet der Server „busy“, weil dort schon eines läuft, zeigt die App dessen Fortschritt", async () => {
  const m = await load(), running = { state: "running", outcome: "-", from: OLD, to: NEW, at: 1, reason: "-" };
  h.answers = [check(), { ok: false, problem: "busy" }, check({ server: server({ active: true, step: "build", last: running }) }), status({ active: true, step: "build", last: running })];
  await m.offerServerUpdate(true);
  await ticks();
  expect([m.serverUpdates.get().phase, m.serverUpdates.get().step, h.shown]).toEqual(["running", "build", []]);
});

it("das Ergebnis kommt erst nach dem Abgleich; danach laden die anderen Teile neu", async () => {
  localStorage.setItem(SERVER_UPDATE_KEY, `${Date.now()}|${OLD}|${NEW}|0|restart|0`);
  const m = await load(), { setSyncAgain } = await import("./preUpdate.js");
  const answers = [false, true];
  setSyncAgain(async () => answers.shift()!);
  h.answers = [finished("done", "updated", NEW)];
  m.resumeServerUpdate();
  await ticks();
  expect([m.serverUpdates.get().step, m.serverUpdates.get().finished, h.shown]).toEqual(["clean", 0, []]);
  expect(serverRestarting({ state: "offline" })).toBe(true);
  await vi.advanceTimersByTimeAsync(1100);
  expect([m.serverUpdates.get().finished, h.shown.length, localStorage.getItem(SERVER_UPDATE_KEY)]).toEqual([1, 1, null]);
});

it("antwortet auch der Abgleich nicht, kommt das Ergebnis nach einer halben Minute trotzdem", async () => {
  localStorage.setItem(SERVER_UPDATE_KEY, `${Date.now()}|${OLD}|${NEW}|0|restart|0`);
  const m = await load(), { setSyncAgain } = await import("./preUpdate.js");
  setSyncAgain(() => new Promise<boolean>(() => undefined));
  h.answers = [finished("done", "updated", NEW)];
  m.resumeServerUpdate();
  await vi.advanceTimersByTimeAsync(31_000);
  expect(h.shown).toHaveLength(1);
});

it("nach dem Öffnen steht der letzte Schritt da, ohne Antwort „Waiting for the server“", async () => {
  localStorage.setItem(SERVER_UPDATE_KEY, `${Date.now()}|${OLD}|${NEW}|0|restart|0`);
  const m = await load(), late = hold<object>();
  h.answers = [late.promise];
  m.resumeServerUpdate();
  expect(m.serverUpdates.get().step).toBe("restart");
  late.go({ ok: true, configured: true, target: "t1", problem: "unreachable" });
  await ticks();
  expect(m.serverUpdates.get()).toMatchObject({ phase: "running", step: "wait" });
});

it("nach einem Abbruch sagen Zeile und Rückfrage, dass zuerst der alte Stand zurückkommt", async () => {
  const m = await load(), { checkText } = await import("./serverUpdateText.js");
  h.yes = false;
  h.answers = [check({ server: server({ interrupted: true }) })];
  await m.offerServerUpdate(true);
  expect(h.asked[0]).toContain("Based first puts back the version from Dec 31, 2026 (aaaaaaa)");
  expect(checkText(m.serverUpdates.get())).toMatchObject({ problem: "Interrupted", text: expect.stringContaining("first puts back") });
  h.answers = [check({ server: server({ last: { state: "failed", outcome: "down", from: OLD, to: NEW, at: 1, reason: "-" } }) })];
  await m.offerServerUpdate(true);
  expect(h.asked[1]).toContain("Neither version started");
  expect(checkText(m.serverUpdates.get())).toMatchObject({ problem: "Needs attention", text: expect.stringContaining("Neither version started") });
});

it("hilft nur eine neuere App, führt die Zeile dorthin", async () => {
  const m = await load(), { needsApp } = await import("./serverUpdateText.js");
  for (const [answer, needed] of [[check({ offer: { commit: NEW, date: 1, protocol: 99 } }), true], [check({ relation: "current", app: "older" }), true], [check(), false]] as const) {
    h.answers = [answer];
    await m.serverUpdates.refresh();
    expect(needsApp(m.serverUpdates.get())).toBe(needed);
  }
});

it("der Mac merkt sich, dass es für diesen Server ein Ziel gibt, und vergisst es wieder", async () => {
  const m = await load();
  expect(m.setUp()).toBe(false);
  h.answers = [check()];
  await m.serverUpdates.refresh();
  expect(m.setUp()).toBe(true);
  h.answers = [{ ok: true, configured: false }];
  await m.serverUpdates.refresh();
  expect(m.setUp()).toBe(false);
});

it("läuft gerade die stille Suche ohne Neues, holt die Zeile den ganzen Stand nach", async () => {
  const m = await load(), silent = hold<object>();
  h.answers = [silent.promise, check({ relation: "current" })];
  const first = m.offerServerUpdate(false), row = m.serverUpdates.refresh();
  silent.go({ ok: true, configured: true, unchanged: true });
  await Promise.all([first, row]);
  expect(m.serverUpdates.get().check?.relation).toBe("current");
});

it.each([["not-writable", "can’t be written to"], ["not-started", "couldn’t start the update"], ["space", "free space"]])("Start abgelehnt (%s): der Grund steht da", async (problem, text) => {
  const m = await load();
  h.answers = [check(), { ok: false, problem }];
  await m.offerServerUpdate(true);
  await ticks();
  expect(h.shown).toEqual([expect.stringContaining(text)]);
});
