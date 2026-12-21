// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { linuxConfirm, linuxControl } from "../src/desktop-control-native.js";

// This test never inherits DISPLAY, Wayland, session-bus credentials or the user's
// home directory. Failure to create a fresh virtual desktop is an error, not a
// reason to try a different display. Both programs come directly from production.
const session = String.raw`
import gi, json, os, pathlib, subprocess, sys, time, uuid
gi.require_version("Atspi","2.0")
gi.require_version("Gtk","3.0")
from gi.repository import Atspi
assert os.environ["DISPLAY"].startswith(":") and os.environ["DBUS_SESSION_BUS_ADDRESS"]
assert pathlib.Path(os.environ["XAUTHORITY"]).resolve().is_relative_to(pathlib.Path.cwd())
Atspi.init()
confirm, control = sys.argv[1:]
app = os.readlink("/proc/self/exe")
label = "Increment-" + uuid.uuid4().hex
command = ["/usr/bin/python3", "-I", "-c"]
def call(code, arg, *args):
    return subprocess.check_output(command + [code, json.dumps(arg), *args], text=True, timeout=8).strip()
def wait(file):
    for _ in range(100):
        if pathlib.Path(file).exists():
            return
        time.sleep(.05)
    raise RuntimeError("Fixture did not reach " + file)
# GTK's list_toplevels is process-local. The callback cannot see or respond to
# windows in any other process. The production prompt still runs its own event loop.
def answer(yes):
    return call("""
from gi.repository import GLib
def respond():
    (dialog,) = [w for w in Gtk.Window.list_toplevels() if isinstance(w, Gtk.MessageDialog)]
    response = Gtk.ResponseType.YES if sys.argv[2] == "yes" else Gtk.ResponseType.NO
    button = dialog.get_widget_for_response(response)
    assert button.get_label() == ("Allow once" if response == Gtk.ResponseType.YES else "Deny")
    button.clicked()
    return False
GLib.timeout_add(300, respond)
""" + confirm, "Test the private Based counter " + label, "yes" if yes else "no")
counter = """
import gi, sys
gi.require_version("Gtk","3.0")
from gi.repository import Gtk, GLib
window = Gtk.Window(title="Based integration counter")
box = Gtk.Box()
window.add(box)
def record(button):
    with open("events", "a") as f:
        print(button.get_label(), file=f)
for name in [sys.argv[1], "Not approved"]:
    button = Gtk.Button(label=name)
    button.connect("clicked", record)
    box.add(button)
def ready():
    if not window.is_active():
        return True
    open("ready","w").close()
    return False
window.show_all()
window.present()
GLib.timeout_add(100, ready)
Gtk.main()
"""
def stop(process):
    process.terminate()
    try:
        process.wait(timeout=2)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
wm = subprocess.Popen(["/usr/bin/openbox","--sm-disable"], stdout=subprocess.DEVNULL)
try:
    time.sleep(.4)
    assert wm.poll() is None
    target = subprocess.Popen(command + [counter, label])
    try:
        wait("ready")
        assert answer(False) == "no"
        assert not pathlib.Path("events").exists()
        assert answer(True) == "yes"
        request = {"app":app, "buttons":[label]}
        assert json.loads(call(control, request)) == [label]
        assert not pathlib.Path("events").exists()
        assert answer(True) == "yes"
        assert call(control, dict(request, press=label)) == "pressed"
        wait("events")
        time.sleep(.15)
        assert pathlib.Path("events").read_text().splitlines() == [label]
        print("one counter press")
    finally:
        stop(target)
finally:
    stop(wm)
`;

it.skipIf(process.platform !== "linux" || process.env.BASED_DESKTOP_SESSION_TEST !== "1")(
  "inspects and activates one real GTK button in a private Xvfb and AT-SPI session",
  () => {
    const home = mkdtempSync(join(tmpdir(), "based-desktop-test-"));
    try {
      const result = execFileSync("/usr/bin/dbus-run-session", [
        "--", "/usr/bin/xvfb-run", "-a", "-s", "-screen 0 1024x768x24 -nolisten tcp -noreset",
        "/usr/bin/python3", "-I", "-c", session, linuxConfirm, linuxControl,
      ], {
        cwd: home, timeout: 50_000, encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", HOME: home, TMPDIR: home, XDG_RUNTIME_DIR: home },
      });
      expect(result).toContain("one counter press");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000,
);
