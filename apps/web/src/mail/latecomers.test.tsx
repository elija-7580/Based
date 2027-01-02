// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Mail: was spät antwortet, trifft nur sein eigenes Ziel, und nichts Eingegebenes geht dabei still verloren (Astra, 07).
import type { CalendarEvent } from "@based/brain/calendar";
import type { MailAccount, MailApi, MailInvite, MailMessage } from "@based/brain/mail";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { calendarStore } from "../calendar/store.js";
import { mountView } from "../test/dom.js";
import { AccountForm } from "./AccountForm.js";
import { Composer } from "./Composer.js";
import type { KeptDraft } from "./draftKeeper.js";
import { around, InviteNote } from "./Invite.js";
import { MailScreen } from "./MailScreen.js";
import { openForm } from "./MailSidebar.js";
import { FormDrafts } from "@based/ui/astryx";
import { useDraftOwner } from "../shell/draftGuard.js";
import { Redirect } from "./MessageExtras.js";
import { ReplyReviewDialog } from "./ReplyReview.js";
import { pasteRich } from "./RichBody.js";
import { RICH_IMAGES_CHARS, richToText, sanitizeRich } from "./richText.js";
import { SignatureDialog } from "./Signature.js";
import { MailStore, NEW_DRAFT } from "./store.js";

const server = { host: "h", port: 1, secure: true };
const account = (id: string, more: Partial<MailAccount> = {}): MailAccount => ({ id, name: id, email: `${id}@me.example`, user: id, imap: server, smtp: server, state: "connected", unread: 0, reminders: 0, ...more });
const msg = (id: string, more: Partial<MailMessage> = {}): MailMessage => ({ id, accountId: "a", folder: "INBOX", threadId: "t" + id, from: { address: `${id}@x.example` }, to: [{ address: "a@me.example" }], cc: [], bcc: [], replyTo: [],
  subject: "Subject " + id, snippet: "", date: Date.now() - 60_000 * Number(/\d+/.exec(id)?.[0] ?? 0), unread: false, flagged: false, answered: false, hasAttachments: false, text: "Hello", remoteImages: false, attachments: [], ...more });
const thread = (messages: MailMessage[]) => ({ id: messages[0]!.threadId, accountId: messages[0]!.accountId, subject: messages[0]!.subject, participants: messages.map((m) => m.from), snippet: "", date: messages[0]!.date, count: messages.length, unread: false, flagged: false, hasAttachments: false, messageIds: messages.map((m) => m.id) });

/** Eine Antwort, die der Test selbst auslöst. */
function later<T = void>() {
  let give!: (v: T) => void, fail!: (e: Error) => void;
  const wait = new Promise<T>((resolve, reject) => { give = resolve; fail = reject; });
  return { wait, give, fail };
}
const settled = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };

let store: MailStore, view: ReturnType<typeof mountView> | undefined;
async function ready(api: Partial<MailApi> = {}, { accounts = [account("a")], threads = [[msg("m1")], [msg("m2")], [msg("m3")]], kept = {} as Record<string, KeptDraft> } = {}) {
  store = new MailStore({ drafts: { load: async () => kept, put: async () => undefined }, api: {
    accounts: async () => accounts, folders: async () => ["inbox", "drafts", "sent", "archive", "trash"].map((role) => ({ accountId: "a", path: role === "inbox" ? "INBOX" : role, name: role, role, unread: 0, total: 0 })),
    threads: async () => ({ threads: threads.map(thread), more: false }), thread: async (id: string) => { const ms = threads.find((t) => t[0]!.threadId === id)!; return { ...thread(ms), messages: ms }; },
    mark: async () => undefined, senders: async () => [], setFlags: async () => undefined, move: async () => undefined, correspondents: async () => [], wait: () => new Promise(() => undefined), ...api,
  } as unknown as MailApi });
  await store.init();
  return store;
}
let width = 1200;
const watching = new Set<(entries: never[]) => void>();
const resize = (to: number) => { width = to; flushSync(() => watching.forEach((f) => f([]))); };
beforeEach(() => {
  width = 1200;
  vi.stubGlobal("ResizeObserver", class { constructor(private readonly f: (entries: never[]) => void) {} observe() { watching.add(this.f); } unobserve() {} disconnect() { watching.delete(this.f); } });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  Object.defineProperty(document, "queryCommandState", { value: () => false, configurable: true });
  document.execCommand = vi.fn(() => true);
});
afterEach(() => { view?.close(); view = undefined; store?.dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const press = (key: string, more: KeyboardEventInit = {}, at: Element = document.body) => flushSync(() => { at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); });
const toast = () => store.getState().toast?.text;
async function screen() {
  view = mountView(<MailScreen onNavigate={() => undefined} store={store} />);
  await vi.waitFor(() => expect(document.querySelectorAll("[data-testid=mail-row]").length).toBeGreaterThan(0));
}

it("002: der Hinweis „Not sent“ gehört zum gewählten Konto, unter allen nennt er den Absender", async () => {
  const entry = (id: string, accountId: string) => ({ id, accountId, state: "failed", subject: "Plan", first: "k@x.example", recipients: 1, reason: "", zone: "UTC", at: 0, files: 0 });
  const retried: string[] = [], attention = { delivery: { pending: 0, attention: 1 } };
  await ready({ delivery: { list: async () => [entry("db", "b"), entry("da", "a")], retry: async (id: string) => { retried.push(id); } } as never }, { accounts: [account("a", attention), account("b", attention)] });
  await screen();
  const note = () => document.querySelector("[data-testid=mail-delivery-issue]")!;
  await vi.waitFor(() => expect(note().textContent).toContain("from b@me.example"));
  flushSync(() => store.select({ accountId: "a" }));
  await vi.waitFor(() => expect(note().textContent).not.toContain("from "));
  flushSync(() => [...note().querySelectorAll("button")].find((b) => b.textContent === "Retry")!.click());
  expect(retried).toEqual(["da"]);
});

it("003, 025: die Auswahl gilt nur, solange sie zu sehen ist, und Einzelbefehle treffen nie die verdeckte Mail", async () => {
  const mark = vi.fn(async () => undefined);
  await ready({ mark: mark as never });
  await screen();
  await store.open("tm1"); await settled();
  flushSync(() => { store.togglePick("tm2"); store.togglePick("tm3"); });
  for (const key of ["m", "p", "r", "f"]) {
    store.dismissToast();
    press(key); await settled();
    expect(toast(), key).toMatch(/single conversation/);
  }
  expect(mark).not.toHaveBeenCalled();
  expect(store.getState().composing).toBeUndefined();
  // Zu schmal für beides: die Lesefläche zeigt wieder tm1, also wirkt auch die Taste auf tm1.
  resize(600); await settled();
  expect(store.getState()).toMatchObject({ openId: "tm1" });
  expect(store.getState().picked).toBeUndefined();
});

it("004: R, dann F, während die Mail lädt: die Weiterleitung bleibt; R, dann C ebenso", async () => {
  const waits: ReturnType<typeof later<void>>[] = [];
  await ready();
  const real = store["api" as never] as MailApi, thread = real.thread.bind(real);
  real.thread = async (id, o) => { const l = later<void>(); waits.push(l); await l.wait; return thread(id, o); };
  await screen();
  flushSync(() => store.setCursor("tm1"));
  press("r"); press("f");
  waits[1]!.give(); await settled();
  expect(store.getState().drafts.tm1?.mode).toBe("forward");
  waits[0]!.give(); await settled();
  expect(store.getState().drafts.tm1?.mode).toBe("forward");
  flushSync(() => store.close());
  flushSync(() => store.setCursor("tm2"));
  press("r"); flushSync(() => store.compose("new"));
  waits[2]!.give(); await settled();
  expect(store.getState().composing).toBe(NEW_DRAFT);
  expect(store.getState().drafts.tm2).toBeUndefined();
});

it("005, 007: Sichern verwirft keinen angefangenen Empfänger und wartet auf ein Bild, das noch umgerechnet wird", async () => {
  const saveDraft = vi.fn(async () => undefined);
  await ready({ saveDraft });
  store.compose("new");
  store.updateDraft(NEW_DRAFT, { to: "ann@x.example", cc: "tim", text: "Hi" });
  view = mountView(<Composer draftKey={NEW_DRAFT} store={store} onClose={() => undefined} />);
  view.press("Save draft"); await settled();
  expect(saveDraft).not.toHaveBeenCalled();
  expect(view.host.textContent).toContain("Not an email address: tim");
  const input = { accountId: "a", to: [{ address: "ann@x.example" }], subject: "", text: "Hi" };
  expect(await store.saveDraft(NEW_DRAFT, input)).toBe(false);
  expect(store.getState().drafts[NEW_DRAFT]?.cc).toBe("tim");
  store.updateDraft(NEW_DRAFT, { cc: "" });
  const ready1 = store.addImage(store.getState().drafts[NEW_DRAFT]!.uid);
  for (const way of [store.saveDraft(NEW_DRAFT, input), store.send(NEW_DRAFT, input)]) expect(await way).toBe(false);
  expect(store.getState().sendError).toMatch(/image is still being added/);
  ready1(); ready1();
  // Ohne Empfänger sichern bleibt möglich.
  store.updateDraft(NEW_DRAFT, { to: "" });
  await vi.waitFor(() => expect(view!.maybeButton("Save draft")!.disabled).toBe(false));
  view.press("Save draft");
  await vi.waitFor(() => expect(saveDraft).toHaveBeenCalledOnce());
});

it("006: ist nicht zu klären, wem die Entwürfe gehören, steht das da, und Based fragt von selbst wieder", async () => {
  vi.useFakeTimers();
  try {
    const known: { scope?: string } = {};
    const put = vi.fn(async () => undefined);
    store = new MailStore({ scope: async () => known.scope, drafts: { load: async () => ({}), put }, api: { accounts: async () => [account("a")], folders: async () => [], threads: async () => ({ threads: [], more: false }), wait: () => new Promise(() => undefined) } as unknown as MailApi });
    await store.init();
    store.compose("new");
    store.updateDraft(NEW_DRAFT, { text: "Do not lose me" });
    expect(toast()).toMatch(/can’t be kept on this device/);
    known.scope = "s";
    await vi.advanceTimersByTimeAsync(3000);
    expect(put).toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it("008, 009: Eingefügtes steht im Entwurf, wie man es sieht: kein Bild zu viel, keine verklebten Zahlen", () => {
  const img = (n: number) => `<img src="data:image/png;base64,${"A".repeat(n)}">`, quarter = Math.floor(RICH_IMAGES_CHARS / 4 / 4) * 4 - 40;
  const full = [1, 2, 3, 4].map(() => img(quarter)).join("");
  expect(sanitizeRich(full).match(/<img/g)).toHaveLength(4);
  const fifth = pasteRich(full, `<p>Note</p>${img(quarter)}`);
  expect(fifth).toEqual({ html: "<p>Note</p>", problem: expect.stringContaining("too large together") });
  expect(pasteRich("", `x${img(400)}`)).toEqual({ html: expect.stringMatching(/^x<img src="data:image\/png;base64,A{400}"[^>]*>$/) });
  const table = `<table>\n <tbody>\n  <tr>\n <td>12</td>\n <td><p>34</p></td></tr>\n<tr><th>56</th><td>78</td></tr></tbody></table>`, clean = sanitizeRich(table);
  expect(richToText(clean)).toBe("12\t34\n56\t78");
  expect(sanitizeRich(clean)).toBe(clean);
});

it("010, 033: ein spätes Speichern schließt nicht das Formular eines anderen Kontos und meldet, was geändert wurde", async () => {
  const save = later<MailAccount>();
  const a = account("a", { signature: { text: "Ann" } }), b = account("b");
  await ready({ updateAccount: async () => save.wait }, { accounts: [a, b] });
  openForm(store, { signatureDialog: "a" });
  view = mountView(<FormDrafts.Provider value={useDraftOwner}><SignatureDialog store={store} /></FormDrafts.Provider>);
  view.type("Signature", "Ann K.");
  // Ungesichertes: der Wechsel fragt erst.
  openForm(store, { signatureDialog: "b" }); await settled();
  expect(store.getState().signatureDialog).toBe("a");
  view.press(/^Save/);
  flushSync(() => store.showSignatureDialog("b"));
  save.give({ ...a, signature: { text: "Ann K." } });
  await vi.waitFor(() => expect(toast()).toBe("Signature saved"));
  expect(store.getState().signatureDialog).toBe("b");
});

it("011, 022: eine freigegebene Antwort bleibt gesperrt und ihr Fehler sichtbar, auch nach einem Wechsel des Kontos", async () => {
  const send = later(), sendReviewed = vi.fn(async () => send.wait);
  const row = { messageId: "m1", subject: "Hi", text: "Suggested", source: "Q", date: 0, from: { address: "k@x.example" }, to: { address: "k@x.example" } };
  await ready({ reviewBatch: async () => ({ rows: [row], more: false }), sendReviewed, dismissReply: async () => undefined } as never, { accounts: [account("a", { signature: { text: "Ann" } })] });
  const open = <ReplyReviewDialog store={store} initialAccount="a" onClose={() => undefined} />;
  store.reviewSlots.set("m1", "none");
  view = mountView(open);
  await vi.waitFor(() => expect(document.querySelector("textarea")?.value).toBe("Suggested"));
  expect(document.body.textContent).toContain("No signature");
  expect(document.querySelector(".mail-signature-text")).toBeNull();
  const going = store.finishReview("m1", { text: "Suggested", signature: "none" });
  view.render(null); view.render(open);
  await vi.waitFor(() => expect(document.querySelector("textarea")?.getAttribute("aria-disabled")).toBe("true"));
  expect(await store.finishReview("m1", { text: "Suggested", signature: "none" })).toBe(false);
  store.reviewEdits.set("m1", "Newer words");
  send.fail(new Error("Timeout.")); await going;
  await vi.waitFor(() => expect(document.body.textContent).toContain("Check Sent before trying again."));
  expect(sendReviewed).toHaveBeenCalledOnce();
  expect(store.reviewEdits.get("m1")).toBe("Newer words");
});

it("der Zähler der Antwort erscheint erst, wenn der Platz knapp wird; länger als erlaubt wird sie nie", async () => {
  const row = { messageId: "m1", subject: "Hi", text: "Suggested", source: "Q", date: 0, from: { address: "k@x.example" }, to: { address: "k@x.example" } };
  await ready({ reviewBatch: async () => ({ rows: [row], more: false }) } as never, { accounts: [account("a")] });
  view = mountView(<ReplyReviewDialog store={store} initialAccount="a" onClose={() => undefined} />);
  await vi.waitFor(() => expect(document.querySelector("textarea")?.value).toBe("Suggested"));
  expect(document.body.textContent).not.toContain("/8000");
  const area = document.querySelector("textarea")!;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "x".repeat(9000));
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(store.reviewEdits.get("m1")).toHaveLength(8000);
  await vi.waitFor(() => expect(document.body.textContent?.replaceAll(/[,\s]/g, "")).toContain("8000/8000"));
});

const start = Date.now() + 86_400_000;
const invite = (o: Partial<MailInvite> = {}): MailInvite => ({ method: "request", uid: "u", title: "Jour fixe", startMs: start, endMs: start + 3_600_000, allDay: false, people: [], canAnswer: true, ...o });
const event = (o: Partial<CalendarEvent> = {}): CalendarEvent => ({ id: "e", title: "Jour fixe", startMs: start, endMs: start + 3_600_000, allDay: false, ...o });
async function invited(api: Partial<MailApi>, between: () => Promise<CalendarEvent[]>, agents = vi.fn(async (o: { op: string }): Promise<unknown> => (o.op === "calendarChange" ? "new1" : event({ id: "workspace:new1" })))) {
  vi.spyOn(calendarStore(), "eventsBetween").mockImplementation(between);
  const m = msg("m1", { invite: invite() }), answerInvite = vi.fn(async (_: string, answer: string) => ({ ...invite(), answer }));
  await ready({ answerInvite, ...api } as never, { threads: [[m]] });
  await store.open("tm1");
  const Note = () => <InviteNote m={store.getState().open!.messages[0]!} store={store} client={{ agents } as never} />;
  view = mountView(<Note />);
  const redraw = () => view!.render(<Note />);
  store.subscribe(redraw);
  const made = () => agents.mock.calls.filter(([o]) => o.op === "calendarChange").length;
  return { answerInvite, made, again: () => { view!.render(null); redraw(); } };
}

it("012: „Accept“ geht je Einladung einmal hinaus, auch wenn die Nachricht dazwischen zuklappt", async () => {
  const answer = later<MailInvite>(), answerInvite = vi.fn(async () => answer.wait);
  const t = await invited({ answerInvite } as never, async () => []);
  view!.press("Accept");
  t.again();
  expect(view!.maybeButton("Accept")!.disabled).toBe(true);
  await store.withInvite("m1", async () => { throw new Error("second"); });
  answer.give({ ...invite(), answer: "accepted" });
  await vi.waitFor(() => expect(t.made()).toBe(1));
  expect(answerInvite).toHaveBeenCalledOnce();
});

it("013: vor dem Eintragen wird der Kalender abgewartet; was schon dort steht, kommt nicht doppelt", async () => {
  const calendar = later<CalendarEvent[]>();
  const t = await invited({ linkInvite: async () => invite() } as never, () => calendar.wait);
  view!.press("Accept"); await settled();
  expect(t.made()).toBe(0);
  calendar.give([event({ calendar: "Work" })]); await settled();
  expect(t.answerInvite).toHaveBeenCalledOnce();
  expect(t.made()).toBe(0);
});

it("014: scheitert nur die Verbindung, steht der Teilerfolg da, und „Try again“ legt keinen zweiten Termin an", async () => {
  const linkInvite = vi.fn<(id: string, e: string | null) => Promise<MailInvite>>().mockRejectedValueOnce(new Error("Busy.")).mockResolvedValue({ ...invite(), eventId: "workspace:new1", answer: "accepted" });
  const t = await invited({ linkInvite } as never, async () => []);
  view!.press("Accept");
  await vi.waitFor(() => expect(toast()).toBe("Your answer was sent. The event was added to your calendar, but this invitation could not be updated. Busy."));
  await vi.waitFor(() => expect(view!.maybeButton("Try again")?.disabled).toBe(false));
  view!.press("Try again");
  await vi.waitFor(() => expect(linkInvite).toHaveBeenCalledTimes(2));
  expect(linkInvite.mock.calls.map((c) => c[1])).toEqual(["workspace:new1", "workspace:new1"]);
  expect(t.made()).toBe(1);
});

it("023, 024: die Spanne der Einladung zählt, und gleicher Name mit gleichem Beginn ist noch nicht derselbe Termin", () => {
  const short = invite({ endMs: start + 5 * 60_000 }), soon = event({ title: "Dentist", startMs: start + 10 * 60_000 });
  expect(around(short, [soon])).toEqual({});
  expect(around(invite({ endMs: start }), [soon]).clash).toBe(soon);
  const other = event({ location: "Room 2", endMs: start + 7_200_000 });
  expect(around(invite({ location: "Room 1" }), [other])).toEqual({ alike: other, clash: other });
  const same = event({ location: "Room 1" });
  expect(around(invite({ location: "Room 1" }), [same])).toEqual({ twin: same });
});

it("024: einen ähnlichen Termin legt „Accept“ nicht von selbst an, „Add to calendar“ schon", async () => {
  const t = await invited({ linkInvite: async () => ({ ...invite(), eventId: "workspace:new1" }) } as never, async () => [event({ endMs: start + 7_200_000 })]);
  await vi.waitFor(() => expect(view!.host.textContent).toContain("Another “Jour fixe” starts at the same time."));
  view!.press("Accept");
  await vi.waitFor(() => expect(view!.maybeButton("Add to calendar")?.disabled).toBe(false));
  expect(t.made()).toBe(0);
  view!.press("Add to calendar");
  await vi.waitFor(() => expect(t.made()).toBe(1));
});

it("016: der Erfolg einer Weiterreichung schließt nur ihr eigenes Formular", async () => {
  const sent = later(), close = vi.fn();
  await ready({ redirect: async () => sent.wait });
  view = mountView(<Redirect key="a" m={msg("m1")} store={store} onClose={close} />);
  view.type("Redirect to", "a@x.example");
  view.press("Redirect");
  view.render(<Redirect key="b" m={msg("m2")} store={store} onClose={close} />);
  view.type("Redirect to", "b@x.example");
  sent.give(); await settled();
  expect(close).not.toHaveBeenCalled();
  expect(view.host.textContent + view.field("Redirect to").value).toContain("b@x.example");
});

it("018: jeder von mehreren Entwürfen einer Unterhaltung lässt sich weiterschreiben", async () => {
  const d = (id: string, text: string) => msg(id, { threadId: "tm1", folder: "drafts", from: { address: "a@me.example" }, to: [{ address: `to-${id}@x.example` }], text });
  await ready({}, { threads: [[msg("m1"), d("d1", "First"), d("d2", "Second")]] });
  await screen();
  await store.open("tm1"); await settled();
  await vi.waitFor(() => expect(document.querySelectorAll("[data-testid=mail-message]")).toHaveLength(3));
  flushSync(() => document.querySelectorAll<HTMLElement>("[data-testid=mail-message]")[1]!.click());
  view!.press("Continue this draft");
  expect(store.getState().drafts[NEW_DRAFT]).toMatchObject({ text: "First", savedAs: "d1", to: "to-d1@x.example" });
});

it("030: wer während des Ladens in die Suche geht, behält dort den Fokus", async () => {
  await ready();
  await screen();
  const list = later(), api = store["api" as never] as MailApi, real = api.threads.bind(api);
  api.threads = async (q, o) => { await list.wait; return real(q, o); };
  flushSync(() => store.select({ view: "archive" }));
  press("j");
  const search = document.querySelector<HTMLInputElement>(".mail-search input")!;
  flushSync(() => search.focus());
  list.give(); await settled();
  await vi.waitFor(() => expect(document.querySelectorAll("[data-testid=mail-row]")).toHaveLength(3));
  await new Promise((r) => setTimeout(r, 50));
  expect(document.activeElement).toBe(search);
});

it("031: Esc auf „Apply“ schließt nur die Linkzeile, nicht die Antwort", async () => {
  await ready();
  await screen();
  await store.open("tm1"); await settled();
  flushSync(() => { store.compose("reply"); store.updateDraft("tm1", { html: "<div>Hi</div>", quoted: "", text: "Hi" }); });
  const link = () => document.querySelector<HTMLButtonElement>('[data-testid="mail-format-link"], [data-testid="mail-format-link"] button')!;
  await vi.waitFor(() => expect(link()).not.toBeNull());
  flushSync(() => link().click());
  const row = document.querySelector("[data-testid=mail-format-link-row]")!, apply = [...row.querySelectorAll("button")].at(-1)!;
  press("e", {}, apply);
  expect(store.getState().openId).toBe("tm1");
  press("Escape", {}, apply);
  expect(document.querySelector("[data-testid=mail-format-link-row]")).toBeNull();
  expect(store.getState().composing).toBe("tm1");
});

it("032: die Kalenderzusage steht nur da, wenn der Kalender auch mitkommt", () => {
  view = mountView(<AccountForm onDone={() => undefined} />);
  view.type("Email address", "me@icloud.com");
  view.press("Continue");
  expect(view.host.textContent).toContain("This also connects your");
  view.type("Your name", "Ann");
  expect(view.host.textContent).not.toContain("This also connects your");
});
