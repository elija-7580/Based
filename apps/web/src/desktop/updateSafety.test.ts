// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// „Install and Restart“ (Prüfung 26.12.2026): fragt vorher nach Entwürfen, Aufnahme und Ungespeichertem und sagt, wenn es scheitert.
import { beforeEach, expect, it, vi } from "vitest";

const update = { version: "9.9.9", currentVersion: "0.1.0", body: "", downloadAndInstall: vi.fn(async () => undefined) };
const search: { fails: boolean; update: typeof update | null } = { fails: false, update };
const relaunch = vi.fn(async () => undefined), shown: string[] = [];
vi.mock("@tauri-apps/plugin-updater", () => ({ check: async () => { if (search.fails) throw new Error("no network"); return search.update; } }));
const server = vi.hoisted(() => ({ says: false as boolean | string }));
vi.mock("./serverUpdate.js", () => ({ offerServerUpdate: async () => server.says }));
vi.mock("@tauri-apps/api/app", () => ({ getName: async () => "Based Next", getVersion: async () => "0.1.0" }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: async () => true, message: async (text: string) => { shown.push(text); } }));
const backup = vi.hoisted(() => vi.fn(async () => ({ ok: true, name: "b", records: 1, bytes: 1 })));
vi.mock("./preUpdate.js", async (original) => ({ ...(await original<typeof import("./preUpdate.js")>()), backupBeforeUpdate: backup }));
vi.mock("../shell/prompts.js", async (original) => ({ ...(await original<object>()), askUser: async () => true, showMessage: async (text: string) => { shown.push(text); } }));
const { checkForUpdates } = await import("../desktop.js");
const { setRestartCheck } = await import("./preUpdate.js");

beforeEach(() => { shown.length = 0; vi.clearAllMocks(); setRestartCheck(undefined); Object.assign(search, { fails: false, update }); server.says = false; });

it("eine laufende Aufnahme verhindert das Update, bevor etwas geladen wird", async () => {
  setRestartCheck(async () => "A meeting is being recorded. Stop the recording first.");
  await checkForUpdates({ interactive: true });
  expect([backup.mock.calls.length, update.downloadAndInstall.mock.calls.length, relaunch.mock.calls.length]).toEqual([0, 0, 0]);
  expect(shown).toEqual(["A meeting is being recorded. Stop the recording first."]);
});

it("wer während des Ladens weiterschreibt, wird nicht neu gestartet", async () => {
  const answers: (string | true)[] = [true, "Some changes aren't saved yet."];
  setRestartCheck(async () => answers.shift()!);
  await checkForUpdates({ interactive: true });
  expect(update.downloadAndInstall).toHaveBeenCalledOnce();
  expect(relaunch).not.toHaveBeenCalled();
  expect(shown[0]).toContain("starts the next time you open the app");
});

it("scheitert ein bestätigtes Update, steht das auch nach der stillen Suche da", async () => {
  update.downloadAndInstall.mockRejectedValueOnce(new Error("signature mismatch"));
  await checkForUpdates({ interactive: false });
  expect(shown).toEqual(["The update could not be installed: signature mismatch"]);
  expect(relaunch).not.toHaveBeenCalled();
});

it("scheitert nur der Neustart, ist das Update trotzdem installiert (E9-039)", async () => {
  relaunch.mockRejectedValueOnce(new Error("denied"));
  await checkForUpdates({ interactive: true });
  expect(shown).toHaveLength(1);
  expect(shown[0]).toContain("The update is installed, but Based could not restart by itself.");
});

it.each([["hat sich selbst gemeldet", true], ["wurde nicht erreicht", "Your server couldn’t be checked."]])("scheitert die App-Suche von Hand, steht das da, auch wenn der Server etwas sagt: %s", async (_name, says) => {
  Object.assign(search, { fails: true });
  server.says = says;
  await checkForUpdates({ interactive: true });
  expect(shown).toHaveLength(1);
  expect(shown[0]).toContain("no network");
  if (typeof says === "string") expect(shown[0]).toContain(says);
});

it("ohne neue App-Version sagt die Suche von Hand auch, dass der Server nicht geprüft werden konnte", async () => {
  search.update = null;
  server.says = "Your server couldn’t be checked.";
  await checkForUpdates({ interactive: true });
  expect(shown[0]).toMatch(/newest version[^]*Your server couldn’t be checked\./);
  server.says = true;
  await checkForUpdates({ interactive: true });
  expect(shown).toHaveLength(1);
});
