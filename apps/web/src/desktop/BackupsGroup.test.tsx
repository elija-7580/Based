// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { later, mount, settle } from "../shell/testDom.js";
import { BackupsGroup } from "./BackupsGroup.js";
import { localServer } from "./localServer.js";

type Preview = Awaited<ReturnType<ReturnType<typeof localServer>["backupPreview"]>>;
const changes = (added: number): Preview => ({ pages: { added, changed: 0, removed: 0 } });
const day = (n: number) => ({ name: `day-${n}`, at: Date.UTC(2026, 10, n) });
const ls = localServer();
let ui: ReturnType<typeof mount>;
let dir: string;
const restore = vi.fn(async (_name: string) => ({ ...changes(1), missing: [] }));
const preview = vi.fn<(name: string) => Promise<Preview>>();
const ask = () => document.querySelector("dialog[open]")?.textContent ?? "";
const choose = (i: number) => [...document.querySelectorAll<HTMLButtonElement>('[data-testid="backup-list"] button')][i]!.click();

beforeEach(async () => {
  dir = "/one";
  restore.mockClear();
  preview.mockReset().mockResolvedValue(changes(1));
  vi.spyOn(ls, "backups").mockImplementation(async () => ({ dir, snapshots: [day(2), day(1)] }));
  vi.spyOn(ls, "backupPreview").mockImplementation(preview);
  vi.spyOn(ls, "backupRestore").mockImplementation(restore);
  ls.testPatch({ status: "running", url: "http://127.0.0.1:1", token: "t", backupDir: undefined });
  ui = mount(<BackupsGroup />);
  await vi.waitFor(() => expect(document.querySelector('[data-testid="backup-list"]')).not.toBeNull());
});
afterEach(() => { ui.unmount(); vi.restoreAllMocks(); ls.testPatch({ status: "off", url: undefined }); });

it("restores the backup whose preview was confirmed", async () => {
  choose(0);
  await vi.waitFor(() => expect(ask()).toContain("1 page comes back"));
  ui.press("Restore");
  await vi.waitFor(() => expect(restore).toHaveBeenCalledWith("day-2"));
  expect(ask()).toBe("");
});

it("asks only about the backup chosen last, whichever preview arrives last", async () => {
  const first = later<Preview>(), second = later<Preview>();
  preview.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
  choose(0);
  choose(1);
  second.resolve(changes(1));
  await vi.waitFor(() => expect(ask()).toContain(new Date(day(1).at).toLocaleString()));
  first.resolve(changes(7));
  await settle();
  expect(ask()).toContain(new Date(day(1).at).toLocaleString());
  ui.press("Restore");
  await vi.waitFor(() => expect(restore).toHaveBeenCalledWith("day-1"));
  expect(restore).toHaveBeenCalledOnce();
});

it("a preview from before a folder change no longer asks", async () => {
  const slow = later<Preview>();
  preview.mockImplementationOnce(() => slow.promise);
  choose(0);
  ls.testPatch({ backupDir: "/two" });
  await settle();
  slow.resolve(changes(1));
  await settle();
  expect(ask()).toBe("");
});

it("restores nothing when the folder or the result differs from the preview", async () => {
  choose(0);
  await vi.waitFor(() => expect(ask()).toContain("comes back"));
  dir = "/two";
  ui.press("Restore");
  await vi.waitFor(() => expect(ui.text()).toContain("The backup folder changed. Nothing was restored."));
  await vi.waitFor(() => expect(document.querySelector('[data-testid="backup-list"] button:not([disabled])')).not.toBeNull());
  await settle();
  choose(0);
  await vi.waitFor(() => expect(ask()).toContain("comes back"));
  preview.mockResolvedValue(changes(3));
  ui.press("Restore");
  await vi.waitFor(() => expect(ui.text()).toContain("The workspace changed since the preview. Nothing was restored."));
  expect(restore).not.toHaveBeenCalled();
});

it("zeigt auf Wunsch alle Sicherungen, nicht nur die ersten zwölf", async () => {
  vi.spyOn(ls, "backups").mockImplementation(async () => ({ dir, snapshots: Array.from({ length: 20 }, (_, i) => day(20 - i)) }));
  ui.unmount();
  ui = mount(<BackupsGroup />);
  const rows = () => document.querySelectorAll('[data-testid="backup-list"] button').length;
  await vi.waitFor(() => expect(rows()).toBe(12));
  ui.press("Show all 20 backups");
  await vi.waitFor(() => expect(rows()).toBe(20));
});

it("names the previewed backup to the server when it gave its id, and shows why it was refused", async () => {
  preview.mockResolvedValue({ ...changes(1), id: "abc" });
  restore.mockRejectedValueOnce(new Error("This backup is no longer the one from the preview."));
  choose(0);
  await vi.waitFor(() => expect(ask()).toContain("comes back"));
  ui.press("Restore");
  await vi.waitFor(() => expect(restore).toHaveBeenCalledWith("day-2", "abc"));
  await vi.waitFor(() => expect(ui.text()).toContain("no longer the one from the preview"));
});
