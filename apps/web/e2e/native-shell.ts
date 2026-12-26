// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// An Stelle der iPhone-Hülle ein Mitschreiber: was die Seite beschreibt (`part`, `bars`) und was ein Tipp dort bewirkt (`act`).
import { expect, type Page } from "@playwright/test";

export interface Row { id: string; title: string; detail?: string; end?: string; tone?: string; lead?: Record<string, unknown>; actions?: { id: string; label: string; edge?: string; day?: string; choices?: { id: string; label: string; on?: boolean }[] }[] }
export interface Part { title?: string; key?: string; fields?: { label: string; value: string }[]; body?: string; rows?: Row[]; sections?: { id: string; title?: string; count?: number; open?: boolean; rows: Row[] }[]; [key: string]: unknown }
export interface Line { id: string; kind: string; depth: number; on?: true; mark?: string; runs?: { t: string; m?: string; link?: string; atom?: true }[]; thing?: { title: string; detail?: string; link?: string; lead?: Record<string, unknown>; card?: { look: string; quiet?: true; taps?: true; image?: string; size?: [number, number]; rows?: { id: string; title: string; depth?: number }[]; more?: string; menu?: { id: string; label: string }[] } } }
export interface Text { page: string; feed: string; rev: number; ack: number; lines: Line[]; caret?: { from: number; to: number }; begin?: string; suggest: { id: string; title: string }[] }
export type Client = { command(c: unknown): Promise<string>; agents(c: unknown): Promise<{ id: string }> };
export type Shell = Window & { parts: Record<string, Part | null>; bars?: { tab: string; screen?: string; back?: string; root?: boolean; plain?: boolean; picks?: boolean; creates?: boolean; workspace?: string; covered: boolean; ask?: string; actions: { id: string; label: string; create?: boolean }[] }; /** Verschwanden die Leisten je? Ein kurzes Zucken sieht der letzte Stand nicht. */ hid?: boolean; __based: { client: Client };
  basedBars?: Record<string, (...v: unknown[]) => unknown>; basedScreens?: { act(...v: unknown[]): unknown }; webkit?: unknown; basedShell?: unknown };

/** Nur der Mitschreiber. Der erste Start kommt vor dem Workspace und wartet nicht auf ihn. */
export async function installShell(page: Page) {
  await page.addInitScript(() => {
    const shell = window as unknown as Shell;
    shell.parts = {};
    shell.basedShell = { screens: true };
    shell.webkit = { messageHandlers: { basedBars: { postMessage: async (m: { op: string; state?: Shell["bars"]; part?: string; model?: Part | null }) => {
      if (m.op === "bars" && m.state) { shell.bars = m.state; shell.hid ||= m.state.covered; }
      if (m.op === "part" && m.part === "text") {
        // Der Text einer Seite kommt in Stücken: ab `at` fallen `gone` Zeilen weg, `lines` kommen (mobile/pageText.ts).
        const p = m.model as unknown as Text & { first?: boolean; at: number; gone: number; suggest?: Text["suggest"] };
        const old = shell.parts["text"] as unknown as Text | null | undefined;
        const lines = p.first ? [] : [...old!.lines];
        lines.splice(p.at, p.gone, ...p.lines);
        // Ohne Schreibmarke im Stück bleibt sie, wo sie ist, wie im Textfeld von iOS (kommt nur eine Vorschlagsliste nach).
        shell.parts["text"] = { ...p, ...(p.caret ?? p.first ? {} : { caret: old!.caret }), lines, suggest: p.suggest ?? (p.first ? [] : old!.suggest) } as unknown as Part;
      } else if (m.op === "part" && m.part === "turns" && m.model) {
        // Der Verlauf eines Chats: nur, was sich geändert hat (mobile/NativeChat.tsx).
        const p = m.model as unknown as { page: string; chat: string; order: string[]; set: { id: string }[] }, old = (shell.parts["turns"] as unknown as { all: { id: string }[] } | undefined)?.all ?? [];
        shell.parts["turns"] = { page: p.page, chat: p.chat, all: p.order.map((id) => p.set.find((t) => t.id === id) ?? old.find((t) => t.id === id)!) };
        (shell as unknown as { turnsSent: string[][] }).turnsSent = [...(shell as unknown as { turnsSent?: string[][] }).turnsSent ?? [], p.set.map((t) => t.id)];
      } else if (m.op === "part" && m.part === "objects") {
        // Ein Board kommt in Stücken: was neu oder anders ist und was fehlt; ohne `ops` nur verschoben (mobile/boardFeed.ts).
        const p = m.model as unknown as { first?: true; more?: true; background?: string; over: unknown; gone: string[]; set: { id: string; z: string; ops?: unknown[] }[] }, old = p.first ? undefined : shell.parts["objects"] as unknown as { all: typeof p.set; background: string } | undefined;
        const all = new Map((old?.all ?? []).map((o) => [o.id, o]));
        for (const id of p.gone) all.delete(id);
        for (const o of p.set) all.set(o.id, { ...all.get(o.id), ...o });
        shell.parts["objects"] = { all: [...all.values()].sort((a, b) => (a.z < b.z ? -1 : 1)), over: p.over, background: p.background ?? old?.background, whole: !p.more } as unknown as Part;
        (shell as unknown as { objectsSent: string[][] }).objectsSent = [...(shell as unknown as { objectsSent?: string[][] }).objectsSent ?? [], p.set.map((o) => o.id)];
      } else if (m.op === "part") shell.parts[m.part!] = m.model ?? null;
      return m.op === "menu" ? -1 : true;
    } } } };
  });
}

export async function openShell(page: Page) {
  await installShell(page);
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
}

export const part = (page: Page, name: string) => page.evaluate((n) => (window as unknown as Shell).parts[n], name);
export const act = (page: Page, ...values: unknown[]) => page.evaluate((v) => { void (window as unknown as Shell).basedScreens!.act(...v); }, values);
/** Wie `act`, mit der Antwort: So fragt die Hülle nach einem Bild, einer Datei oder was ein Tipp bewirkt. */
export const ask = (page: Page, ...values: unknown[]) => page.evaluate((v) => (window as unknown as Shell).basedScreens!.act(...v), values);
export const bars = (page: Page) => page.evaluate(() => (window as unknown as Shell).bars);
export const tab = (page: Page, id: string) => page.evaluate((to) => { (window as unknown as Shell).basedBars!["tab"]!(to); }, id);

/** Zurück im Kopf der Hülle. Er kommt ein Bild nach dem Schirm; vorher gibt es dort nichts anzutippen. */
export const back = async (page: Page) => {
  await expect.poll(async () => (await bars(page))?.back).toBeTruthy();
  await page.evaluate(() => { const s = window as unknown as Shell; s.basedBars!["press"]!(s.bars!.back!); });
};

export const text = (page: Page) => page.evaluate(() => (window as unknown as Shell).parts["text"] as unknown as Text | undefined);
/** Eine Eingabe des Textfelds, mit dem Stand, den es zuletzt bekommen hat. */
export const edit = (page: Page, ...edits: Record<string, unknown>[]) => page.evaluate((list) => {
  const shell = window as unknown as Shell;
  for (const e of list) { const t = shell.parts["text"] as unknown as Text; void shell.basedScreens!.act("page", "edit", t.feed, t.rev, t.ack + 1, e); }
}, edits);
