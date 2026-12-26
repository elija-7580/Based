// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { later, mount, settle } from "../../shell/testDom.js";
import type { SyncConfig } from "../../worker/protocol.js";
import type { WelcomePending } from "../../shell/firstRun.js";
import type { StoreClient } from "../../worker/client.js";
import { Welcome } from "../Welcome.js";
import { MemberAccount } from "./MemberAccount.js";
import { useSignInSecurity } from "./SignInSecurity.js";
import { WebAppSection } from "./WebAppSection.js";

const A = { url: "https://a.example", token: "bdu_a" }, B = { url: "https://b.example", token: "bdu_b" };
let ui: ReturnType<typeof mount> | undefined;
afterEach(() => { ui?.unmount(); ui = undefined; vi.unstubAllGlobals(); });

function serve(answer: (url: string) => Response | Promise<Response> | undefined) {
  const all: { url: string; body: string }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    all.push({ url, body: String(init.body ?? "") });
    return await answer(url)
      ?? (url.endsWith("/members/v1/me") ? Response.json({ role: "member", login: url.startsWith(A.url) ? "anna@a" : "bob@b" }) : Response.json({}, { status: 404 }));
  }));
  return all;
}

it("the password dialog closes with its session and sends nothing to the next server", async () => {
  const all = serve(() => undefined);
  ui = mount(<MemberAccount server={A} onSignedOut={() => {}} />);
  await vi.waitFor(() => expect(ui!.button("anna@a")).toBeDefined());
  ui.press("anna@a");
  await vi.waitFor(() => expect(ui!.button("Change password…")).toBeDefined());
  ui.press("Change password…");
  ui.type("Current password", "secret for a 1");
  ui.render(<MemberAccount server={B} onSignedOut={() => {}} />);
  expect(ui.button("anna@a")).toBeUndefined();
  expect(ui.field("Current password")).toBeUndefined();
  await vi.waitFor(() => expect(ui!.button("bob@b")).toBeDefined());
  expect(ui.field("Current password")).toBeUndefined();
  expect(all.some((r) => r.body.includes("secret for a 1"))).toBe(false);
});

it("signing out of one server does not leave the next one", async () => {
  const out = later<Response>(), left = vi.fn();
  const all = serve((url) => url.endsWith("/me/logout") ? out.promise : undefined);
  ui = mount(<MemberAccount server={A} onSignedOut={left} />);
  await vi.waitFor(() => expect(ui!.button("anna@a")).toBeDefined());
  ui.press("anna@a");
  await vi.waitFor(() => expect(ui!.button("Sign out")).toBeDefined());
  ui.press("Sign out");
  await vi.waitFor(() => expect(document.querySelector("dialog[open]")).not.toBeNull());
  [...document.querySelectorAll<HTMLButtonElement>("dialog[open] button")].find((b) => b.textContent === "Sign out")!.click();
  await vi.waitFor(() => expect(all.some((r) => r.url === A.url + "/members/v1/me/logout")).toBe(true));
  ui.render(<MemberAccount server={B} onSignedOut={left} />);
  out.resolve(Response.json({ ok: true }));
  await settle();
  expect(left).not.toHaveBeenCalled();
});

function Security({ server }: { server: SyncConfig }) {
  const { items, dialogs } = useSignInSecurity(server);
  return <>{items.map((i) => i.label ? <button key={i.label} type="button" onClick={() => i.onSelect?.()}>{i.label}</button> : null)}{dialogs}</>;
}
const twoFactor = (url: string) => url.endsWith("/two-factor/v1") ? Response.json({ available: true, enabled: false, recoveryCodes: 0 }) : undefined;

it("a password typed for one sign-in is gone after a switch", async () => {
  serve(twoFactor);
  ui = mount(<Security server={A} />);
  await vi.waitFor(() => expect(ui!.button("Turn on two-step sign-in…")).toBeDefined());
  ui.press("Turn on two-step sign-in…");
  ui.type("Password", "secret for a 1");
  ui.render(<Security server={B} />);
  expect(ui.field("Password")).toBeUndefined();
  await vi.waitFor(() => expect(ui!.button("Turn on two-step sign-in…")).toBeDefined());
  ui.press("Turn on two-step sign-in…");
  expect(ui.field("Password")!.value).toBe("");
});

it("an authenticator key that arrives after a switch is not shown", async () => {
  const setup = later<Response>();
  const all = serve((url) => twoFactor(url) ?? (url.includes("/two-factor/v1/") ? setup.promise : undefined));
  ui = mount(<Security server={A} />);
  await vi.waitFor(() => expect(ui!.button("Turn on two-step sign-in…")).toBeDefined());
  ui.press("Turn on two-step sign-in…");
  ui.type("Password", "secret for a 1");
  ui.press("Continue");
  await vi.waitFor(() => expect(all.some((r) => r.body.includes("secret for a 1"))).toBe(true));
  ui.render(<Security server={B} />);
  setup.resolve(Response.json({ secret: "ABCDEFGH", uri: "otpauth://totp/x?secret=ABCDEFGH" }));
  await settle();
  expect(document.querySelector("dialog[open]")).toBeNull();
  expect(ui.text()).not.toContain("ABCD");
});

it("the first choice of a new workspace opens where matchMedia is missing", () => {
  vi.stubGlobal("matchMedia", undefined);
  ui = mount(<Welcome client={{} as StoreClient} pending={{ page: "p" } as WelcomePending} onOpenPage={() => {}} onNavigate={() => {}} onImport={() => {}} />);
  expect(ui.text()).toContain("Your workspace is saved on this device.");
});

it("the web app section opens where matchMedia is missing", () => {
  vi.stubGlobal("matchMedia", undefined);
  ui = mount(<WebAppSection />);
  expect(ui.text()).toContain("Offline access");
});
