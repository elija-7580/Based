// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it } from "vitest";
import { codeMessage } from "../../shell/members.js";
import { expiryLine, memberLine } from "./MembersGroup.js";

describe("Mitglieder in den Einstellungen", () => {
  it("sagt in einer Zeile, wer jemand ist und was er erreicht", () => {
    expect(memberLine({ id: "1", login: "mia@example.org", name: "Mia", role: "member", signedIn: 0 })).toBe("mia@example.org · Member · nothing shared yet · not signed in");
    expect(memberLine({ id: "1", login: "mia@example.org", name: "Mia", role: "member", signedIn: 2, pages: 1 })).toBe("mia@example.org · Member · 1 page shared · signed in on 2 devices");
    expect(memberLine({ id: "2", login: "noah@example.org", name: "Noah", role: "admin", signedIn: 1 }, true)).toBe("noah@example.org · Admin · you · signed in on 1 device");
  });

  it("nennt den Admin, von dem der Code kam", () => {
    expect(memberLine({ id: "1", login: "mia@example.org", name: "Mia", role: "member", signedIn: 0, codeBy: "noah@example.org" })).toContain(" · code from noah@example.org");
  });

  it("nennt den Ablauf eines Codes in ganzen Tagen", () => {
    const now = 1_000_000;
    expect(expiryLine(now + 7 * 86_400_000 - 1, now)).toBe("expires in 6 days");
    expect(expiryLine(now + 86_400_000, now)).toBe("expires in 1 day");
    expect(expiryLine(now + 3_600_000, now)).toBe("expires today");
  });

  it("der Text zum Weitergeben nennt Server, Adresse und Code", () => {
    const text = codeMessage("https://based.example.org/", "mia@example.org", "bdi_abc", "invite");
    expect(text).toContain("Server: https://based.example.org\n");
    expect(text).toContain("Email: mia@example.org\nCode: bdi_abc");
    expect(codeMessage("https://x.example", "a@b.c", "bdi_x", "reset")).toContain("Reset your Based password.");
  });
});
