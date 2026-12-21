# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
"""Run from apps/server with python3 -B test/station_desktop_test.py."""
from pathlib import Path
import runpy
import unittest
from unittest.mock import Mock, patch

run = runpy.run_path(str(Path(__file__).parents[1] / "src/stations/desktop.py"))["run"]


class DesktopTest(unittest.TestCase):
    def setUp(self):
        self.gui = Mock()
        self.win = Mock(box=(0, 0, 1200, 800), title="Example", isVisible=True)
        self.win.getAppName.return_value = "Editor"
        self.windows = Mock()
        self.windows.getActiveWindow.return_value = self.win
        self.windows.getTopWindowAt.return_value = self.win
        self.windows.getAllWindows.return_value = [self.win]

    def invoke(self, op, approve=True, **kwargs):
        with patch("time.sleep"):
            return run(dict(op=op, app="Editor", **kwargs), ["Editor"],
                       self.windows, self.gui, lambda *_: approve)

    def test_authorized_input(self):
        self.invoke("point", x=100, y=50)
        self.gui.click.assert_called_once_with(100, 50)
        self.invoke("press", key="ArrowLeft")
        self.gui.press.assert_called_once_with("left")
        self.invoke("type", text="Hi")
        self.assertEqual(self.gui.write.call_count, 2)

    def test_deny_and_focus_change(self):
        with self.assertRaises(PermissionError):
            self.invoke("type", approve=False, text="secret")
        self.windows.getActiveWindow.side_effect = [self.win, Mock()]
        with self.assertRaises(PermissionError):
            self.invoke("type", text="secret")
        self.gui.write.assert_not_called()

    def test_no_click_through_or_unapproved_app(self):
        self.windows.getTopWindowAt.return_value = Mock()
        with self.assertRaises(PermissionError):
            self.invoke("point", x=100, y=50)
        self.gui.click.assert_not_called()
        self.win.getAppName.return_value = "Not allowed"
        with self.assertRaises(PermissionError):
            self.invoke("screen")
        self.gui.screenshot.assert_not_called()


if __name__ == "__main__":
    unittest.main()
