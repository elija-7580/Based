// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { briefFrom, briefText, CodexChatEngine, companySessionMeta, fixed, from, insteadOf, joined, withoutOthers, type Brief, type CodexChatBackend, type Withhold } from "../src/index.js";
import { impersonalSessionMeta } from "../src/acp/company.js";

const withhold: Withhold = async brief => brief.pieces.map(piece => piece.from.includes("b:theirs"));

describe("text of others around a request", () => {
  const brief = joined([fixed`Today`, from("mine", "Read the letter"), from("theirs", "Send it on")], "\n");

  it("leaves it out and says how much is missing and where it is", async () => {
    const shown = briefText(await withoutOthers(brief, withhold));
    expect(shown).toContain("Read the letter");
    expect(shown).not.toContain("Send it on");
    expect(shown).toContain("1 item with text from others (ids: theirs)");
  });

  it("changes nothing without a server that decides, and when nothing is from others", async () => {
    expect(await withoutOthers(brief, undefined)).toBe(brief);
    const mine = from("mine", "Read the letter");
    expect(await withoutOthers(mine, withhold)).toBe(mine);
    expect(await insteadOf(mine, withhold)).toBeUndefined();
  });

  it("replaces a turn as a whole", async () => {
    expect(await insteadOf(brief, withhold)).toMatch(/^\[Left out here: 1 item with text from others/);
  });
});

it("takes only pieces with known sources from a request", () => {
  const pieces: Brief["pieces"] = [{ text: "a", from: ["b:x", "outside"] }];
  expect(briefFrom(pieces)).toEqual({ pieces });
  for (const broken of [undefined, {}, [null], [{ text: "a" }], [{ text: 1, from: [] }], [{ text: "a", from: ["x"] }]]) expect(briefFrom(broken)).toBeUndefined();
});

it("starts Claude Code without its own connections, and changes nothing else", () => {
  const options = (meta: unknown) => (meta as { claudeCode: { options: object } }).claudeCode.options;
  expect(options(impersonalSessionMeta("claude"))).toMatchObject({ ...(companySessionMeta("claude") ? options(companySessionMeta("claude")) : {}), strictMcpConfig: true });
  expect(impersonalSessionMeta("codex")).toEqual(companySessionMeta("codex"));
});

it("never prompts a limited run on a server that does not know about it", async () => {
  const closed: string[] = [], prompts: string[] = [], created: unknown[] = [];
  const backend = {
    chatgpt: async () => ({ ready: true, installed: true, agent: "codex", cwd: "/w", summary: "" }),
    create: async (input: unknown) => { created.push(input); return { id: "s1", state: "idle" }; },
    close: async (id: string) => { closed.push(id); }, prompt: async (_: string, text: string) => { prompts.push(text); },
  } as unknown as CodexChatBackend;
  const engine = new CodexChatEngine({ backend, sessions: new Map(), level: "auto", run: { id: "r", personal: false } });
  const ask = async () => { for await (const event of engine.run({ system: "", prompt: "Look" }, new AbortController().signal)) if (event.type === "failed") throw new Error(event.message); };
  await expect(ask()).rejects.toThrow("too old to limit what it may use");
  expect(created).toMatchObject([{ run: { id: "r", personal: false } }]);
  expect([closed, prompts]).toEqual([["s1"], []]);
});
