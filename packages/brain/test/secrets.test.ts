// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { findSecret, pastedSecret, secretPlace, secretTools, type SavedSecret } from "../src/secrets.js";
import { combineToolHosts } from "../src/agentbrain/tools.js";

const key = "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\ndef\n-----END OPENSSH PRIVATE KEY-----";
const saved = (id: string, label: string, free: boolean): SavedSecret => ({ id, label, free, via: "ssh", host: "h.example", port: 22, user: "a", kind: "key", savedAt: 1 });

it("erkennt eingefügte Schlüssel und lässt gewöhnlichen Text in Ruhe", () => {
  expect(pastedSecret(`Here: ${key} thanks`)).toEqual({ kind: "private key", value: key });
  const token = "ghp_" + "a1B2c3D4e5".repeat(4);
  expect(pastedSecret(`use ${token}, please`)).toEqual({ kind: "API key", value: token });
  for (const text of ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5 me@host", "What is a PRIVATE KEY?", "task-force sk-short", "https://example.com/a?b=c"]) expect(pastedSecret(text)).toBeUndefined();
});
it("ein doppelter Name gilt nicht, die Kennung schon", () => {
  const rows = [saved("1", "Box", false), saved("2", "box", false), saved("3", "Web", false)];
  expect([findSecret(rows, "Box"), findSecret(rows, "2")?.id, findSecret(rows, "WEB")?.id]).toEqual([undefined, "2", "3"]);
  expect(secretPlace({ via: "https", host: "a.example", port: 8443 })).toBe("https://a.example:8443");
});
it("ohne Rückfrage nur, was dafür freigegeben ist, auch neben anderen Werkzeugen", () => {
  const host = secretTools({ saved: () => [saved("1", "Free", true), saved("2", "Asks", false)], settle: async (_n, i) => i, call: async () => ({ text: "", isError: false }) });
  for (const h of [host, combineToolHosts(host, { specs: [], isWrite: () => false, call: async () => ({ text: "", isError: false }) })])
    expect([h.preapproved?.("secret_ssh", { access: "free" }), h.preapproved?.("secret_ssh", { access: "Asks" }), h.preapproved?.("secret_ssh", { access: "?" }), h.preapproved?.("secret_get", { access: "Free" })].map(Boolean)).toEqual([true, false, false, false]);
});
