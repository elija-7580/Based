// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Fixed accessibility adapters. User data travels as one JSON argument, never as source.
// Approval runs in a separate process, so the prompt cannot be a target of the action.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

// Numbers of the normal windows a process has on screen, without their titles or contents. Accessibility
// offers no lasting identity, so a closed window could otherwise pass its approval on to the next one (#847).
const macWindows = String.raw`
function windows(pid) {
  ObjC.import("CoreGraphics");
  var list = ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17, 0)), ids = [];
  for (var i = 0; i < Number(list.count); i++) {
    var info = list.objectAtIndex(i);
    if (ObjC.unwrap(info.objectForKey("kCGWindowOwnerPID")) === pid && ObjC.unwrap(info.objectForKey("kCGWindowLayer")) === 0)
      ids.push(ObjC.unwrap(info.objectForKey("kCGWindowNumber")));
  }
  if (!ids.length) throw Error("no window");
  return ids.sort(function (a, b) { return a - b; }).join();
}
`;

export const macConfirm = macWindows + String.raw`
function run(argv) {
  var dialog = Application.currentApplication();
  dialog.includeStandardAdditions = true;
  try {
    var request = JSON.parse(argv[0]);
    ObjC.import("AppKit");
    var front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
    if (ObjC.unwrap(front.bundleIdentifier) !== request.app) return "no";
    var target = front.processIdentifier + ":" + windows(front.processIdentifier);
    var answer = dialog.displayDialog(request.message, {
      withTitle: "Based · Desktop access", buttons: ["Deny", "Allow once"],
      defaultButton: "Deny", cancelButton: "Deny", givingUpAfter: 45
    });
    if (!answer.gaveUp && answer.buttonReturned === "Allow once") return target;
  } catch (_) {}
  return "no";
}
`;

export const macControl = macWindows + String.raw`
function run(argv) {
  ObjC.import("AppKit");
  var request = JSON.parse(argv[0]);
  var system = Application("System Events");
  function front() {
    var app = $.NSWorkspace.sharedWorkspace.frontmostApplication;
    var path = ObjC.unwrap(app.bundleURL.path);
    if (ObjC.unwrap(app.bundleIdentifier) !== request.app ||
        !/^\/(System\/)?Applications\//.test(path)) throw Error("wrong app");
    return app.processIdentifier;
  }
  var pid = front();
  if (pid !== request.pid) throw Error("changed process");
  var targets = system.applicationProcesses.whose({frontmost:true})();
  if (targets.length !== 1) throw Error("focus");
  var target = targets[0];
  function check() {
    if (target.unixId() !== pid || target.bundleIdentifier() !== request.app ||
        !target.frontmost() || front() !== pid) throw Error("focus");
    if (target.windows.length !== 1) throw Error("ambiguous window");
    var window = target.windows[0];
    if (window.subrole() !== "AXStandardWindow" || window.sheets.length) throw Error("modal");
    if (windows(pid) !== request.windows) throw Error("changed window");
    return window;
  }
  function label(node) {
    if (node.role() !== "AXButton" || !node.enabled()) return null;
    return node.title() || node.name() || null;
  }
  var queue = [check()], found = [], labels = [];
  for (var i = 0; i < queue.length; i++) {
    var node = queue[i], role = node.role();
    if (role === "AXWebArea" || role === "AXSheet" || role === "AXDialog") continue;
    if (role === "AXButton") {
      var name = label(node);
      if (request.buttons.indexOf(name) >= 0) {
        found.push(node);
        labels.push(name);
      }
    } else {
      var children = node.uiElements();
      if (queue.length + children.length > 512) throw Error("too large");
      queue = queue.concat(children);
    }
  }
  check();
  if (!request.press) return JSON.stringify(labels);
  if (found.length !== 1 || label(found[0]) !== request.press) throw Error("ambiguous");
  check();
  found[0].actions.byName("AXPress").perform();
  return "pressed";
}
`;

export const linuxConfirm = String.raw`
import gi, json, sys
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk
dialog = Gtk.MessageDialog(text="Based · Desktop access", modal=True, message_type=Gtk.MessageType.QUESTION)
dialog.format_secondary_text(json.loads(sys.argv[1]))
dialog.add_button("Deny", Gtk.ResponseType.NO)
dialog.add_button("Allow once", Gtk.ResponseType.YES)
dialog.set_default_response(Gtk.ResponseType.NO)
answer = dialog.run()
dialog.destroy()
print("yes" if answer == Gtk.ResponseType.YES else "no")
`;

export const linuxControl = String.raw`
import gi, json, os, sys
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi
Atspi.init()
request = json.loads(sys.argv[1])
S, R = Atspi.StateType, Atspi.Role
def children(node):
    count = node.get_child_count()
    if count < 0 or count > 512:
        raise RuntimeError()
    return [node.get_child_at_index(i) for i in range(count)]
def active(window):
    window.clear_cache()
    state = window.get_state_set()
    return (window.get_role() == R.FRAME and state.contains(S.ACTIVE)
            and state.contains(S.SHOWING) and not state.contains(S.MODAL))
def allowed(pid):
    return os.readlink("/proc/%d/exe" % pid) == request["app"]
def candidate(node):
    node.clear_cache()
    if node.get_role() != R.PUSH_BUTTON or node.get_process_id() != pid:
        return None
    state = node.get_state_set()
    if not all(state.contains(s) for s in (S.SHOWING, S.VISIBLE, S.ENABLED, S.SENSITIVE)):
        return None
    label = node.get_name()
    action = node.get_action_iface()
    if label in request["buttons"] and action and action.get_n_actions() == 1 and action.get_action_name(0) in ("click","press"):
        return label
targets = []
for app in children(Atspi.get_desktop(0)):
    try:
        app_pid = app.get_process_id()
        if allowed(app_pid):
            targets.extend((app_pid, w) for w in children(app) if active(w))
    except OSError:
        continue
(pid, window), = targets
queue, found = [window], []
for node in queue:
    if node.get_process_id() != pid or node.get_role() in (R.DOCUMENT_WEB, R.DIALOG, R.ALERT):
        continue
    if node.get_role() == R.PUSH_BUTTON:
        label = candidate(node)
        if label:
            found.append((label, node))
    else:
        queue.extend(children(node))
        if len(queue) > 512:
            raise RuntimeError()
if not active(window) or not allowed(pid):
    raise RuntimeError()
if request.get("press"):
    (label, node), = found
    if label != request["press"] or candidate(node) != label or not active(window):
        raise RuntimeError()
    if not node.get_action_iface().do_action(0):
        raise RuntimeError()
    print("pressed")
else:
    print(json.dumps([label for label, node in found]))
`;

export interface DesktopAdapter {
  platform: "darwin" | "linux";
  confirm(message: string, signal: AbortSignal | undefined, app: string): Promise<boolean>;
  control(request: { app: string; buttons: string[]; press?: string }, signal?: AbortSignal): Promise<string>;
}

interface MacTarget { pid: number; windows: string }

/** What the local prompt was shown for, e.g. "41:7". Anything else is no approval. */
export function macTarget(answer: string): MacTarget | undefined {
  const match = /^([1-9]\d{0,9}):(\d+(?:,\d+)*)$/.exec(answer);
  return match ? { pid: Number(match[1]), windows: match[2]! } : undefined;
}

export function localDesktop(): DesktopAdapter | undefined {
  const platform = process.platform;
  if (platform !== "darwin" && platform !== "linux") return;
  if (platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return;
  const exec = async (confirm: boolean, data: unknown, signal?: AbortSignal) => {
    const env: NodeJS.ProcessEnv = { PATH: "/usr/bin:/bin", LANG: "en_US.UTF-8" };
    for (const name of ["HOME", "USER", "DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "XAUTHORITY"]) {
      if (process.env[name]) env[name] = process.env[name];
    }
    const cmd = platform === "darwin" ? "/usr/bin/osascript" : "/usr/bin/python3";
    const args = platform === "darwin"
      ? ["-l", "JavaScript", "-e", confirm ? macConfirm : macControl]
      : ["-I", "-c", confirm ? linuxConfirm : linuxControl];
    const result = await run(cmd, [...args, JSON.stringify(data)], {
      shell: false, env, timeout: confirm ? 47_000 : 12_000, killSignal: "SIGKILL", maxBuffer: 65_536,
      ...(signal ? { signal } : {}),
    });
    return result.stdout.trim();
  };
  // This stays inside the adapter. Neither the agent nor the caller supplies the process or window.
  let approved: (MacTarget & { app: string }) | undefined;
  return {
    platform,
    confirm: async (message, signal, app) => {
      approved = undefined;
      if (platform !== "darwin") return await exec(true, message, signal) === "yes";
      const target = macTarget(await exec(true, { message, app }, signal));
      if (!target) return false;
      approved = { app, ...target };
      return true;
    },
    control: async (request, signal) => {
      if (platform !== "darwin") return exec(false, request, signal);
      const target = approved;
      approved = undefined;
      if (!target || target.app !== request.app) throw Error("No matching desktop approval");
      return exec(false, { ...request, pid: target.pid, windows: target.windows }, signal);
    },
  };
}
