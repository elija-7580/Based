// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { linuxConfirm, linuxControl, macConfirm, macControl, macTarget } from "../src/desktop-control-native.js";

// Exercise the literal helper programs with fixture accessibility trees. No real desktop,
// user prompts, installed app or accessibility entitlement needed in CI.
const app = "com.example.Counter";
const press = { app, buttons: ["Add"], press: "Add" };

interface ScreenWindow { pid: number; layer: number; id: number }

/** The bridge calls both Mac programs share, over a list of windows the test may change. */
function macBridge(screen: () => ScreenWindow[], frontmostApplication: object) {
  const info = (window: ScreenWindow) => ({ objectForKey: (key: string) => {
    if (key === "kCGWindowOwnerPID") return window.pid;
    if (key === "kCGWindowLayer") return window.layer;
    if (key === "kCGWindowNumber") return window.id;
    throw new Error(`reads ${key}`); // neither titles nor contents
  } });
  return {
    ObjC: { import() {}, unwrap: (value: unknown) => value, castRefToObject: (value: unknown) => value },
    $: {
      NSWorkspace: { sharedWorkspace: { frontmostApplication } },
      CGWindowListCopyWindowInfo: (options: number, relativeTo: number) => {
        expect([options, relativeTo]).toEqual([17, 0]);
        const list = screen();
        return { count: list.length, objectAtIndex: (index: number) => info(list[index]!) };
      },
    },
  };
}

it("the JXA prompt denies by default, on timeout and on cancellation", () => {
  const displayDialog = vi.fn();
  let screen: ScreenWindow[] = [{ pid: 41, layer: 0, id: 7 }];
  const ask = () => runInNewContext(macConfirm + "\nrun(argv)", {
    ...macBridge(() => screen, { bundleIdentifier: app, processIdentifier: 41 }),
    Application: { currentApplication: () => ({ displayDialog }) }, argv: [JSON.stringify({ app, message: "Allow?" })],
  });
  displayDialog.mockReturnValueOnce({ buttonReturned: "Deny" });
  expect(ask()).toBe("no");
  expect(displayDialog).toHaveBeenCalledWith("Allow?", expect.objectContaining({ defaultButton: "Deny", cancelButton: "Deny" }));
  displayDialog.mockReturnValueOnce({ buttonReturned: "Allow once", gaveUp: true });
  expect(ask()).toBe("no");
  displayDialog.mockImplementationOnce(() => { throw new Error("cancel"); });
  expect(ask()).toBe("no");
  displayDialog.mockReturnValueOnce({ buttonReturned: "Allow once" });
  expect(ask()).toBe("41:7");
  // Only the app's own normal windows count, in an order that does not depend on which one is in front.
  screen = [{ pid: 41, layer: 0, id: 12 }, { pid: 42, layer: 0, id: 8 }, { pid: 41, layer: 25, id: 9 }, { pid: 41, layer: 0, id: 7 }];
  displayDialog.mockReturnValueOnce({ buttonReturned: "Allow once" });
  expect(ask()).toBe("41:7,12");
  // Without a window there is nothing to approve, so the prompt does not even appear.
  displayDialog.mockClear();
  screen = [{ pid: 42, layer: 0, id: 8 }];
  expect(ask()).toBe("no");
  expect(displayDialog).not.toHaveBeenCalled();
});

it("only a process with its windows counts as a local approval", () => {
  expect(macTarget("41:7")).toEqual({ pid: 41, windows: "7" });
  expect(macTarget("41:7,12")).toEqual({ pid: 41, windows: "7,12" });
  for (const answer of ["no", "", "41", "41:", "0:7", ":7", "41:7,", "41:7\n42:8", "yes"]) expect(macTarget(answer)).toBeUndefined();
});

it("the JXA helper checks foreground identity, ambiguity, active controls, and modal state", () => {
  const perform = vi.fn();
  const button = { role: () => "AXButton", title: () => "Add", enabled: () => true,
    actions: { byName: (name: string) => { expect(name).toBe("AXPress"); return { perform }; } } };
  const children = [button, { ...button, title: () => "Unlisted" }, { ...button, enabled: () => false }];
  const window = { role: () => "AXWindow", subrole: () => "AXStandardWindow", sheets: [] as object[], uiElements: () => children };
  const frontmost = vi.fn(() => true);
  const target = { unixId: () => 41, bundleIdentifier: () => app, frontmost, windows: [window] };
  const frontmostApplication = { bundleIdentifier: app, processIdentifier: 41, bundleURL: { path: "/Applications/Counter.app" } };
  const screen = vi.fn((): ScreenWindow[] => [{ pid: 41, layer: 0, id: 7 }, { pid: 42, layer: 0, id: 8 }, { pid: 41, layer: 25, id: 9 }]);
  const invoke = (request: object) => runInNewContext(macControl + "\nrun(argv)", {
    ...macBridge(screen, frontmostApplication), argv: [JSON.stringify({ pid: 41, windows: "7", ...request })],
    Application: () => ({ applicationProcesses: { whose: () => () => [target] } }),
  });
  expect(JSON.parse(invoke({ app, buttons: ["Add"] }))).toEqual(["Add"]);
  expect(invoke(press)).toBe("pressed");
  expect(perform).toHaveBeenCalledOnce();
  // Another instance of the same bundle, or another window, cannot inherit approval.
  expect(() => invoke({ ...press, pid: 42 })).toThrow("changed process");
  target.windows.push({ ...window });
  expect(() => invoke(press)).toThrow("ambiguous window");
  target.windows.pop();
  // Same process, same title, same button: a window opened after the approval is still a different one (#847).
  screen.mockReturnValueOnce([{ pid: 41, layer: 0, id: 10 }]);
  expect(() => invoke(press)).toThrow("changed window");
  screen.mockReturnValueOnce([]);
  expect(() => invoke(press)).toThrow("no window");
  // Replaced between the search for the button and the press.
  const before = [{ pid: 41, layer: 0, id: 7 }];
  screen.mockReturnValueOnce(before).mockReturnValueOnce(before).mockReturnValueOnce([{ pid: 41, layer: 0, id: 10 }]);
  expect(() => invoke(press)).toThrow("changed window");
  expect(() => invoke({ ...press, windows: undefined })).toThrow("changed window");
  expect(perform).toHaveBeenCalledOnce();
  children.push(button);
  expect(() => invoke(press)).toThrow();
  children.pop();
  frontmost.mockReturnValueOnce(true).mockReturnValueOnce(false);
  expect(() => invoke(press)).toThrow();
  frontmostApplication.processIdentifier = 42;
  expect(() => invoke(press)).toThrow();
  frontmostApplication.processIdentifier = 41;
  window.sheets.push({});
  expect(() => invoke(press)).toThrow();
  expect(perform).toHaveBeenCalledOnce();
});

const fakeBus = String.raw`
import json, os, sys
from types import SimpleNamespace as NS
sys.modules["gi"] = NS(require_version=lambda *_: None)
sys.modules["gi.repository"] = NS()
case = sys.argv[2]
class Tags:
    def __getattr__(self, key): return key
class Element:
    def __init__(self, role, label="", children=()):
        self.role, self.label, self.children = role, label, children
    def get_name(self): return self.label
    def get_role(self): return self.role
    def get_process_id(self): return 42
    def get_child_at_index(self, i): return self.children[i]
    def get_child_count(self): return len(self.children)
    def get_state_set(self): return self
    def contains(self, state): return state not in ("MODAL",case)
    def get_action_iface(self): return self
    def get_n_actions(self): return 1
    def get_action_name(self, i): return "click"
    def do_action(self, i):
        assert self.label == "Add" and i == 0
        print("invoked")
        return True
    def clear_cache(self): pass
button = Element("PUSH_BUTTON","Add")
items = [button, Element("PUSH_BUTTON","unlisted"), Element("DOCUMENT_WEB",children=[button])]
if case == "duplicate": items.append(button)
window = Element("FRAME",children=items)
root = Element("DESKTOP",children=[Element("APPLICATION",children=[window])])
os.readlink = lambda _: "/usr/bin/other" if case == "foreign" else "/usr/bin/counter"
sys.modules["gi.repository"].Atspi = NS(init=lambda: None, get_desktop=lambda _: root, Role=Tags(), StateType=Tags())
`;

it.skipIf(!existsSync("/usr/bin/python3"))("the Linux helper resolves an active single button and rejects other processes and unsafe targets", () => {
  const script = fakeBus + "\n" + linuxControl;
  const app = "/usr/bin/counter";
  function invoke(scenario: string, request: object = { ...press, app }) {
    return spawnSync("/usr/bin/python3", ["-I", "-c", script, JSON.stringify(request), scenario], { encoding: "utf8", timeout: 3_000 });
  }
  const compiled = spawnSync("/usr/bin/python3", ["-I", "-c", 'import sys; compile(sys.argv[1],"confirm","exec")', linuxConfirm]);
  expect(compiled.status).toBe(0);
  expect(invoke("ok", { app, buttons: ["Add"] }).stdout.trim()).toBe('["Add"]');
  expect(invoke("ok").stdout.trim()).toBe("invoked\npressed");
  for (const scenario of ["duplicate", "foreign", "ACTIVE", "ENABLED", "VISIBLE"]) {
    const result = invoke(scenario);
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain("invoked");
  }
});
