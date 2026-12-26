// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Anderer Server, andere Anmeldung: nichts Eingetipptes, kein Geheimnis und kein alter Versuch geht mit.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useCompanySignIn } from "../../components/CompanySignIn.js";
import { mountView } from "../../test/dom.js";
import { MemberAccount } from "./MemberAccount.js";
import { settingsRegistry, type SettingsSectionProps } from "./registry.js";
import { useSignInSecurity } from "./SignInSecurity.js";
import { registerBuiltinSettings } from "./sections.js";

const net = vi.hoisted(() => ({ start: vi.fn(), confirm: vi.fn(), finish: vi.fn() }));
vi.mock("../../shell/account.js", async (real) => ({ ...await real<object>(), accountConfigured: async () => true }));
vi.mock("../../shell/members.js", async (real) => ({ ...await real<object>(), memberSelf: async (s: { url: string }) => ({ login: s.url.includes("a.") ? "a@demo.example" : "b@demo.example", role: "member" }) }));
vi.mock("../../shell/twoFactor.js", async (real) => ({ ...await real<object>(), twoFactorState: async () => ({ available: true, enabled: false }), startTwoFactor: net.start, confirmTwoFactor: net.confirm }));
vi.mock("../../shell/companySignIn.js", async (real) => ({ ...await real<object>(), companySelf: async () => undefined,
  companyLabel: async () => "Demo SSO", startCompanySignIn: async () => ({ ticket: "t", state: "s", url: "https://idp.example", returns: false }),
  reserveCompanyWindow: () => undefined, showCompanyPage: async () => undefined, finishCompanySignIn: net.finish }));

registerBuiltinSettings();
const proto = HTMLDialogElement.prototype;
const { showModal, close } = proto;
let view: ReturnType<typeof mountView>;
beforeEach(() => {
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { view.close(); vi.unstubAllGlobals(); vi.clearAllMocks(); Object.assign(proto, { showModal, close }); });
const A = { url: "https://a.example", token: "synthetic-a" }, B = { url: "https://b.example", token: "synthetic-b" };
const section = (name: string) => ["sync", "sync-advanced"].flatMap((page) => settingsRegistry.sectionsFor(page)).map((s) => s.component).find((c) => c.name === name)!;
const settle = () => new Promise((r) => setTimeout(r, 20));

test("Mitglied: der offene Passwort-Dialog von A verschwindet mit dem Wechsel zu B", async () => {
  view = mountView(<MemberAccount server={A} onSignedOut={() => undefined} />);
  await vi.waitFor(() => view.press("a@demo.example"));
  await vi.waitFor(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Change password"))!.click());
  await vi.waitFor(() => view.type("Current password", "synthetic-secret"));
  view.render(<MemberAccount server={B} onSignedOut={() => undefined} />);
  expect(document.querySelector("[data-testid=account-dialog]")).toBeNull();
  await vi.waitFor(() => expect(view.maybeButton("b@demo.example")).toBeTruthy());
  expect(view.maybeField("Current password")).toBeNull();
});

function Security({ server }: { server: typeof A }) {
  const s = useSignInSecurity(server);
  return <>{s.items.map((i, n) => <button key={n} onClick={() => i.onSelect?.()}>{i.label}</button>)}{s.dialogs}</>;
}

test("Zweiter Faktor: weder Passwort noch Geheimnis von A stehen nach dem Wechsel da, auch nicht verspätet", async () => {
  let secret: (v: { secret: string; uri: string }) => void = () => undefined;
  net.start.mockReturnValue(new Promise((r) => { secret = r; }));
  view = mountView(<Security server={A} />);
  await vi.waitFor(() => view.press("Turn on two-step sign-in…"));
  await vi.waitFor(() => view.type("Password", "synthetic-secret"));
  view.press(/^Continue/);
  await vi.waitFor(() => expect(net.start).toHaveBeenCalledOnce());
  view.render(<Security server={B} />);
  await settle();
  expect(document.querySelector("[data-testid=security-dialog]")).toBeNull();
  secret({ secret: "SYNTHETIC", uri: "otpauth://totp/x?secret=SYNTHETIC" });
  await settle();
  expect(document.querySelector("[data-testid=security-scan]")).toBeNull();
});

test("Zweiter Faktor: ausgestellte Wiederherstellungs-Codes bleiben nach einem Wechsel stehen, bis sie gesichert sind", async () => {
  let issued: (v: { recoveryCodes: string[] }) => void = () => undefined;
  net.start.mockResolvedValue({ secret: "SYNTHETIC", uri: "otpauth://totp/x?secret=SYNTHETIC" });
  net.confirm.mockReturnValue(new Promise((r) => { issued = r; }));
  view = mountView(<Security server={A} />);
  await vi.waitFor(() => view.press("Turn on two-step sign-in…"));
  await vi.waitFor(() => view.type("Password", "synthetic-secret"));
  view.press(/^Continue/);
  await vi.waitFor(() => view.type("Code", "123456"));
  view.press(/^Turn on(?! two)/);
  await vi.waitFor(() => expect(net.confirm).toHaveBeenCalledOnce());
  view.render(<Security server={{ ...A, token: "synthetic-a2" }} />);
  issued({ recoveryCodes: ["aaaa-bbbb"] });
  await vi.waitFor(() => expect(document.querySelector("[data-testid=account-codes-list]")?.textContent).toContain("aaaa-bbbb"));
  expect(document.querySelector("[data-testid=security-scan]")).toBeNull();
  view.press("I saved them");
  expect(document.querySelector("[data-testid=account-codes-list]")).toBeNull();
});

test("Firmen-Anmeldung: nach dem Abbruch meldet eine späte Antwort niemanden mehr an", async () => {
  const done = vi.fn();
  let answer: (v: typeof A) => void = () => undefined;
  net.finish.mockReturnValue(new Promise((r) => { answer = r; }));
  let hook!: ReturnType<typeof useCompanySignIn>;
  const Probe = () => { hook = useCompanySignIn(done); return <>{hook.panel()}</>; };
  view = mountView(<Probe />);
  hook.start(A.url, async () => ({ ticket: "t", state: "s", url: "https://idp.example", returns: false }) as never);
  await vi.waitFor(() => view.type("Code from the browser", "abcd-efgh"));
  view.press("Continue");
  await vi.waitFor(() => expect(net.finish).toHaveBeenCalledOnce());
  hook.cancel();
  answer(A);
  await settle();
  expect(done).not.toHaveBeenCalled();
  expect(hook.busy).toBe(false);
});

test("Ohne gespeicherten Arbeitsbereich lässt sich nicht umstellen: das Neuladen nähme alles mit", () => {
  const Section = section("SyncAdvancedSection");
  const props = (persistent: boolean) => ({ client: {}, state: { status: { state: "memory", persistent } } }) as unknown as SettingsSectionProps;
  view = mountView(<Section {...props(false)} />);
  const off = () => { const b = view.maybeButton("Convert…")!; return b.disabled || b.getAttribute("aria-disabled") === "true"; };
  expect(off()).toBe(true);
  expect(view.host.textContent).toContain("its changes would be lost");
  view.render(<Section {...props(true)} />);
  expect(off()).toBe(false);
});

test("Andere Adresse im Formular: Passwort weg, und die Firmen-Anmeldung bei A verbindet nicht mehr", async () => {
  const Section = section("SyncSection");
  let answer: (v: typeof A) => void = () => undefined;
  net.finish.mockReturnValue(new Promise((r) => { answer = r; }));
  const setSync = vi.fn(async () => true);
  const props = { client: { setSync, getState: () => ({ status: {} }) }, state: { status: { state: "local", persistent: true } }, navigate: () => undefined } as unknown as SettingsSectionProps;
  view = mountView(<Section {...props} />);
  view.type("Server URL", A.url);
  await vi.waitFor(() => view.type("Password", "synthetic-secret"), 3000);
  await vi.waitFor(() => view.press("Sign in with Demo SSO"), 3000);
  await vi.waitFor(() => view.type("Code from the browser", "abcd-efgh"));
  view.press("Continue");
  await vi.waitFor(() => expect(net.finish).toHaveBeenCalledOnce());
  view.type("Server URL", B.url);
  answer(A);
  await settle();
  expect(setSync).not.toHaveBeenCalled();
  expect(view.field("Server URL").value).toBe(B.url);
  expect(view.maybeField("Password")?.value ?? "").toBe("");
});
